import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isPublicJoin, isUnknownAppPath } from '../src/lib/public-entry.ts';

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
