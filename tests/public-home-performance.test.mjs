import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { isPublicHome } from '../src/lib/public-entry.ts';
import { afterPageLoad } from '../src/lib/after-page-load.ts';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const preload = html.split('<script id="public-home-image-preload">')[1].split('</script>')[0];

test('early banner preload follows public routing, including campaigns and auth callbacks', () => {
  const routes = [
    ['/', '', ''], ['/', '?lang=en&utm_source=instagram', '#programs'], ['/', '', '#faq'],
    ['///', '', '#top'], ['/parent', '', ''], ['/privacy', '', ''], ['/oauth/consent', '', ''],
    ...['view=login', 'view=join', 'view=registration', 'view=staff-registration', 'tab=subscriptions',
      'code=test', 'error=access_denied', 'token_hash=test', 'type=recovery',
      'authorization_id=test', 'oauth_return=/oauth/consent'].map(query => ['/', '?' + query, '']),
    ['/', '', '#access_token=test&type=recovery'], ['/', '', '#registration'],
  ];
  for (const [pathname, search, hash] of routes) {
    const links = [];
    vm.runInNewContext(preload, {
      URLSearchParams, location: { pathname, search, hash },
      document: {
        createElement: () => ({ setAttribute(name, value) { this[name] = value; } }),
        head: { appendChild: link => links.push(link) },
      },
    });
    assert.equal(links.length, Number(isPublicHome(pathname, search, hash)), pathname + search + hash);
    if (links.length) {
      assert.equal(links[0].as, 'image');
      assert.equal(links[0].fetchpriority, 'high');
      assert.equal(links[0].imagesizes, '100vw');
      // Preload and rendered image must select the same resource at every width.
      const home = readFileSync(new URL('../src/views/AcademyHome.tsx', import.meta.url), 'utf8');
      assert.ok(home.includes('srcSet="' + links[0].imagesrcset + '"'));
    }
  }
});

test('built hints follow only public static dependencies, including on bookmarked English pages', async () => {
  const { default: config } = await import('../vite.config.ts');
  const plugin = config.plugins.find(item => item.name === 'preload-public-home');
  const chunk = (fileName, imports = []) => ({ type: 'chunk', fileName, imports });
  const bundle = {
    'home-123.js': {
      ...chunk('home-123.js', ['entry.js', 'runtime.js', 'gallery.js', 'icons.js']),
      facadeModuleId: '/src/views/AcademyHome.tsx',
      viteMetadata: { importedCss: new Set(['home-456.css']) },
      dynamicImports: ['site-content.js'],
    },
    'gallery.js': chunk('gallery.js', ['icons.js']),
    'icons.js': chunk('icons.js', ['gallery.js']),
    'entry.js': { ...chunk('entry.js'), isEntry: true },
    'runtime.js': chunk('runtime.js'),
    'site-content.js': chunk('site-content.js', ['supabase.js']),
    'supabase.js': chunk('supabase.js'),
  };
  const output = plugin.transformIndexHtml(preload + '\n// href="/runtime.js"', { bundle });
  for (const search of ['', '?lang=en', '?view=login', '?type=recovery', '?view=join', '?tab=dashboard']) {
    const links = [];
    vm.runInNewContext(output, {
      URLSearchParams, location: { pathname: '/', search, hash: '' },
      document: {
        createElement: () => ({ setAttribute(name, value) { this[name] = value; } }),
        head: { appendChild: link => links.push(link) },
      },
    });
    if (search && search !== '?lang=en') {
      assert.equal(links.length, 0, search);
      continue;
    }
    assert.equal(links[0].as, 'image');
    assert.deepEqual(links.slice(1).map(link => [link.rel, link.href]), [
      ['modulepreload', '/home-123.js'], ['preload', '/home-456.css'],
      ['modulepreload', '/gallery.js'], ['modulepreload', '/icons.js'],
    ]);
    assert.equal(links[2].as, 'style');
    assert.ok(links.slice(1).every(link => link.crossOrigin === 'anonymous'));
  }
});

function page(readyState) {
  const listeners = new Map();
  const timers = new Map();
  let nextId = 0;
  return {
    document: { readyState },
    window: {
      addEventListener(name, fn) { listeners.set(name, fn); },
      removeEventListener(name, fn) { if (listeners.get(name) === fn) listeners.delete(name); },
      setTimeout(fn) { const id = ++nextId; timers.set(id, fn); return id; },
      clearTimeout(id) { timers.delete(id); },
    },
    load() { const fn = listeners.get('load'); listeners.delete('load'); fn?.(); },
    flush() { for (const [id, fn] of timers) { timers.delete(id); fn(); } },
  };
}

test('public content waits for the page load and runs once; cleanup cancels both pending phases', () => {
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const oldDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  try {
    for (const readyState of ['loading', 'complete']) {
      let calls = 0;
      const fixture = page(readyState);
      Object.defineProperty(globalThis, 'window', { configurable: true, value: fixture.window });
      Object.defineProperty(globalThis, 'document', { configurable: true, value: fixture.document });
      const cancel = afterPageLoad(() => calls++);
      fixture.flush();
      assert.equal(calls, readyState === 'complete' ? 1 : 0);
      fixture.load(); fixture.flush(); fixture.load(); fixture.flush();
      assert.equal(calls, 1);
      cancel();

      const cancelBeforeLoad = afterPageLoad(() => calls++);
      cancelBeforeLoad(); fixture.load(); fixture.flush();
      assert.equal(calls, 1);
      const cancelAfterLoad = afterPageLoad(() => calls++);
      fixture.load(); cancelAfterLoad(); fixture.flush();
      assert.equal(calls, 1);
    }
  } finally {
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow); else delete globalThis.window;
    if (oldDocument) Object.defineProperty(globalThis, 'document', oldDocument); else delete globalThis.document;
  }
});


test('high-density phones have a lighter middle-sized banner without dropping the fallback', () => {
  assert.ok(preload.includes('/images/1000391344-768.webp 768w, /images/1000391344-1280.webp 1280w, /images/1000391344.jpg 1918w'));
  const photo = readFileSync(new URL('../public/images/1000391344-1280.webp', import.meta.url));
  const full = readFileSync(new URL('../public/images/1000391344.jpg', import.meta.url));
  assert.equal(photo.toString('ascii', 8, 12), 'WEBP');
  assert.ok(photo.length < full.length * 0.6);
});
