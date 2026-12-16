import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

// Test configuration only; no remote URL or credential is accepted.
export function configureLocalFamilyPilot(parentId, enabled) {
  assert.equal(process.env.CI, 'true');
  assert.ok(!existsSync('supabase/.temp/project-ref'), 'Refusing a linked checkout');
  assert.ok(!process.env.SUPABASE_ACCESS_TOKEN, 'Refusing remote credentials');
  assert.match(parentId, /^family-parent-[0-9a-f]{8}$/);
  assert.equal(typeof enabled, 'boolean');
  const output = execFileSync('psql', [
    '-X', '-h', '127.0.0.1', '-p', '54322', '-U', 'postgres', '-d', 'postgres',
    '-v', 'ON_ERROR_STOP=1', '-Atc',
    `update internal.family_receipt_pilot set parent_id = '${parentId}', enabled = ${enabled} where singleton`,
  ], { encoding: 'utf8', env: { PATH: process.env.PATH, PGPASSWORD: 'postgres' } });
  assert.match(output, /UPDATE 1/);
}
