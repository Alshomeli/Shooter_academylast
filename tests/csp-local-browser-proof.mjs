import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { chromium } from 'playwright';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const headers = read('../public/_headers');
const csp = headers.split('\n').find(l => l.trimStart().startsWith('Content-Security-Policy:')).split(': ')[1];
const html = read('../index.html');
const boot = html.split('<script id="public-home-image-preload">')[1].split('</script>')[0];
const source = read('../src/main.tsx');
const helper = source.slice(source.indexOf('const cairoStylesheet'), source.indexOf('\nconst PublicJoin')).replace('<HTMLLinkElement>', '');
assert.ok(helper.includes('activateCairo'));
const server = createServer(async (req, res) => {
  const path = req.url ?? '/';
  if (path.startsWith('/style.css')) {
    if (path.includes('late')) await new Promise(r => setTimeout(r, 200));
    res.writeHead(200, {'Content-Type':'text/css'});
    return res.end('body { color: rgb(1, 2, 3) }');
  }
  if (path === '/helper.js') {
    res.writeHead(200, {'Content-Type':'text/javascript'});
    return res.end(helper);
  }
  if (path.startsWith('/images/')) {
    res.writeHead(200, {'Content-Type':'image/svg+xml'});
    return res.end('<svg xmlns="http://www.w3.org/2000/svg"/>');
  }
  const slow = path.includes('late');
  res.writeHead(200, {'Content-Type':'text/html','Content-Security-Policy':csp});
  res.end(`<!doctype html><meta charset="utf-8"><html lang="ar"><head><script>${boot}</script><link id="cairo-async-stylesheet" rel="stylesheet" media="print" href="/style.css${slow?'?late':''}"><script type="module" src="/helper.js"></script></head><body>اختبار</body></html>`);
});
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
const local = 'http://127.0.0.1:' + server.address().port;
let browser;
try {
  browser=await chromium.launch();
  const ctx=await browser.newContext();
  await ctx.route('**/*', r=>r.request().url().startsWith(local+'/')?r.continue():r.abort());
  for (const route of ['/', '/?late']) {
    const page=await ctx.newPage();
    const errors=[];
    page.on('pageerror', e=>errors.push(e.message));
    const r=await page.goto(local+route);
    assert.equal((await r.allHeaders())['content-security-policy'],csp);
    await page.waitForFunction(()=>document.querySelector('#cairo-async-stylesheet')?.media==='all' && getComputedStyle(document.body).color==='rgb(1, 2, 3)');
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('Stylesheet activation succeeded with the enforcing CSP:',route);
  }
} finally {
  if(browser) await browser.close();
  await new Promise(resolve=>server.close(resolve));
}
