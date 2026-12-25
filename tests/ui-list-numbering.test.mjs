import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { formatListNumber, newestFirst } from '../src/lib/ui-list-order.ts';

test('row numbers start at one and use the current language without grouping', () => {
  assert.equal(formatListNumber(0, 'ar'), '١');
  assert.equal(formatListNumber(21, 'ar'), '٢٢');
  assert.equal(formatListNumber(0, 'en'), '1');
  assert.equal(formatListNumber(1000, 'en'), '1001');
});

test('recent notifications use actual time across offsets, invalid timestamps stay last, and sorting is non-mutating', () => {
  const input = [
    { id: 'invalid', timestamp: 'not a timestamp' },
    { id: 'older', timestamp: '2026-12-25T22:01:00+03:00' },
    { id: 'newer', timestamp: '2026-12-25T20:00:00Z' },
    { id: 'tied', timestamp: '2026-12-25T23:00:00+03:00' },
  ];
  assert.deepEqual(newestFirst(input).map(x => x.id), ['newer', 'tied', 'older', 'invalid']);
  assert.equal(input[0].id, 'invalid');
});

test('visible notification and recipient rows number the final list, without changing the stored records', () => {
  const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
  assert.match(read('../src/App.tsx'), /newestFirst\(data\.notifications\)[\s\S]*?orderedNotifications\.map\(\(n, index\)[\s\S]*?<ListNumber index=\{index\}/);
  assert.match(read('../src/views/Messages.tsx'), /recipients\.map\(\(player, index\)[\s\S]*?<ListNumber index=\{index\}/);
  assert.match(read('../src/views/AuditLogs.tsx'), /newestFirst\(logs\.filter[\s\S]*?map\(\(log, index\)[\s\S]*?<ListNumber index=\{index\}/);
});
