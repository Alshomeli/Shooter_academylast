import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DEFAULT_PAGE_SIZE, readAllPages } from '../src/lib/read-all-pages.ts';

test('reads every ordered row despite a lower server-side cap', async () => {
  const count = 1007;
  const fixtures = Array.from({ length: count }, (_, i) => ({ id: String(i).padStart(4, '0') }));
  const calls = [];
  const actual = await readAllPages(async (afterId, limit) => {
    calls.push(afterId);
    assert.equal(limit, DEFAULT_PAGE_SIZE);
    return { data: fixtures.filter(row => afterId === null || row.id > afterId).slice(0, 137), error: null };
  });
  assert.deepEqual(actual, fixtures);
  assert.deepEqual(calls.slice(0, 2), [null, '0136']);
  assert.equal(calls.at(-1), fixtures.at(-1).id);
});

test('a failed page rejects instead of returning incomplete data', async () => {
  const failure = new Error('Network unavailable');
  await assert.rejects(readAllPages(async after => after === null
    ? { data: [{ id: 'one' }], error: null }
    : { data: null, error: failure }), error => error === failure);
});

test('repeated IDs reject instead of looping or double counting', async () => {
  await assert.rejects(readAllPages(async () => ({ data: [{ id: 'one' }], error: null })), /repeated pagination key/);
});

test('store applies the same unique ordering and cursor to attendance and subscriptions', () => {
  const store = readFileSync(new URL('../src/lib/store.ts', import.meta.url), 'utf8');
  assert.match(store, /\.order\('id', \{ ascending: true \}\)\.limit\(limit\)/);
  assert.match(store, /ordered\.gt\('id', afterId\)/);
  assert.match(store, /fetchAll(?:<Subscription>)?\('subscriptions'/);
  assert.match(store, /fetchAll\('attendance'/);
});
