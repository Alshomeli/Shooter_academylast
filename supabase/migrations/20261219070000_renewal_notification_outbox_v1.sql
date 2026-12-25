-- Renewal notification outbox v1 (Shooter test first).
-- Safe by default: settings disabled + dry-run, WhatsApp/Telegram channels
-- off, WhatsApp requires recorded opt-in, cron job created inactive.
-- Existing daily-subscription-reminders is left untouched; disable it (or
-- keep in_app/telegram channels off here) before enabling this system.

create table if not exists internal.renewal_notification_settings (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  dry_run boolean not null default true,
  in_app_enabled boolean not null default true,
  telegram_enabled boolean not null default false,
  whatsapp_enabled boolean not null default false,
  milestones integer[] not null default array[-7,-3,-1,0,3,7],
  send_time_bahrain time not null default time '08:30',
  renewal_url text not null default 'https://shooter.academy',
  max_attempts integer not null default 5 check (max_attempts between 1 and 10),
  updated_at timestamptz not null default now()
);
insert into internal.renewal_notification_settings (id) values (true)
on conflict (id) do nothing;

create table if not exists internal.renewal_notification_preferences (
  parent_id text primary key references public.parents(id) on delete cascade,
  in_app_opt_in boolean not null default true,
  telegram_opt_in boolean not null default true,
  whatsapp_opt_in boolean not null default false,
  whatsapp_consent_source text,
  whatsapp_consent_at timestamptz,
  whatsapp_opted_out_at timestamptz,
  locale text not null default 'ar' check (locale in ('ar','en')),
  updated_at timestamptz not null default now(),
  check (not whatsapp_opt_in or (whatsapp_consent_at is not null
    and nullif(btrim(coalesce(whatsapp_consent_source,'')),'') is not null))
);

create table if not exists internal.renewal_notification_outbox (
  id uuid primary key default gen_random_uuid(),
  parent_id text not null references public.parents(id) on delete cascade,
  channel text not null check (channel in ('in_app','telegram','whatsapp')),
  milestone_offset integer not null,
  due_date date not null,
  dedupe_key text not null unique,
  payload jsonb not null,
  total_amount numeric(12,3) not null check (total_amount > 0),
  status text not null default 'queued'
    check (status in ('queued','claimed','sent','failed','cancelled')),
  attempts integer not null default 0 check (attempts >= 0),
  claim_token uuid,
  claimed_at timestamptz,
  scheduled_for timestamptz not null,
  next_attempt_at timestamptz,
  provider_message_id text unique,
  provider_status text,
  last_error_code text,
  sent_at timestamptz,
  delivered_at timestamptz,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists renewal_notification_outbox_claim_idx
  on internal.renewal_notification_outbox (channel, scheduled_for, created_at)
  where status = 'queued';
create index if not exists renewal_notification_outbox_parent_idx
  on internal.renewal_notification_outbox (parent_id, created_at desc);

create table if not exists internal.renewal_notification_items (
  outbox_id uuid not null
    references internal.renewal_notification_outbox(id) on delete cascade,
  subscription_id text not null references public.subscriptions(id) on delete cascade,
  player_id text not null,
  player_name text not null,
  kind text not null check (kind in ('unpaid_due','paid_expiring')),
  amount numeric(12,3) not null check (amount > 0),
  channel text not null check (channel in ('in_app','telegram','whatsapp')),
  milestone_offset integer not null,
  status text not null default 'active' check (status in ('active','cancelled')),
  primary key (outbox_id, subscription_id),
  unique (subscription_id, channel, milestone_offset)
);

alter table internal.renewal_notification_settings enable row level security;
alter table internal.renewal_notification_preferences enable row level security;
alter table internal.renewal_notification_outbox enable row level security;
alter table internal.renewal_notification_items enable row level security;
revoke all on internal.renewal_notification_settings,
  internal.renewal_notification_preferences,
  internal.renewal_notification_outbox,
  internal.renewal_notification_items from public, anon, authenticated;

comment on table internal.renewal_notification_outbox is
  'Grouped renewal reminders per parent/channel/milestone/due date. No phone numbers stored; recipient is derived at claim time.';

-- Mirror of src/lib/whatsapp-phone.ts normalizeWhatsAppPhone.
create or replace function internal.normalize_whatsapp_phone(p_value text)
returns text language plpgsql immutable set search_path to '' as $$
declare
  v_ascii text := translate(coalesce(p_value,''),
    '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789');
  v_digits text := regexp_replace(v_ascii, '\D', '', 'g');
  v_international boolean := v_ascii ~ '^\s*(\+|00)';
begin
  if v_digits like '00%' then v_digits := substr(v_digits, 3); end if;
  if not v_international and length(v_digits) = 8 then
    v_digits := '973' || v_digits;
  end if;
  if length(v_digits) between 8 and 15 then return v_digits; end if;
  return null;
end $$;

-- Latest milestone reached, with a 2-day catch-up window; overdue repeats
-- weekly after +7. Returns null when no reminder is due today.
create or replace function internal.renewal_milestone(
  p_offset integer, p_milestones integer[])
returns integer language plpgsql immutable set search_path to '' as $$
declare v_m integer; v_weekly integer;
begin
  if p_offset is null or p_milestones is null then return null; end if;
  if p_offset = any(p_milestones) then return p_offset; end if;
  select max(m) into v_m from unnest(p_milestones) as m
   where m < p_offset and p_offset - m <= 2;
  if v_m is not null then return v_m; end if;
  if p_offset > 7 then
    v_weekly := (p_offset / 7) * 7;
    if p_offset - v_weekly <= 2 then return v_weekly; end if;
  end if;
  return null;
end $$;

create or replace function internal.renewal_notification_candidates(
  p_as_of date, p_parent_ids text[] default null)
returns table (
  parent_id text, parent_user_id uuid, parent_name text,
  whatsapp_phone text, telegram_chat_id bigint,
  in_app_opt_in boolean, telegram_opt_in boolean, whatsapp_opt_in boolean,
  subscription_id text, player_id text, player_name text,
  kind text, due_date date, milestone_offset integer, amount numeric)
language sql stable security definer set search_path to '' as $$
  with cfg as (
    select milestones from internal.renewal_notification_settings where id
  ), base as (
    select
      pa.id as parent_id, pa.user_id as parent_user_id, pa.name as parent_name,
      internal.normalize_whatsapp_phone(
        coalesce(nullif(btrim(pa.whatsapp_phone),''), pa.phone)) as whatsapp_phone,
      l.chat_id as telegram_chat_id,
      coalesce(pref.in_app_opt_in, true) as in_app_opt_in,
      coalesce(pref.telegram_opt_in, true) as telegram_opt_in,
      coalesce(pref.whatsapp_opt_in, false) as whatsapp_opt_in,
      s.id as subscription_id, pl.id as player_id, pl.name as player_name,
      case when s.status = 'unpaid' then 'unpaid_due' else 'paid_expiring' end as kind,
      case when s.status = 'unpaid' then s.start_date else s.end_date end as due_date,
      case when s.status = 'unpaid' then s.amount
           else coalesce(fee.monthly_amount, s.amount) end as amount
    from public.subscriptions s
    join public.players pl on pl.id = s.player_id
    join public.parents pa on pa.id = pl.parent_id
    left join public.player_recurring_fees fee on fee.player_id = pl.id
    left join internal.renewal_notification_preferences pref
      on pref.parent_id = pa.id
    left join public.telegram_user_links l
      on l.user_id = pa.user_id and l.role = 'parent' and l.is_active
    where pa.status = 'active'
      and pl.archived_at is null
      and (p_parent_ids is null or pa.id = any(p_parent_ids))
      and (
        (s.status = 'unpaid' and pl.status in ('active','suspended')
          and s.start_date <= p_as_of + 7)
        or
        (s.status = 'paid' and pl.status = 'active'
          and s.end_date <= p_as_of + 7
          and not exists (
            select 1 from public.subscriptions nxt
            where nxt.player_id = s.player_id and nxt.id <> s.id
              and nxt.status in ('paid','unpaid','exempt')
              and nxt.end_date > s.end_date
              and nxt.start_date <= s.end_date + 1))
      )
      and not exists (
        select 1 from public.payment_proofs pp
        where pp.subscription_id = s.id and pp.status = 'pending')
      and not exists (
        select 1 from public.family_payment_receipt_items i
        join public.family_payment_receipts r on r.id = i.receipt_id
        where i.subscription_id = s.id and r.status = 'pending')
  )
  select b.parent_id, b.parent_user_id, b.parent_name, b.whatsapp_phone,
         b.telegram_chat_id, b.in_app_opt_in, b.telegram_opt_in,
         b.whatsapp_opt_in, b.subscription_id, b.player_id, b.player_name,
         b.kind, b.due_date,
         internal.renewal_milestone(p_as_of - b.due_date,
           (select milestones from cfg)) as milestone_offset,
         b.amount
  from base b
  where b.amount > 0
    and internal.renewal_milestone(p_as_of - b.due_date,
          (select milestones from cfg)) is not null;
$$;
revoke all on function internal.renewal_notification_candidates(date, text[])
  from public, anon, authenticated;

create or replace function internal.renewal_notification_preview_json(
  p_as_of date, p_parent_ids text[] default null)
returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object(
    'as_of', p_as_of,
    'candidate_items', (select count(*) from
      internal.renewal_notification_candidates(p_as_of, p_parent_ids)),
    'groups', coalesce((
      select jsonb_agg(g order by g->>'due_date', g->>'parent_name')
      from (
        select jsonb_build_object(
          'parent_id', c.parent_id,
          'parent_name', max(c.parent_name),
          'milestone_offset', c.milestone_offset,
          'due_date', c.due_date,
          'total_amount', sum(c.amount),
          'players', jsonb_agg(jsonb_build_object(
            'player_name', c.player_name, 'kind', c.kind,
            'amount', c.amount) order by c.player_name),
          'channels', jsonb_build_object(
            'in_app', bool_or(c.parent_user_id is not null and c.in_app_opt_in),
            'telegram', bool_or(c.telegram_chat_id is not null and c.telegram_opt_in),
            'whatsapp', bool_or(c.whatsapp_phone is not null and c.whatsapp_opt_in),
            'whatsapp_phone_present', bool_or(c.whatsapp_phone is not null),
            'whatsapp_opt_in', bool_or(c.whatsapp_opt_in))
        ) as g
        from internal.renewal_notification_candidates(p_as_of, p_parent_ids) c
        group by c.parent_id, c.milestone_offset, c.due_date
      ) grouped
    ), '[]'::jsonb));
$$;
revoke all on function internal.renewal_notification_preview_json(date, text[])
  from public, anon, authenticated;

create or replace function public.renewal_notification_preview(
  p_as_of date default ((now() at time zone 'Asia/Bahrain')::date))
returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  if coalesce(auth.role(),'') <> 'service_role'
     and not internal.has_role(array['manager']) then
    raise exception 'Active manager required' using errcode = '42501';
  end if;
  return internal.renewal_notification_preview_json(p_as_of, null);
end $$;
revoke all on function public.renewal_notification_preview(date)
  from public, anon;
grant execute on function public.renewal_notification_preview(date)
  to authenticated, service_role;

create or replace function internal.queue_renewal_notifications(
  p_as_of date default ((now() at time zone 'Asia/Bahrain')::date),
  p_parent_ids text[] default null,
  p_dry_run boolean default true)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_cfg internal.renewal_notification_settings%rowtype;
  v_group record;
  v_outbox_id uuid;
  v_groups integer := 0;
  v_items integer := 0;
  v_by_channel jsonb := '{}'::jsonb;
  v_message text;
  v_players_text text;
  v_names_text text;
begin
  select * into v_cfg from internal.renewal_notification_settings where id;
  if p_dry_run then
    return internal.renewal_notification_preview_json(p_as_of, p_parent_ids)
      || jsonb_build_object('dry_run', true, 'queued_groups', 0);
  end if;
  if not v_cfg.enabled or v_cfg.dry_run then
    raise exception 'Renewal notifications are disabled (enabled/dry_run gate)';
  end if;
  perform pg_advisory_xact_lock(
    hashtextextended('renewal-notifications-queue', 0));

  for v_group in
    with cand as (
      select c.*, ch.channel
      from internal.renewal_notification_candidates(p_as_of, p_parent_ids) c
      cross join lateral (
        select 'in_app' as channel where v_cfg.in_app_enabled
          and c.parent_user_id is not null and c.in_app_opt_in
        union all
        select 'telegram' where v_cfg.telegram_enabled
          and c.telegram_chat_id is not null and c.telegram_opt_in
        union all
        select 'whatsapp' where v_cfg.whatsapp_enabled
          and c.whatsapp_phone is not null and c.whatsapp_opt_in
      ) ch
      where not exists (
        select 1 from internal.renewal_notification_items i
        where i.subscription_id = c.subscription_id
          and i.channel = ch.channel
          and i.milestone_offset = c.milestone_offset)
    )
    select parent_id, max(parent_user_id::text)::uuid as parent_user_id,
           max(parent_name) as parent_name, channel, milestone_offset,
           due_date, sum(amount) as total_amount,
           jsonb_agg(jsonb_build_object(
             'subscription_id', subscription_id, 'player_id', player_id,
             'player_name', player_name, 'kind', kind, 'amount', amount)
             order by player_name) as items,
           string_agg(player_name || ' (' ||
             trim(to_char(amount, 'FM999999990.000')) || ' د.ب)',
             '، ' order by player_name) as players_text,
           string_agg(player_name, '، ' order by player_name) as names_text,
           md5(parent_id || '|' || channel || '|' || milestone_offset ||
             '|' || due_date || '|' ||
             string_agg(subscription_id, ',' order by subscription_id)) as dedupe_key
    from cand
    group by parent_id, channel, milestone_offset, due_date
  loop
    v_players_text := v_group.players_text;
    v_names_text := v_group.names_text;
    v_message :=
      case
        when v_group.milestone_offset < 0 then
          'تذكير من أكاديمية شوتر: يحين موعد تجديد اشتراك ' || v_players_text ||
          ' بتاريخ ' || v_group.due_date::text || '.'
        when v_group.milestone_offset = 0 then
          'تذكير من أكاديمية شوتر: اليوم موعد تجديد اشتراك ' || v_players_text || '.'
        else
          'تذكير من أكاديمية شوتر: ما زال تجديد اشتراك ' || v_players_text ||
          ' مستحقًا منذ ' || v_group.due_date::text || '.'
      end ||
      ' المبلغ الإجمالي: ' ||
      trim(to_char(v_group.total_amount, 'FM999999990.000')) ||
      ' د.ب. يرجى الدخول إلى بوابة ولي الأمر لرفع إثبات التحويل: ' ||
      v_cfg.renewal_url ||
      ' . إذا سددت أو رفعت الإثبات، تجاهل هذه الرسالة.';

    insert into internal.renewal_notification_outbox (
      parent_id, channel, milestone_offset, due_date, dedupe_key, payload,
      total_amount, scheduled_for)
    values (
      v_group.parent_id, v_group.channel, v_group.milestone_offset,
      v_group.due_date, v_group.dedupe_key,
      jsonb_build_object(
        'parent_name', v_group.parent_name,
        'players', v_group.items,
        'players_text', v_players_text,
        'names_text', v_names_text,
        'due_date', v_group.due_date,
        'milestone_offset', v_group.milestone_offset,
        'total_amount', v_group.total_amount,
        'message_ar', v_message,
        'template_params', jsonb_build_array(
          v_group.parent_name, v_names_text, v_group.due_date::text,
          trim(to_char(v_group.total_amount, 'FM999999990.000')))),
      v_group.total_amount,
      ((p_as_of::timestamp + v_cfg.send_time_bahrain::interval)
        at time zone 'Asia/Bahrain'))
    on conflict (dedupe_key) do nothing
    returning id into v_outbox_id;

    if v_outbox_id is null then continue; end if;

    insert into internal.renewal_notification_items (
      outbox_id, subscription_id, player_id, player_name, kind, amount,
      channel, milestone_offset)
    select v_outbox_id, x->>'subscription_id', x->>'player_id',
           x->>'player_name', x->>'kind', (x->>'amount')::numeric,
           v_group.channel, v_group.milestone_offset
    from jsonb_array_elements(v_group.items) x;

    if v_group.channel = 'in_app' then
      insert into public.notifications (
        id, title, message, timestamp, type, read, recipient_user_id)
      values (
        'renewal-v1-' || v_outbox_id::text,
        'تذكير بتجديد الاشتراك', v_message,
        to_char(now() at time zone 'Asia/Bahrain', 'YYYY-MM-DD HH24:MI'),
        'subscription', false, v_group.parent_user_id)
      on conflict (id) do nothing;
      update internal.renewal_notification_outbox
         set status = 'sent', provider_status = 'in_app_created',
             sent_at = now(), updated_at = now()
       where id = v_outbox_id;
    end if;

    v_groups := v_groups + 1;
    v_items := v_items + jsonb_array_length(v_group.items);
    v_by_channel := v_by_channel || jsonb_build_object(
      v_group.channel,
      coalesce((v_by_channel->>v_group.channel)::integer, 0) + 1);
  end loop;

  return jsonb_build_object(
    'dry_run', false, 'as_of', p_as_of, 'queued_groups', v_groups,
    'queued_items', v_items, 'groups_by_channel', v_by_channel);
end $$;
revoke all on function internal.queue_renewal_notifications(date, text[], boolean)
  from public, anon, authenticated;

-- Revalidate a queued group at claim time. Items that became ineligible
-- (paid, exempt, proof pending, opted out, recipient gone) are cancelled;
-- the payload is rebuilt from the remaining items.
create or replace function internal.renewal_outbox_revalidate(p_outbox_id uuid)
returns boolean language plpgsql security definer set search_path to '' as $$
declare
  v_out internal.renewal_notification_outbox%rowtype;
  v_remaining integer;
  v_total numeric;
  v_players_text text;
  v_names_text text;
  v_message text;
  v_url text;
begin
  select * into v_out from internal.renewal_notification_outbox
   where id = p_outbox_id for update;
  if not found or v_out.status not in ('queued','claimed') then
    return false;
  end if;

  update internal.renewal_notification_items i set status = 'cancelled'
   where i.outbox_id = p_outbox_id and i.status = 'active'
     and not exists (
       select 1
       from public.subscriptions s
       join public.players pl on pl.id = s.player_id
       join public.parents pa on pa.id = pl.parent_id
       left join internal.renewal_notification_preferences pref
         on pref.parent_id = pa.id
       where s.id = i.subscription_id and pa.id = v_out.parent_id
         and pa.status = 'active' and pl.archived_at is null
         and ((s.status = 'unpaid' and pl.status in ('active','suspended'))
           or (s.status = 'paid' and pl.status = 'active'
             and not exists (
               select 1 from public.subscriptions nxt
               where nxt.player_id = s.player_id and nxt.id <> s.id
                 and nxt.status in ('paid','unpaid','exempt')
                 and nxt.end_date > s.end_date
                 and nxt.start_date <= s.end_date + 1)))
         and not exists (select 1 from public.payment_proofs pp
           where pp.subscription_id = s.id and pp.status = 'pending')
         and not exists (
           select 1 from public.family_payment_receipt_items ri
           join public.family_payment_receipts r on r.id = ri.receipt_id
           where ri.subscription_id = s.id and r.status = 'pending')
         and case v_out.channel
           when 'in_app' then pa.user_id is not null
             and coalesce(pref.in_app_opt_in, true)
           when 'telegram' then coalesce(pref.telegram_opt_in, true)
             and exists (select 1 from public.telegram_user_links l
               where l.user_id = pa.user_id and l.role = 'parent' and l.is_active)
           when 'whatsapp' then coalesce(pref.whatsapp_opt_in, false)
             and internal.normalize_whatsapp_phone(
               coalesce(nullif(btrim(pa.whatsapp_phone),''), pa.phone)) is not null
         end);

  select count(*), coalesce(sum(amount),0),
         string_agg(player_name || ' (' ||
           trim(to_char(amount,'FM999999990.000')) || ' د.ب)', '، '
           order by player_name),
         string_agg(player_name, '، ' order by player_name)
    into v_remaining, v_total, v_players_text, v_names_text
  from internal.renewal_notification_items
  where outbox_id = p_outbox_id and status = 'active';

  if v_remaining = 0 then
    update internal.renewal_notification_outbox
       set status = 'cancelled', provider_status = 'no_longer_eligible',
           claim_token = null, updated_at = now()
     where id = p_outbox_id;
    return false;
  end if;

  select renewal_url into v_url
    from internal.renewal_notification_settings where id;
  v_message :=
    case
      when v_out.milestone_offset < 0 then
        'تذكير من أكاديمية شوتر: يحين موعد تجديد اشتراك ' || v_players_text ||
        ' بتاريخ ' || v_out.due_date::text || '.'
      when v_out.milestone_offset = 0 then
        'تذكير من أكاديمية شوتر: اليوم موعد تجديد اشتراك ' || v_players_text || '.'
      else
        'تذكير من أكاديمية شوتر: ما زال تجديد اشتراك ' || v_players_text ||
        ' مستحقًا منذ ' || v_out.due_date::text || '.'
    end ||
    ' المبلغ الإجمالي: ' || trim(to_char(v_total,'FM999999990.000')) ||
    ' د.ب. يرجى الدخول إلى بوابة ولي الأمر لرفع إثبات التحويل: ' || v_url ||
    ' . إذا سددت أو رفعت الإثبات، تجاهل هذه الرسالة.';

  update internal.renewal_notification_outbox
     set total_amount = v_total,
         payload = payload || jsonb_build_object(
           'players_text', v_players_text, 'names_text', v_names_text,
           'total_amount', v_total, 'message_ar', v_message,
           'template_params', jsonb_build_array(
             payload->>'parent_name', v_names_text, due_date::text,
             trim(to_char(v_total,'FM999999990.000')))),
         updated_at = now()
   where id = p_outbox_id;
  return true;
end $$;
revoke all on function internal.renewal_outbox_revalidate(uuid)
  from public, anon, authenticated;

create or replace function public.renewal_notification_claim(
  p_channel text, p_limit integer default 50)
returns table (
  id uuid, claim_token uuid, channel text, parent_id text,
  recipient text, payload jsonb, milestone_offset integer,
  due_date date, attempts integer)
language plpgsql security definer set search_path to '' as $$
declare v_id uuid; v_max integer; v_claimed uuid[] := '{}';
begin
  if p_channel not in ('telegram','whatsapp') then
    raise exception 'Only external channels can be claimed';
  end if;
  select s.max_attempts into v_max
    from internal.renewal_notification_settings s where s.id;

  update internal.renewal_notification_outbox o
     set status = case when o.attempts >= v_max then 'failed' else 'queued' end,
         claim_token = null, claimed_at = null,
         last_error_code = case when o.attempts >= v_max
           then 'claim_lease_expired' else o.last_error_code end,
         updated_at = now()
   where o.channel = p_channel and o.status = 'claimed'
     and o.claimed_at < now() - interval '15 minutes';

  for v_id in
    select o.id from internal.renewal_notification_outbox o
     where o.channel = p_channel and o.status = 'queued'
       and o.scheduled_for <= now()
       and (o.next_attempt_at is null or o.next_attempt_at <= now())
     order by o.scheduled_for, o.created_at
     limit greatest(1, least(coalesce(p_limit,50), 100))
     for update skip locked
  loop
    if internal.renewal_outbox_revalidate(v_id) then
      update internal.renewal_notification_outbox o
         set status = 'claimed', claim_token = gen_random_uuid(),
             claimed_at = now(), attempts = o.attempts + 1, updated_at = now()
       where o.id = v_id and o.status = 'queued';
      if found then v_claimed := v_claimed || v_id; end if;
    end if;
  end loop;

  return query
  select o.id, o.claim_token, o.channel, o.parent_id,
         case o.channel
           when 'whatsapp' then internal.normalize_whatsapp_phone(
             coalesce(nullif(btrim(pa.whatsapp_phone),''), pa.phone))
           when 'telegram' then (
             select l.chat_id::text from public.telegram_user_links l
             where l.user_id = pa.user_id and l.role = 'parent' and l.is_active
             limit 1)
         end as recipient,
         o.payload, o.milestone_offset, o.due_date, o.attempts
  from internal.renewal_notification_outbox o
  join public.parents pa on pa.id = o.parent_id
  where o.id = any(v_claimed)
  order by o.scheduled_for, o.created_at;
end $$;
revoke all on function public.renewal_notification_claim(text, integer)
  from public, anon, authenticated;
grant execute on function public.renewal_notification_claim(text, integer)
  to service_role;

create or replace function public.renewal_notification_finish(
  p_id uuid, p_claim_token uuid, p_success boolean,
  p_provider_message_id text default null,
  p_error_code text default null,
  p_retryable boolean default false)
returns boolean language plpgsql security definer set search_path to '' as $$
declare v_max integer; v_attempts integer; v_updated integer;
begin
  select max_attempts into v_max
    from internal.renewal_notification_settings where id;
  select attempts into v_attempts
    from internal.renewal_notification_outbox
   where id = p_id and claim_token = p_claim_token and status = 'claimed';
  if v_attempts is null then return false; end if;

  if p_success then
    update internal.renewal_notification_outbox
       set status = 'sent', provider_status = 'accepted',
           provider_message_id = nullif(btrim(coalesce(p_provider_message_id,'')),''),
           sent_at = now(), claim_token = null, last_error_code = null,
           updated_at = now()
     where id = p_id and claim_token = p_claim_token and status = 'claimed';
  elsif p_retryable and v_attempts < v_max then
    update internal.renewal_notification_outbox
       set status = 'queued', claim_token = null, claimed_at = null,
           next_attempt_at = now() +
             (interval '5 minutes' * power(2, v_attempts - 1)),
           last_error_code = left(coalesce(p_error_code,'send_failed'), 80),
           provider_status = 'retry_scheduled', updated_at = now()
     where id = p_id and claim_token = p_claim_token and status = 'claimed';
  else
    update internal.renewal_notification_outbox
       set status = 'failed', claim_token = null,
           last_error_code = left(coalesce(p_error_code,'send_failed'), 80),
           provider_status = 'failed', updated_at = now()
     where id = p_id and claim_token = p_claim_token and status = 'claimed';
  end if;
  get diagnostics v_updated = row_count;
  return v_updated > 0;
end $$;
revoke all on function public.renewal_notification_finish(
  uuid, uuid, boolean, text, text, boolean) from public, anon, authenticated;
grant execute on function public.renewal_notification_finish(
  uuid, uuid, boolean, text, text, boolean) to service_role;

create or replace function public.renewal_notification_provider_status(
  p_provider_message_id text, p_status text,
  p_at timestamptz default now())
returns boolean language plpgsql security definer set search_path to '' as $$
declare v_updated integer;
begin
  if p_status not in ('sent','delivered','read','failed') then
    raise exception 'Unknown provider status';
  end if;
  update internal.renewal_notification_outbox
     set provider_status = p_status,
         status = case when p_status = 'failed' then 'failed' else status end,
         delivered_at = case when p_status in ('delivered','read')
           then coalesce(delivered_at, p_at) else delivered_at end,
         read_at = case when p_status = 'read'
           then coalesce(read_at, p_at) else read_at end,
         updated_at = now()
   where provider_message_id = p_provider_message_id;
  get diagnostics v_updated = row_count;
  return v_updated > 0;
end $$;
revoke all on function public.renewal_notification_provider_status(
  text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.renewal_notification_provider_status(
  text, text, timestamptz) to service_role;

create or replace function public.renewal_notification_set_preference(
  p_parent_id text, p_whatsapp_opt_in boolean,
  p_consent_source text default null,
  p_in_app_opt_in boolean default null,
  p_telegram_opt_in boolean default null)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_is_self boolean; v_is_manager boolean;
begin
  select exists (select 1 from public.parents pa
    where pa.id = p_parent_id and pa.user_id = auth.uid() and pa.status='active')
    into v_is_self;
  v_is_manager := internal.has_role(array['manager'])
    or coalesce(auth.role(),'') = 'service_role';
  if not v_is_self and not v_is_manager then
    raise exception 'Parent self or manager required' using errcode = '42501';
  end if;
  if p_whatsapp_opt_in
     and nullif(btrim(coalesce(p_consent_source,'')),'') is null then
    raise exception 'Consent source required for WhatsApp opt-in';
  end if;
  insert into internal.renewal_notification_preferences (
    parent_id, whatsapp_opt_in, whatsapp_consent_source,
    whatsapp_consent_at, whatsapp_opted_out_at,
    in_app_opt_in, telegram_opt_in)
  values (
    p_parent_id, p_whatsapp_opt_in,
    case when p_whatsapp_opt_in then btrim(p_consent_source) end,
    case when p_whatsapp_opt_in then now() end,
    case when p_whatsapp_opt_in then null else now() end,
    coalesce(p_in_app_opt_in, true), coalesce(p_telegram_opt_in, true))
  on conflict (parent_id) do update set
    whatsapp_opt_in = excluded.whatsapp_opt_in,
    whatsapp_consent_source = case when excluded.whatsapp_opt_in
      then excluded.whatsapp_consent_source
      else internal.renewal_notification_preferences.whatsapp_consent_source end,
    whatsapp_consent_at = case when excluded.whatsapp_opt_in
      then now()
      else internal.renewal_notification_preferences.whatsapp_consent_at end,
    whatsapp_opted_out_at = case when excluded.whatsapp_opt_in
      then null else now() end,
    in_app_opt_in = coalesce(p_in_app_opt_in,
      internal.renewal_notification_preferences.in_app_opt_in),
    telegram_opt_in = coalesce(p_telegram_opt_in,
      internal.renewal_notification_preferences.telegram_opt_in),
    updated_at = now();
  return jsonb_build_object('parent_id', p_parent_id,
    'whatsapp_opt_in', p_whatsapp_opt_in);
end $$;
revoke all on function public.renewal_notification_set_preference(
  text, boolean, text, boolean, boolean) from public, anon;
grant execute on function public.renewal_notification_set_preference(
  text, boolean, text, boolean, boolean) to authenticated, service_role;

-- Inactive cron: queue only. Dispatch is scheduled separately once a
-- provider is configured. Settings gate still applies when activated.
do $$
declare v_job_id bigint;
begin
  select jobid into v_job_id from cron.job
   where jobname = 'renewal-notifications-queue-v1';
  if v_job_id is null then
    select cron.schedule(
      'renewal-notifications-queue-v1', '30 5 * * *',
      $cmd$select internal.queue_renewal_notifications(
        (now() at time zone 'Asia/Bahrain')::date, null, false)$cmd$)
      into v_job_id;
  end if;
  perform cron.alter_job(v_job_id, active := false);
end $$;

-- Self-test with synthetic data inside a rolled-back subtransaction:
-- nothing persists, no message is sent. Covers sibling grouping, dedupe,
-- paid-expiring candidate, exempt exclusion, opt-out, claim/finish,
-- provider status, and cancellation when a subscription becomes exempt.
create or replace function internal.renewal_notification_self_test()
returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_today date := (now() at time zone 'Asia/Bahrain')::date;
  v_parent text := 'qa-renewal-parent';
  v_result jsonb;
  v_claim record;
  v_count integer;
  v_manager_uid uuid;
begin
  begin
    -- The existing audit trigger requires a staff/parent auth context;
    -- borrow an active manager's uid inside this rolled-back test only.
    select user_id into v_manager_uid from public.staff
     where role = 'manager' and status = 'active' and user_id is not null
     limit 1;
    if v_manager_uid is null then
      raise exception 'self-test requires an active manager account';
    end if;
    perform set_config('request.jwt.claims',
      jsonb_build_object('sub', v_manager_uid, 'role', 'authenticated')::text,
      true);
    insert into public.parents (
      id, name, national_id, nationality, phone, whatsapp_phone, email,
      address, occupation, workplace, avatar_url, status, notes, joined_date)
    values (v_parent, 'ولي أمر اختبار', 'QA-RENEWAL-0001', 'QA',
      '10000001', '10000001', 'qa-renewal@example.invalid',
      '', '', '', '', 'active', 'synthetic self-test', v_today);
    insert into internal.renewal_notification_preferences (
      parent_id, whatsapp_opt_in, whatsapp_consent_source, whatsapp_consent_at)
    values (v_parent, true, 'synthetic self-test', now());

    insert into public.players (
      id, name, birth_date, blood_type, jersey_number, position,
      parent_name, parent_phone, parent_email, parent_id, status, notes,
      joined_date, team_id)
    values
      ('qa-renewal-player-1','لاعب اختبار ١', date '2015-01-01','O+',1,'',
       'ولي أمر اختبار','10000001','qa-renewal@example.invalid',v_parent,
       'active','synthetic',v_today,null),
      ('qa-renewal-player-2','لاعب اختبار ٢', date '2015-01-01','O+',2,'',
       'ولي أمر اختبار','10000001','qa-renewal@example.invalid',v_parent,
       'active','synthetic',v_today,null),
      ('qa-renewal-player-3','لاعب اختبار ٣', date '2015-01-01','O+',3,'',
       'ولي أمر اختبار','10000001','qa-renewal@example.invalid',v_parent,
       'active','synthetic',v_today,null),
      ('qa-renewal-player-4','لاعب اختبار ٤', date '2015-01-01','O+',4,'',
       'ولي أمر اختبار','10000001','qa-renewal@example.invalid',v_parent,
       'active','synthetic',v_today,null);

    -- Siblings unpaid due in 3 days (milestone -3), one paid expiring in
    -- 7 days (milestone -7), one exempt (must be excluded).
    insert into public.subscriptions (
      id, player_id, plan_type, amount, start_date, end_date, status,
      exemption_reason)
    values
      ('qa-renewal-sub-1','qa-renewal-player-1','monthly',25,
       v_today + 3, v_today + 33, 'unpaid', null),
      ('qa-renewal-sub-2','qa-renewal-player-2','monthly',20,
       v_today + 3, v_today + 33, 'unpaid', null),
      ('qa-renewal-sub-4','qa-renewal-player-4','monthly',0,
       v_today + 3, v_today + 33, 'exempt', 'synthetic exemption');
    insert into public.subscriptions (
      id, player_id, plan_type, amount, start_date, end_date, status,
      payment_method, paid_at)
    values ('qa-renewal-sub-3','qa-renewal-player-3','monthly',25,
      v_today - 23, v_today + 7, 'paid', 'transfer', now());
    insert into public.transactions (
      id, type, category, amount, transaction_date, description,
      recorded_by, subscription_id, player_id)
    values ('qa-renewal-tx-3','revenue','subscription',25,v_today,
      'synthetic self-test','qa','qa-renewal-sub-3','qa-renewal-player-3');

    update internal.renewal_notification_settings
       set enabled = true, dry_run = false, in_app_enabled = false,
           telegram_enabled = false, whatsapp_enabled = true
     where id;

    v_result := internal.queue_renewal_notifications(
      v_today, array[v_parent], false);
    if (v_result->>'queued_groups')::integer <> 2
       or (v_result->>'queued_items')::integer <> 3 then
      raise exception 'self-test grouping failed: %', v_result;
    end if;
    select count(*) into v_count
      from internal.renewal_notification_outbox o
      join internal.renewal_notification_items i on i.outbox_id = o.id
     where o.parent_id = v_parent and o.milestone_offset = -3
       and o.total_amount = 45;
    if v_count <> 2 then
      raise exception 'self-test sibling group failed: %', v_count;
    end if;

    v_result := internal.queue_renewal_notifications(
      v_today, array[v_parent], false);
    if (v_result->>'queued_groups')::integer <> 0 then
      raise exception 'self-test dedupe failed: %', v_result;
    end if;

    -- One sibling becomes exempt after queueing: claim must drop that
    -- item and rebuild the group total from 45 to 25.
    update public.subscriptions
       set status = 'exempt', amount = 0,
           exemption_reason = 'synthetic exemption'
     where id = 'qa-renewal-sub-2';
    update internal.renewal_notification_outbox
       set scheduled_for = now() - interval '1 minute'
     where parent_id = v_parent;
    select * into v_claim from public.renewal_notification_claim('whatsapp', 10)
     where parent_id = v_parent and milestone_offset = -3;
    if v_claim.id is null or v_claim.recipient <> '97310000001'
       or (v_claim.payload->>'total_amount')::numeric <> 25 then
      raise exception 'self-test claim/rebuild failed: %', v_claim.payload;
    end if;
    if not public.renewal_notification_finish(
        v_claim.id, v_claim.claim_token, true, 'qa-provider-msg-1') then
      raise exception 'self-test finish failed';
    end if;
    if not public.renewal_notification_provider_status(
        'qa-provider-msg-1', 'delivered') then
      raise exception 'self-test provider status failed';
    end if;

    -- A fresh group whose only subscription becomes exempt must be
    -- cancelled at claim time instead of sent.
    insert into public.players (
      id, name, birth_date, blood_type, jersey_number, position,
      parent_name, parent_phone, parent_email, parent_id, status, notes,
      joined_date, team_id)
    values ('qa-renewal-player-5','لاعب اختبار ٥', date '2015-01-01','O+',5,'',
      'ولي أمر اختبار','10000001','qa-renewal@example.invalid',v_parent,
      'active','synthetic',v_today,null);
    insert into public.subscriptions (
      id, player_id, plan_type, amount, start_date, end_date, status)
    values ('qa-renewal-sub-5','qa-renewal-player-5','monthly',25,
      v_today, v_today + 30, 'unpaid');
    v_result := internal.queue_renewal_notifications(
      v_today, array[v_parent], false);
    if (v_result->>'queued_groups')::integer <> 1 then
      raise exception 'self-test fresh group failed: %', v_result;
    end if;
    update public.subscriptions
       set status = 'exempt', amount = 0,
           exemption_reason = 'synthetic exemption'
     where id = 'qa-renewal-sub-5';
    update internal.renewal_notification_outbox
       set scheduled_for = now() - interval '1 minute'
     where parent_id = v_parent and status = 'queued';
    select count(*) into v_count
      from public.renewal_notification_claim('whatsapp', 10)
     where parent_id = v_parent and milestone_offset = 0;
    if v_count <> 0 then
      raise exception 'self-test stale claim was not cancelled';
    end if;
    select count(*) into v_count
      from internal.renewal_notification_outbox
     where parent_id = v_parent and status = 'cancelled';
    if v_count <> 1 then
      raise exception 'self-test cancellation record missing';
    end if;

    -- Opt-out blocks new queueing for a fresh milestone.
    update internal.renewal_notification_preferences
       set whatsapp_opt_in = false, whatsapp_opted_out_at = now()
     where parent_id = v_parent;
    v_result := internal.queue_renewal_notifications(
      v_today + 2, array[v_parent], false);
    if (v_result->>'queued_groups')::integer <> 0 then
      raise exception 'self-test opt-out failed: %', v_result;
    end if;

    raise exception 'qa_renewal_self_test_rollback';
  exception when others then
    if sqlerrm <> 'qa_renewal_self_test_rollback' then raise; end if;
  end;
  return jsonb_build_object('passed', true, 'checks', jsonb_build_array(
    'sibling_grouping','dedupe','paid_expiring_candidate','exempt_excluded',
    'claim_finish','provider_status','stale_group_cancelled','opt_out',
    'synthetic_data_rolled_back'));
end $$;
revoke all on function internal.renewal_notification_self_test()
  from public, anon, authenticated;

select internal.renewal_notification_self_test();
