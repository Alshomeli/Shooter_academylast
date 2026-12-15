import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { OFFICIAL_ORIGIN, officialRedirect } from '../src/lib/official-site.ts';

test('legacy links open the official site with routing and auth data intact', () => {
  assert.equal(OFFICIAL_ORIGIN, 'https://shooter.academy');
  for (const host of ['shooter-academy-new-1vvk.bolt.host', 'www.shooter.academy']) {
    for (const suffix of ['/', '/?lang=en#news', '/?tab=registration-admin', '/?view=login&code=a%2Bb', '/#access_token=example&type=recovery', '/oauth/consent?authorization_id=test', '//other.example/path']) {
      const target = officialRedirect(new URL('https://' + host + suffix));
      assert.equal(target, OFFICIAL_ORIGIN + suffix);
      assert.equal(officialRedirect(new URL(target)), null);
    }
  }
});

test('previews, other hosts and development stay put', () => {
  for (const url of ['http://localhost:5173', 'https://preview.bolt.host', 'https://www.shooter.academy.example']) {
    assert.equal(officialRedirect(new URL(url)), null);
  }
});

test('public metadata stays on the official domain across both entry points', () => {
  for (const path of ['src/main.tsx', 'src/views/AcademyHome.tsx']) {
    const source = readFileSync(new URL('../' + path, import.meta.url), 'utf8');
    assert.match(source, /canonical\.href = new URL\(.*OFFICIAL_ORIGIN\)/);
    assert.doesNotMatch(source, /new URL\(.*window\.location\.origin\)/);
  }
});
