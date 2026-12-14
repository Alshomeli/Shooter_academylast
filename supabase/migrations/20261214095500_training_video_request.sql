-- Apply only in the test environment after review. No media or family access here.
create schema if not exists training_media;
revoke all on schema training_media from public, anon, authenticated;
create table training_media.jobs (
  training_id text primary key references public.trainings(id) on delete cascade
    deferrable initially deferred,
  request_id uuid not null unique default gen_random_uuid(),
  state text not null default 'queued' check (state in ('queued','running','ready','failed')),
  requested_at timestamptz not null default now()
);
alter table training_media.jobs enable row level security;
revoke all on training_media.jobs from public, anon, authenticated;

-- Transient command consumed in the same transaction as the training write.
alter table public.trainings add column request_training_video boolean not null default false;
create function training_media.on_training_write() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id then
      raise exception 'Training ID cannot be changed';
    end if;
    if (new.team_id,new.title,new.objectives,new.duration_minutes)
      is distinct from (old.team_id,old.title,old.objectives,old.duration_minutes) then
      delete from training_media.jobs where training_id = old.id;
    end if;
  end if;
  if new.request_training_video then
    if not exists (
      select 1 from public.staff s join public.teams t on t.id = new.team_id
      where s.user_id = auth.uid() and s.status = 'active'
      and (s.role::text in ('manager','academy_admin') or
        (s.role::text in ('coach','goalkeeper_coach') and s.id in (t.coach_id,t.goalkeeper_coach_id)))
    ) then
      raise exception 'Video approval denied' using errcode = '42501';
    end if;
    insert into training_media.jobs(training_id) values(new.id)
      on conflict(training_id) do update set state='queued',request_id=gen_random_uuid(),requested_at=now()
      where training_media.jobs.state='failed';
    new.request_training_video := false;
  end if;
  return new;
end;
$$;
revoke all on function training_media.on_training_write() from public, anon, authenticated;
create trigger training_video_request before insert or update on public.trainings
  for each row execute function training_media.on_training_write();
