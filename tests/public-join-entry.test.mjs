import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyPublicJoinDocument, isPublicJoin, isUnknownAppPath } from '../src/lib/public-entry.ts';

test('public join accepts direct and campaign URLs', () => {
  assert.equal(isPublicJoin('/', '?view=join&lang=ar&utm_source=instagram', ''), true);
  assert.equal(isPublicJoin('/join/', '?lang=en&utm_medium=social', '#details'), true);
  assert.equal(isPublicJoin('/login', '?view=join', ''), false);
});

test('public join preserves authentication and private entry redirects', () => {
  assert.equal(isPublicJoin('/', '?view=join&code=callback', ''), false);
  assert.equal(isPublicJoin('/', '?view=join&tab=registration', ''), false);
  assert.equal(isPublicJoin('/join', '', '#access_token=session'), false);
  assert.equal(isPublicJoin('/', '?view=join&error_description=cancelled', ''), false);
});

test('only unknown paths get the not-found view while portal and auth links remain available', () => {
  for (const path of ['/', '/parent/', '/coach', '/login', '/join', '/privacy', '/terms', '/oauth/consent/']) {
    assert.equal(isUnknownAppPath(path, '', ''), false);
  }
  assert.equal(isUnknownAppPath('/missing-page', '', ''), true);
  assert.equal(isUnknownAppPath('/auth/callback', '?code=test', ''), false);
});

test('public join declares its language and direction and uses a localized title', () => {
  const fake = { documentElement: { lang: 'ar', dir: 'rtl' }, title: 'Original' };
  applyPublicJoinDocument(fake, 'en');
  assert.deepEqual(fake, { documentElement: { lang: 'en', dir: 'ltr' }, title: 'Join | Shooter Academy' });
  applyPublicJoinDocument(fake, 'ar');
  assert.deepEqual(fake, { documentElement: { lang: 'ar', dir: 'rtl' }, title: 'طلب الانضمام | Shooter Academy' });
});
