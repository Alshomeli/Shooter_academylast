-- The Telegram provider secret remains in Vault. Only compare server-side digests.
create function public.shooter_check_telegram_v1(p_digest text)
returns boolean language sql stable security definer set search_path='' as $check$
 select p_digest ~ '^[0-9a-f]{64}$' and exists (
  select 1 from vault.decrypted_secrets where name='shooter_telegram_webhook_v1'
    and length(decrypted_secret)>0 and encode(extensions.digest(decrypted_secret,'sha256'),'hex')=p_digest
 );
$check$;
revoke all on function public.shooter_check_telegram_v1(text) from public,anon,authenticated;
grant execute on function public.shooter_check_telegram_v1(text) to service_role;

-- Keep the existing coach completion feature scoped to one reviewed session.
create function public.shooter_coach_close_v1(p_chat bigint,p_ref text,p_confirm boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $close$
declare
 v_staff text; v_id text; v_team text; v_caption text; v_total int; v_marked int;
 v_day date:=(now() at time zone 'Asia/Bahrain')::date;
begin
 select i.staff_id into v_staff from internal.telegram_identity(p_chat) i where i.role='coach';
 if v_staff is null or p_chat<=0 then return jsonb_build_object('error','denied');end if;
 select tr.id,t.id,concat_ws(' · ',t.name,tr.title) into v_id,v_team,v_caption
 from public.trainings tr join public.teams t on t.id=tr.team_id
 where tr.session_date=v_day and md5(tr.id)=p_ref and tr.status='scheduled' and t.status='active'
 and t.coach_id=v_staff and t.category_kind='team' and internal.coach_has_team(v_staff,t.id)
 for update of tr for share of t;
 if not found then return jsonb_build_object('error','unavailable');end if;
 select count(*),count(a.id) into v_total,v_marked from public.players p left join public.attendance a
  on a.player_id=p.id and a.training_id=v_id where p.team_id=v_team and p.status='active' and p.archived_at is null;
 if v_total=0 or v_marked<>v_total then return jsonb_build_object('error','incomplete','missing',v_total-v_marked);end if;
 if p_confirm is true then
  if public.telegram_complete_training(p_chat,v_id) is not true then return jsonb_build_object('error','unavailable');end if;
 end if;
 return jsonb_build_object('title',v_caption,'n',v_total,'day',v_day,'done',p_confirm);
end $close$;
revoke all on function public.shooter_coach_close_v1(bigint,text,boolean) from public,anon,authenticated;
grant execute on function public.shooter_coach_close_v1(bigint,text,boolean) to service_role;