import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { academyLogoSource, navigationLogo } from '../src/lib/branding.ts';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('the favicon, login, join and navigation share one small, real WebP', () => {
  const icon = read('index.html').match(/<link rel="icon" type="image\/webp" href="([^"]+)"/)?.[1];
  assert.equal(icon, navigationLogo());
  const bytes = readFileSync(new URL('../public' + icon, import.meta.url));
  assert.equal(bytes.toString('ascii', 8, 12), 'WEBP');
  assert.ok(bytes.length < 20 * 1024);
  for (const page of ['src/components/Login.tsx', 'src/views/PublicJoin.tsx']) {
    assert.ok(read(page).includes('src="' + icon + '"'), page);
  }
});

test('compact navigation preserves custom branding and the original print asset', () => {
  assert.equal(academyLogoSource(), '/shooter-logo-transparent.png');
  for (const fallback of [undefined, '', '/shooter-logo-transparent.png', 'public/shooter-logo.svg']) {
    assert.equal(navigationLogo(fallback), '/shooter-header-logo.webp');
  }
  for (const custom of ['/other.png', 'https://example.org/custom.webp', 'data:image/svg+xml,test']) {
    assert.equal(navigationLogo(custom), custom);
  }
});

test('the Arabic search title matches both the initial document and the rendered home page', () => {
  const html = read('index.html');
  const title = html.match(/<title>(.+)<\/title>/)?.[1];
  assert.match(title, /البحرين/);
  for (const tag of ['property="og:title"', 'name="twitter:title"']) {
    assert.ok(html.includes(tag + ' content="' + title + '"'));
  }
  assert.ok(read('src/views/AcademyHome.tsx').includes("'" + title + "'"));
});
