import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';
import { PGlite } from '@electric-sql/pglite';

const path = new URL('../src/lib/db-mappers.ts', import.meta.url);
const source = await readFile(path, 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const { mapTraining, trainingToRow } = await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'));

test('training clock time remains separate from its Bahrain calendar date and old rows read without a time', () => {
  const row = { id: 'test-1', team_id: 'demo', title: 'Test', session_date: '2026-12-18', duration_minutes: 60, objectives: '' };
  assert.equal(mapTraining(row).sessionTime, undefined);
  assert.equal('session_time' in trainingToRow(mapTraining(row)), false);
  const scheduled = mapTraining({ ...row, session_time: '18:30:00' });
  assert.equal(scheduled.sessionTime, '18:30');
  assert.equal(scheduled.sessionDate, '2026-12-18');
  assert.equal(trainingToRow(scheduled).session_time, '18:30');
  assert.equal(trainingToRow({ ...scheduled, sessionTime: '' }).session_time, null);
});

test('additive time migration preserves existing sessions and stores only the new session clock time', async () => {
  const db = new PGlite();
  try {
    await db.exec("create table public.trainings (id text primary key, session_date date not null); insert into public.trainings values ('kept', '2026-12-17');");
    await db.exec(await readFile(new URL('../supabase/migrations/20261217170513_training_session_time_for_guided_workflow.sql', import.meta.url), 'utf8'));
    await db.exec("insert into public.trainings (id, session_date, session_time) values ('new', '2026-12-18', '18:30');");
    const { rows } = await db.query("select id, session_date::text, session_time::text from public.trainings order by id");
    assert.deepEqual(rows, [
      { id: 'kept', session_date: '2026-12-17', session_time: null },
      { id: 'new', session_date: '2026-12-18', session_time: '18:30:00' },
    ]);
  } finally {
    await db.close();
  }
});
