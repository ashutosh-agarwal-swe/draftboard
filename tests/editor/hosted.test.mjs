// The public copy in a real browser, with the security policy visitors get.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { build } from '../../scripts/build-site.mjs';
import { tempDir } from '../server/helpers.mjs';
import { BROWSER } from './harness.mjs';

const playwright = createRequire(import.meta.url)('playwright');
const out = path.join(tempDir(), 'site');
let server;
let browser;
let base;
before(async () => {
  build(out);
  const types = {
    '.html': 'text/html',
    '.css': 'text/css',
    '.woff2': 'font/woff2',
    '.webp': 'image/webp',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
    '.webmanifest': 'application/manifest+json',
  };
  const root = path.resolve(out);
  server = http.createServer((q, r) => {
    const reqPath = new URL(q.url, 'http://localhost').pathname;
    const candidate = path.resolve(root, '.' + (reqPath.endsWith('/') ? `${reqPath}index.html` : reqPath));
    let f = candidate.startsWith(root + path.sep) && fs.existsSync(candidate) ? candidate : null;
    if (!f) {
      r.statusCode = 404;
      f = path.join(root, '404.html');
    }
    r.setHeader('content-type', types[path.extname(f)] || 'text/plain');
    r.end(fs.readFileSync(f));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await playwright[BROWSER].launch();
});
after(async () => {
  await browser.close();
  server.close();
  fs.rmSync(path.dirname(out), { recursive: true, force: true });
});
const visit = async (at, options) => {
  const page = await browser.newPage(options);
  const problems = [];
  const asked = new Set();
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => /Content.Security.Policy/i.test(m.text()) && problems.push(m.text()));
  page.on(
    'request',
    (r) => /^http/.test(r.url()) && asked.add(new URL(r.url()).host === new URL(base).host ? new URL(r.url()).pathname : r.url()),
  );
  await page.goto(base + at);
  return { page, problems, asked };
};

test('the editor starts, works, and contacts nobody', async () => {
  const { page, problems, asked } = await visit('/editor/');
  await page.waitForSelector('#boot', { state: 'detached' });
  await page.click('[data-tab=shapes]');
  await page.click('[data-sh="0"]');
  await page.click('.mwrap:has([data-m=about]) [data-menu]');
  await page.click('[data-m=about]');
  assert.deepEqual(await page.$$eval('#modal a[href^="/"]', (L) => L.map((a) => a.getAttribute('href'))), [
    '/',
    '/privacy/',
    '/terms/',
    '/accessibility/',
  ]);
  assert.ok(
    [...asked].every(
      (p) =>
        p.startsWith('/fonts/') ||
        ['/editor/', '/favicon.ico', '/icon-180.png', '/icon-192.png', '/icon-512.png', '/manifest.webmanifest'].includes(p),
    ),
    [...asked].join(),
  );
  assert.deepEqual(problems, []);
  await page.close();
});
test('the paper on the mat moves by mouse and by keyboard, snaps, and cannot be lost', async () => {
  const { page, problems } = await visit('/', { viewport: { width: 1300, height: 900 } });
  const at = (c) => page.$eval(`.piece.${c}`, (e) => e.at);
  const b = await page.locator('.piece.poster').boundingBox();
  await page.mouse.move(b.x + 40, b.y + 40);
  await page.mouse.down();
  await page.mouse.move(b.x - 63, b.y + 92, { steps: 4 });
  await page.mouse.up();
  assert.deepEqual(await at('poster'), [-100, 60]);
  await page.focus('.piece.card');
  await page.keyboard.press('ArrowLeft');
  assert.deepEqual(await at('card'), [-20, 0]);
  assert.equal(await page.locator('.piece.on').count(), 1);
  // A held key repeats faster than the piece glides, so all of these arrive while it is still moving.
  await page.evaluate(async () => {
    for (let i = 0; i < 150; i++) {
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
      if (i % 10 === 0) await new Promise(requestAnimationFrame);
    }
    await new Promise((r) => setTimeout(r, 400));
  });
  const card = await page.locator('.piece.card').boundingBox();
  assert.ok(card.x + card.width >= 50, 'part of it is always in view');
  assert.deepEqual(problems, []);
  await page.close();
});
test('the About page is complete without its script', async () => {
  const { page } = await visit('/', { javaScriptEnabled: false });
  assert.equal(await page.isVisible('.hint'), false);
  assert.equal(await page.locator('.piece img').count(), 5);
  await page.close();
});
test('designs made when the editor was at / open at /editor/, one click from the front page', async () => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const saved = () => page.waitForFunction(() => document.querySelector('#savest').textContent === 'Saved');
  // the site as it was: the editor at /
  await page.route(`${base}/`, (r) =>
    r.fulfill({ contentType: 'text/html', body: fs.readFileSync(path.join(out, 'editor', 'index.html'), 'utf8') }),
  );
  await page.goto(`${base}/`);
  await page.waitForSelector('#boot', { state: 'detached' });
  await page.fill('#docname', 'Kept design');
  await page.keyboard.press('Enter');
  await saved();
  await page.unroute(`${base}/`);
  // the site as it is, reached from the front page's former address
  await page.goto(`${base}/about/`);
  await page.waitForURL(`${base}/`);
  await page.click('.cta');
  await page.waitForURL(`${base}/editor/`);
  await page.waitForFunction(() => document.querySelector('#docname')?.value === 'Kept design');
  await ctx.close();
});
test('no cookies are set', async () => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`${base}/editor/`);
  await page.waitForSelector('#boot', { state: 'detached' });
  assert.deepEqual(await ctx.cookies(), []);
  await ctx.close();
});
for (const at of [
  '/',
  '/privacy/',
  '/terms/',
  '/accessibility/',
  '/fr/',
  '/fr/accessibilite/',
  '/fr/confidentialite/',
  '/fr/conditions/',
  '/no-such-page',
])
  test(`${at} fits a phone, in light and dark, with readable text`, async () => {
    for (const colorScheme of ['light', 'dark']) {
      const { page, problems } = await visit(at, { viewport: { width: 320, height: 640 }, colorScheme });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 320), 'no sideways scrolling');
      const weak = await page.evaluate(() => {
        const lum = (c) => {
          const [r, g, b] = c
            .match(/[\d.]+/g)
            .map((v) => v / 255)
            .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        const ground = (e) => {
          for (; e; e = e.parentElement) {
            const c = getComputedStyle(e).backgroundColor;
            if (!/, 0\)$/.test(c)) return c;
          }
          return 'rgb(255,255,255)';
        };
        return [...document.querySelectorAll('h1,h2,h3,p,li,a,b,footer')].filter((e) => {
          const [a, b] = [lum(getComputedStyle(e).color), lum(ground(e))].sort((x, y) => y - x);
          return (a + 0.05) / (b + 0.05) < 4.5;
        }).length;
      });
      assert.equal(weak, 0);
      // headings go down one level at a time
      const levels = await page.$$eval('h1,h2,h3', (L) => L.map((h) => +h.tagName[1]));
      levels.forEach((n, i) => assert.ok(i === 0 ? n === 1 : n - levels[i - 1] <= 1));
      assert.deepEqual(problems, []);
      await page.close();
    }
  });
