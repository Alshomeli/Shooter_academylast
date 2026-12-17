import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const headers = readFileSync(new URL('../public/_headers',import.meta.url),'utf8');
const html = readFileSync(new URL('../index.html',import.meta.url),'utf8');
const header = name => headers.split('\n').find(line => line.trimStart().startsWith(name + ':'))?.trim();
test('enforce inline event attribute blocking without enforcing a full script policy', () => {
  const policy=header('Content-Security-Policy');
  assert.match(policy, /; script-src-attr 'none'$/);
  assert.doesNotMatch(policy, /(?:;|:)\s*script-src\s/);
  assert.match(header('Content-Security-Policy-Report-Only'), /; script-src 'self'/);
});
test('the application HTML shell has no inline event attributes and retains its boot script', () => {
  assert.doesNotMatch(html, /<[^>]*\son[a-z]+\s*=/i);
  assert.match(html, /<script id="public-home-image-preload">/);
});
