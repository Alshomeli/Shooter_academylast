-- Count the current roster without exposing individual rows or including pending applications.
create function public.munqidh_player_counts_v1(p_chat bigint,p_actor uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $counts$
begin
 if p_chat is null or p_chat<=0 or not exists (
   select from internal.telegram_identity(p_chat) i where i.user_id=p_actor and i.role='manager'
 ) then return jsonb_build_object('error','denied'); end if;
 return (select jsonb_build_object('registered',count(*),
    'active',count(*) filter(where status='active'),
    'inactive',count(*) filter(where status='inactive'))
   from public.players where archived_at is null);
end $counts$;
revoke all on function public.munqidh_player_counts_v1(bigint,uuid) from public,anon,authenticated;
grant execute on function public.munqidh_player_counts_v1(bigint,uuid) to service_role;
