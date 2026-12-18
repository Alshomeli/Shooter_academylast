import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

test('payment settlement and renewal do not change eligibility; an active manager activates', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create schema internal;
      create role anon;
      create role authenticated;
      create role service_role;
      create function internal.is_academy_admin() returns boolean language sql stable
      as $$ select current_setting('test.actor', true) = 'active-manager' $$;
      create table public.players (id text primary key, status text, team_id text, notes text);
      create table public.subscriptions (id text primary key, player_id text, status text);
      create function internal.activate_paid_player() returns trigger language plpgsql as $$
        begin return new; end $$;
      create trigger activate_paid_player after insert or update of status on public.subscriptions
        for each row execute function internal.activate_paid_player();
      insert into public.players values ('pending','inactive','y2016',null), ('renewing','active','y2018',null);
      insert into public.subscriptions values ('join','pending','pending'), ('renew','renewing','pending');
    `);
    await db.exec(await readFile(new URL('../supabase/migrations/20261218223600_require_manager_player_status.sql', import.meta.url), 'utf8'));
    assert.equal((await db.query("select count(*)::int as n from pg_trigger where tgname='activate_paid_player'")).rows[0].n, 0);
    await db.exec(`select set_config('test.actor','accountant',false);
      update public.subscriptions set status='paid';
      update public.players set notes='received' where id='pending';`);
    assert.deepEqual((await db.query('select id,status,team_id from public.players order by id')).rows, [
      { id: 'pending', status: 'inactive', team_id: 'y2016' },
      { id: 'renewing', status: 'active', team_id: 'y2018' },
    ]);
    assert.equal((await db.query("select count(*)::int as n from public.subscriptions where status='paid'")).rows[0].n, 2);
    for (const actor of ['inactive-manager','coach','receptionist','parent','']) {
      await db.query("select set_config('test.actor',$1,false)", [actor]);
      await assert.rejects(
        db.query("update public.players set status='active' where id='pending'"),
        { code: '42501' },
      );
    }
    assert.equal((await db.query("select status from public.players where id='pending'")).rows[0].status, 'inactive');
    await db.exec(`select set_config('test.actor','active-manager',false);
      update public.players set status='active' where id='pending';`);
    assert.equal((await db.query("select status from public.players where id='pending'")).rows[0].status, 'active');
  } finally { await db.close(); }
});
