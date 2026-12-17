import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';

test('the database keeps one identical training even when both inserts use distinct IDs', async () => {
 const db=new PGlite();
 try {
  await db.exec(`create table public.trainings (
    id text primary key, team_id text not null, session_date date not null,
    session_time time, title text not null, duration_minutes integer not null
  );`);
  await db.exec(await readFile(new URL('../supabase/migrations/20261217183900_prevent_duplicate_identical_training_sessions.sql',import.meta.url),'utf8'));
  const insert=(id, time, title, team='qa-coach')=>db.query(
    'insert into public.trainings values ($1,$2,$3,$4,$5,$6)',
    [id,team,'2026-12-24',time,title,60],
  );
  const results=await Promise.allSettled([insert('id-1','18:00','  Passing '),insert('id-2','18:00','passing')]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  const rejected=results.find(r=>r.status==='rejected');
  assert.equal(rejected.reason.code,'23505');
  assert.equal(rejected.reason.constraint,'trainings_identical_session_uidx');
  await insert('id-3','19:00','passing');
  await insert('id-4','18:00','passing','qa-other');
  await insert('id-5',null,'passing');
  await assert.rejects(insert('id-6',null,'passing'),{code:'23505'});
  const got=await db.query('select count(*)::int as n from public.trainings');
  assert.equal(got.rows[0].n,4);
 } finally { await db.close(); }
});
