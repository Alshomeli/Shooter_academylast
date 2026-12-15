-- Operational links are distinct from separately configured manager alerts.
-- Keep direct updates to chat IDs, roles and activation flags closed under RLS.
create or replace function internal.disconnect_own_telegram()
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null then raise insufficient_privilege; end if;
  -- Lock pending codes before the link, matching the bot's consumption order.
  delete from public.telegram_link_codes
    where user_id = actor and consumed_at is null;
  update public.telegram_user_links
    set is_active = false, last_seen_at = now()
    where user_id = actor and is_active;
  return not exists (
    select 1 from public.telegram_user_links where user_id = actor and is_active
  );
end $$;
revoke all on function internal.disconnect_own_telegram() from public, anon, service_role;
grant execute on function internal.disconnect_own_telegram() to authenticated;

create or replace function public.disconnect_my_telegram()
returns boolean language sql security invoker set search_path = '' as $$
  select internal.disconnect_own_telegram();
$$;
revoke all on function public.disconnect_my_telegram() from public, anon;
grant execute on function public.disconnect_my_telegram() to authenticated;
