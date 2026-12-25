-- Private intake only. No payment or subscription is modified.
create table if not exists internal.whatsapp_receipt_intake (
  id uuid primary key default gen_random_uuid(),
  message_id text not null unique,
  reply_id text not null,
  media_id text not null,
  outbox_id uuid not null references internal.renewal_notification_outbox(id) on delete cascade,
  parent_id text not null references public.parents(id) on delete cascade,
  parent_user_id uuid not null,
  status text not null default 'receiving' check (status in ('receiving','failed','pending_review')),
  object_path text,
  created_at timestamptz not null default now(),
  last_attempt_at timestamptz not null default now(),
  check ((status='pending_review') = (object_path is not null))
);
alter table internal.whatsapp_receipt_intake enable row level security;
revoke all on internal.whatsapp_receipt_intake from public, anon, authenticated;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('whatsapp-receipt-intake','whatsapp-receipt-intake',false,5242880,array['image/jpeg','image/png'])
on conflict (id) do nothing;

create or replace function public.reserve_whatsapp_receipt(
 p_message_id text,p_reply_id text,p_media_id text,p_sender_phone text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;
begin
 if coalesce(p_message_id,'') !~ '^[[:alnum:]_:.+=/-]{8,255}$' or
    coalesce(p_reply_id,'') !~ '^[[:alnum:]_:.+=/-]{8,255}$' or
    coalesce(p_media_id,'') !~ '^[0-9]{5,32}$' or
    coalesce(p_sender_phone,'') !~ '^[0-9]{8,15}$' then return null; end if;
 insert into internal.whatsapp_receipt_intake(message_id,reply_id,media_id,outbox_id,parent_id,parent_user_id)
 select p_message_id,p_reply_id,p_media_id,o.id,pa.id,pa.user_id
 from internal.renewal_notification_outbox o
 join public.parents pa on pa.id=o.parent_id
 join internal.renewal_notification_preferences pref on pref.parent_id=pa.id and pref.whatsapp_opt_in
 where o.provider_message_id=p_reply_id and o.channel='whatsapp' and o.status='sent'
  and o.sent_at > now() - interval '60 days'
  and pa.status='active' and pa.user_id is not null
  and internal.normalize_whatsapp_phone(coalesce(nullif(btrim(pa.whatsapp_phone),''),pa.phone))=p_sender_phone
  and (select count(*) from public.parents p2 where p2.status='active' and
       internal.normalize_whatsapp_phone(coalesce(nullif(btrim(p2.whatsapp_phone),''),p2.phone))=p_sender_phone)=1
  and exists(select 1 from internal.renewal_notification_items i
      join public.subscriptions s on s.id=i.subscription_id
      join public.players p on p.id=s.player_id
      where i.outbox_id=o.id and i.status='active' and s.status='unpaid'
        and p.parent_id=pa.id and p.archived_at is null)
 on conflict (message_id) do update set status='receiving', last_attempt_at=now()
 where internal.whatsapp_receipt_intake.media_id=excluded.media_id
   and internal.whatsapp_receipt_intake.outbox_id=excluded.outbox_id
   and (internal.whatsapp_receipt_intake.status='failed'
     or (internal.whatsapp_receipt_intake.status='receiving' and internal.whatsapp_receipt_intake.last_attempt_at < now()-interval '2 minutes'))
 returning id into v_id;
 return v_id;
end $$;
revoke all on function public.reserve_whatsapp_receipt(text,text,text,text) from public,anon,authenticated;
grant execute on function public.reserve_whatsapp_receipt(text,text,text,text) to service_role;

create or replace function public.finish_whatsapp_receipt(p_intake uuid,p_object_path text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if p_object_path is not null and p_object_path not in (p_intake::text||'.jpg',p_intake::text||'.png') then return false; end if;
 update internal.whatsapp_receipt_intake
 set status=case when p_object_path is null then 'failed' else 'pending_review' end,object_path=p_object_path
 where id=p_intake and status='receiving';
 return found;
end $$;
revoke all on function public.finish_whatsapp_receipt(uuid,text) from public,anon,authenticated;
grant execute on function public.finish_whatsapp_receipt(uuid,text) to service_role;

create or replace function public.can_read_whatsapp_receipt(p_path text)
returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and exists(
  select 1 from internal.whatsapp_receipt_intake i join public.parents p on p.id=i.parent_id
  where i.object_path=p_path and i.status='pending_review' and
   (internal.has_role(array['manager']) or (p.status='active' and p.user_id=i.parent_user_id and p.user_id=auth.uid()))
 );
$$;
revoke all on function public.can_read_whatsapp_receipt(text) from public,anon;
grant execute on function public.can_read_whatsapp_receipt(text) to authenticated;
create policy whatsapp_receipt_owner_or_manager_read on storage.objects for select to authenticated
 using (bucket_id='whatsapp-receipt-intake' and public.can_read_whatsapp_receipt(name));

create or replace function public.list_whatsapp_receipt_intake()
returns table(id uuid,received_at timestamptz,object_path text,review_status text,parent_label text)
language sql stable security definer set search_path='' as $$
 select i.id,i.created_at,i.object_path,i.status,p.name
 from internal.whatsapp_receipt_intake i join public.parents p on p.id=i.parent_id
 where i.status='pending_review' and auth.uid() is not null and
  (internal.has_role(array['manager']) or (p.status='active' and p.user_id=i.parent_user_id and p.user_id=auth.uid()))
 order by i.created_at desc limit 100;
$$;
revoke all on function public.list_whatsapp_receipt_intake() from public,anon;
grant execute on function public.list_whatsapp_receipt_intake() to authenticated;
