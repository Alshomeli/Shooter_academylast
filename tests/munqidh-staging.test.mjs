import test from 'node:test';
import assert from 'node:assert/strict';
import { showTestMunqidh } from '../src/lib/munqidh-staging.ts';

const target = 'https://isqsnmtfdsmokbzvktkc.supabase.co';
test('preview rejects other projects and missing or misleading URLs', () => {
  for (const url of [undefined, '', 'https://other.supabase.co', target+'.example.org', target+'/other', target.replace('https:', 'http:')])
    assert.equal(showTestMunqidh(url, 'manager'), false);
});
test('preview uses the four staff roles of the seven test profiles', () => {
  for (const role of ['manager','accountant','coach','receptionist'])
    assert.equal(showTestMunqidh(target+'/',role), true);
  for (const role of ['parent','student','unknown',''])
    assert.equal(showTestMunqidh(target,role), false);
});
