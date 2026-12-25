import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeShooterSoft404 as normalize } from './soft-404.mjs';
const origin = 'https://shooter.academy';
const req = (path, method = 'GET') => new Request(new URL(path, origin), { method });
const html = () => new Response('upstream app shell', { headers: {
  'content-type': 'text/html; charset=UTF-8', 'content-encoding': 'gzip',
  'etag': 'old', 'x-content-type-options': 'nosniff'
}});
for (const path of ['/', '/?lang=en', '/?view=login', '/?view=registration', '/join/', '/join?lang=en',
  '/login', '/parent', '/coach', '/privacy', '/terms', '/oauth/consent',
  '/auth/callback', '/reset/custom?code=sample', '/custom?token_hash=sample',
  '/images/hero.webp', '/api/health', '/home/hero', '/robots.txt', '/sitemap.xml', '/forgot-password.html',
  'https://preview.example/missing']) {
  test('preserves ' + path, () => { const r = html(); assert.equal(normalize(req(path), r), r); });
}
for (const method of ['GET', 'HEAD']) {
  test('unknown ' + method + ' returns genuine noindex 404', async () => {
    const r = normalize(req('/missing-seo-example', method), html());
    assert.equal(r.status, 404);
    assert.equal(r.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal(r.headers.get('etag'), null);
    assert.equal(r.headers.get('content-encoding'), null);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    const body = await r.text();
    if (method === 'GET') assert.match(body, /الصفحة غير موجودة/);
    else assert.equal(body, '');
  });
}
test('does not alter redirects, upstream errors, JSON or non-navigation writes', () => {
  for (const r of [Response.redirect(origin), new Response('down', { status: 503 }), Response.json({ok:true})]) {
    assert.equal(normalize(req('/missing'), r), r);
  }
  const r = html(); assert.equal(normalize(req('/missing', 'POST'), r), r);
});
