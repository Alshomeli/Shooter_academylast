-- Optional for pre-existing sessions; the guided form requires it for new sessions.
alter table public.trainings add column if not exists session_time time without time zone;
