import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';

test('album controls start with the visible action and count and identify the album in both languages', () => {
  const script = `
    import { createElement } from 'react';
    import { renderToStaticMarkup } from 'react-dom/server';
    import { AcademyGallery } from './src/components/AcademyGallery.tsx';
    for (const lang of ['ar', 'en']) {
      const album = lang === 'ar' ? 'المهرجان' : 'Festival';
      const photo = { album, src: '/one.webp', title: 'A', alt: 'A', caption: '' };
      const photos = [photo, {...photo, src: '/two.webp'}, {...photo, album: 'B'}];
      console.log(renderToStaticMarkup(createElement(AcademyGallery, { lang, photos })));
    }
  `;
  const html = execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
    cwd: new URL('..', import.meta.url),
    env: { ...process.env, TSX_TSCONFIG_PATH: 'tsconfig.app.json' },
    encoding: 'utf8',
  });
  const buttons = [...html.matchAll(/<figure><button[^>]*aria-label="([^"]+)"[^>]*>(.*?)<\/button>/g)];
  const expected = [
    ['عرض صور النشاط (2)', 'المهرجان'], ['عرض صور النشاط (1)', 'B'],
    ['View Activity Photos (2)', 'Festival'], ['View Activity Photos (1)', 'B'],
  ];
  assert.equal(buttons.length, expected.length);
  for (const [i, [, label, contents]] of buttons.entries()) {
    const visible = contents.replace(/<[^>]+>/g, '').trim();
    assert.equal(visible, expected[i][0]);
    assert.ok(label.startsWith(visible), label);
    assert.ok(label.includes(expected[i][1]), label);
  }
});
