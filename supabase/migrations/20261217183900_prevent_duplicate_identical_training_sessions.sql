-- Serialize identical session creation at the data boundary. Old null times
-- compare to each other, not to a scheduled time. Different times are valid.
create unique index trainings_identical_session_uidx
on public.trainings (team_id, session_date, session_time, lower(btrim(title)), duration_minutes)
nulls not distinct;
