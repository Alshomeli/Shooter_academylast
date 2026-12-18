import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

test('parent activity and archived-player visibility use the family boundary', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create schema internal;
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create function internal.has_role(roles text[]) returns boolean language sql stable as $$
        select string_to_array(current_setting('test.actor_role',true), ',') && roles
      $$;
      create function internal.is_academy_admin() returns boolean language sql stable as $$
        select internal.has_role(array['manager'])
      $$;
      grant usage on schema auth, internal to authenticated;
      create table public.parents (id text primary key, user_id uuid);
      create table public.players (id text primary key, parent_id text, team_id text, archived_at timestamptz, status text);
      create table public.teams (id text primary key, name text, age_group text);
      create table public.trainings (id text primary key, team_id text, title text, session_date date, duration_minutes integer, status text);
      create table public.matches (id text primary key, team_id text, opponent text, match_date date, location text, result text, academy_score int, opponent_score int);
      create table public.tournaments (id text primary key);
      alter table public.players enable row level security;
      grant select on public.players to authenticated;
      create function internal.parent_owns_player(parent_row text) returns boolean
        language sql stable security definer set search_path = '' as $$
        select exists(select 1 from public.parents p where p.id=parent_row and p.user_id=auth.uid())
      $$;
      create policy existing_visibility on public.players for select to authenticated
        using (internal.has_role(array['manager']) or internal.parent_owns_player(parent_id));
      insert into public.parents values
        ('pa','00000000-0000-0000-0000-000000000001'),
        ('pb','00000000-0000-0000-0000-000000000002');
      insert into public.teams values ('a','A','A'),('b','B','B'),('c','C','C');
      insert into public.players values
        ('a1','pa','a',null,'inactive'),('a2','pa','a',null,'active'),
        ('a3','pa','c',now(),'inactive'),('b1','pb','b',null,'active');
      insert into public.trainings (id,team_id) values ('a-t','a'),('b-t','b'),('c-t','c');
      insert into public.matches (id,team_id) values ('a-m','a'),('b-m','b'),('c-m','c');
      insert into public.tournaments values ('unlinked');
    `);
    await db.exec(await readFile(new URL('../supabase/migrations/20261219010101_scope_parent_activities_and_archived_reads.sql', import.meta.url), 'utf8'));
    await db.exec("set role authenticated; set test.actor_role='parent';");
    for (const [sub, team, children] of [
      ['00000000-0000-0000-0000-000000000001', 'a', ['a1', 'a2']],
      ['00000000-0000-0000-0000-000000000002', 'b', ['b1']],
      ['00000000-0000-0000-0000-000000000003', null, []],
    ]) {
      await db.query("select set_config('request.jwt.claim.sub', $1, false)", [sub]);
      const { rows: [{ activity }] } = await db.query('select public.get_parent_academy_activities() as activity');
      assert.deepEqual(activity.teams.map((row) => row.id), team ? [team] : []);
      assert.deepEqual(activity.trainings.map((row) => row.teamId), team ? [team] : []);
      assert.deepEqual(activity.matches.map((row) => row.teamId), team ? [team] : []);
      assert.deepEqual(activity.tournaments, []);
      const { rows } = await db.query('select id from public.players order by id');
      assert.deepEqual(rows.map((row) => row.id), children);
    }
    await db.exec("set test.actor_role='manager';");
    const { rows } = await db.query('select id from public.players order by id');
    assert.deepEqual(rows.map((row) => row.id), ['a1', 'a2', 'a3', 'b1']);
    await db.exec("set test.actor_role='manager,parent';");
    const dual = await db.query('select id from public.players order by id');
    assert.deepEqual(dual.rows.map((row) => row.id), ['a1', 'a2', 'a3', 'b1']);
  } finally {
    await db.close();
  }
});
