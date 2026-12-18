-- Proof approval is a distinct manager action, not a side effect of any payment.
-- Reuse the current age-category resolver and keep coach visibility team-scoped.
create function internal.activate_player_from_manager_proof(p_player text, p_subscription text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_player public.players; v_team text;
begin
  select * into v_player from public.players where id=p_player for update;
  if not found or v_player.archived_at is not null then return; end if;
  if not exists (
    select 1 from public.subscriptions s
    where s.id=p_subscription and s.player_id=p_player and s.status='paid'
  ) then raise exception 'Approved proof must reference a paid player subscription'; end if;

  -- An already active player keeps their team on renewal. First proof
  -- approval still normalizes the team if an older receipt RPC set active
  -- before changing the receipt status.
  if v_player.status='active' and v_player.team_id is not null and exists (
    select 1 from public.subscriptions s
    where s.player_id=p_player and s.id<>p_subscription and s.status='paid'
  ) then return; end if;

  v_team := internal.birth_year_team(v_player.birth_date);
  update public.players set status='active',team_id=v_team
  where id=p_player and (status,team_id) is distinct from ('active'::text,v_team);
end $$;
revoke all on function internal.activate_player_from_manager_proof(text,text) from public,anon,authenticated,service_role;

create function internal.activate_on_approved_player_proof()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_line record;
begin
  if old.status is distinct from 'pending' or new.status is distinct from 'approved' then return new; end if;

  -- Payment staff may reconcile payments where already permitted. Only
  -- the signed-in active manager who reviewed the proof can activate.
  perform 1 from public.staff s where s.id=new.reviewed_by
    and s.user_id=(select auth.uid()) and s.status='active' and s.role='manager'
    for share;
  if not found then return new; end if;

  if tg_table_name='payment_proofs' then
    perform internal.activate_player_from_manager_proof(new.player_id,new.subscription_id);
  elsif tg_table_name='family_payment_receipts' then
    for v_line in
      select i.player_id,i.subscription_id from public.family_payment_receipt_items i
      where i.receipt_id=new.id order by i.player_id,i.subscription_id
    loop
      perform internal.activate_player_from_manager_proof(v_line.player_id,v_line.subscription_id);
    end loop;
  end if;
  return new;
end $$;
revoke all on function internal.activate_on_approved_player_proof() from public,anon,authenticated,service_role;

create trigger activate_after_manager_individual_proof
after update of status on public.payment_proofs
for each row execute function internal.activate_on_approved_player_proof();

create trigger activate_after_manager_family_proof
after update of status on public.family_payment_receipts
for each row execute function internal.activate_on_approved_player_proof();
