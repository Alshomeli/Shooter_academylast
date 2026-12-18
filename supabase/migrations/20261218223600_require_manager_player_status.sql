-- Separate subscription settlement from first activation or re-activation.
-- Do not rewrite players, subscriptions, or receipts when installing this migration.
drop trigger if exists activate_paid_player on public.subscriptions;

create function internal.require_manager_player_status()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    -- Registration can still create a pending/inactive profile.
    if new.status is distinct from 'active' then return new; end if;
  elsif new.status is not distinct from old.status then
    return new;
  end if;

  if (select internal.is_academy_admin()) is not true then
    raise exception 'Active manager required to change player status' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke all on function internal.require_manager_player_status() from public, anon, authenticated, service_role;

create trigger require_manager_player_status
before insert or update on public.players
for each row execute function internal.require_manager_player_status();
