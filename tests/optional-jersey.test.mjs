import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateNumber, validateJerseyUnique } from '../src/lib/validation.ts';

test('player editor preserves the unassigned jersey instead of assigning 1', () => {
  const source = readFileSync('src/views/Players.tsx', 'utf8');
  assert.match(source, /jerseyNumber: player\?\.jerseyNumber \?\? 0/);
  assert.match(source, /if \(form\.jerseyNumber !== 0\) \{[\s\S]*validateJerseyUnique/);
  assert.match(source, /value=\{form\.jerseyNumber \|\| ''\}/);
  assert.equal(validateNumber(100, 1, 99, 'Jersey').valid, false);
  assert.equal(validateJerseyUnique(7, [{ id: 'other', jerseyNumber: 7 }], 'current').valid, false);
});
test('manager can activate approved players with no assigned jersey', () => {
  const source = readFileSync('src/views/RegistrationAdmin.tsx', 'utf8');
  assert.match(source, /data\?\.jerseyNumber \|\| 0/);
  assert.match(source, /regAssignJersey\} \(اختياري\)/);
  assert.match(source, /onClick=\{\(\) => onFinalize\(child\.playerId!\)\}\s+disabled=\{actionLoading \|\| !selectedTeam\}/);
});
