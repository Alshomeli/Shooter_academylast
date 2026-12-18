CREATE OR REPLACE FUNCTION internal.get_parent_academy_activities()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_team_ids text[];
begin
  if (select auth.uid()) is null or not internal.has_role(array['parent']::text[]) then
    raise exception 'Not authorized to view parent activities' using errcode = '42501';
  end if;

  -- Membership, not current activity status, determines family visibility.
  select coalesce(array_agg(distinct p.team_id), array[]::text[])
    into v_team_ids
    from public.players p
    join public.parents pa on pa.id = p.parent_id
   where pa.user_id = (select auth.uid())
     and p.archived_at is null and p.team_id is not null;

  return jsonb_build_object(
    'teams', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'name', t.name, 'ageGroup', t.age_group
      ) order by t.name)
      from public.teams t where t.id = any(v_team_ids)
    ), '[]'::jsonb),
    'trainings', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', x.id, 'teamId', x.team_id, 'title', x.title,
        'sessionDate', x.session_date, 'durationMinutes', x.duration_minutes,
        'status', x.status
      ) order by x.session_date desc, x.id)
      from (select id, team_id, title, session_date, duration_minutes, status
            from public.trainings where team_id = any(v_team_ids) order by session_date desc, id limit 500) x
    ), '[]'::jsonb),
    'matches', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', x.id, 'teamId', x.team_id, 'opponent', x.opponent,
        'matchDate', x.match_date, 'location', x.location,
        'result', x.result, 'academyScore', x.academy_score,
        'opponentScore', x.opponent_score
      ) order by x.match_date desc, x.id)
      from (select id, team_id, opponent, match_date, location,
                   result, academy_score, opponent_score
            from public.matches where team_id = any(v_team_ids) order by match_date desc, id limit 500) x
    ), '[]'::jsonb),
    -- No verified team-to-tournament relation exists. Preserve the response shape,
    -- but do not expose unrelated tournaments to a family.
    'tournaments', '[]'::jsonb
  );
end;$function$
;

revoke all on function internal.get_parent_academy_activities() from public, anon;
grant execute on function internal.get_parent_academy_activities() to authenticated;
create or replace function public.get_parent_academy_activities() returns jsonb
language sql stable security invoker set search_path='' as $$
 select internal.get_parent_academy_activities();
$$;
revoke all on function public.get_parent_academy_activities() from public, anon;
grant execute on function public.get_parent_academy_activities() to authenticated;

-- A restrictive policy composes with existing, potentially broader SELECT policies.
-- Accounts without the parent role and active managers retain their staff visibility.
drop policy if exists parent_players_hide_archived on public.players;
create policy parent_players_hide_archived on public.players
as restrictive for select to authenticated
using (
  archived_at is null
  or (select internal.is_academy_admin())
  or not (select coalesce(internal.has_role(array['parent']::text[]), false))
);
