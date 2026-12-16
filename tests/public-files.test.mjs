import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const guard = directory => spawnSync(process.execPath, ['scripts/verify-public-files.mjs', directory], { encoding: 'utf8' });

test('repository public inventory passes the same check run before build', () => {
  const result = guard('public');
  assert.equal(result.status, 0, result.stderr);
});

test('the public inventory guard catches internal text while allowing site metadata and media', t => {
  const directory = mkdtempSync(join(tmpdir(), 'shooter-public-files-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  writeFileSync(join(directory, 'robots.txt'), '');
  writeFileSync(join(directory, 'academy.webp'), '');
  assert.equal(guard(directory).status, 0);
  writeFileSync(join(directory, 'design-brief.txt'), '');
  const result = guard(directory);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /design-brief\.txt/);
});
