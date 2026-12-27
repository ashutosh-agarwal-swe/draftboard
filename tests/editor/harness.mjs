// Serves index.html exactly as it is, with one line added so tests can look inside the editor, and opens it in a real browser.
// BROWSER=chromium|firefox|webkit picks the browser.
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const playwright = require('playwright');
export const { devices } = playwright;
export const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const BROWSER = process.env.BROWSER || 'chromium';
export function testPage() {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'),
    start = /\n\s*boot\(\)\.catch\(bootFailed\);/;
  if (!start.test(html)) throw new Error("the editor's start line moved: update tests/editor/harness.mjs");
  return html.replace(start, (m) => `${m} window.__t = (s) => eval(s);`);
}
export async function open() {
  const html = testPage(),
    server = http.createServer((q, r) => {
      if (q.url.split('?')[0] === '/') {
        r.setHeader('content-type', 'text/html; charset=utf-8');
        r.end(html);
      } else {
        r.statusCode = 404;
        r.end();
      }
    });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/`,
    browser = await playwright[BROWSER].launch();
  return {
    url,
    browser,
    bytes: Buffer.byteLength(html),
    async page(options = {}, { fonts = 'blocked', goto = true, setup } = {}) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, ...options });
      if (fonts === 'blocked')
        await ctx.route(
          (u) => u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com',
          (r) => r.abort(),
        );
      const p = await ctx.newPage(),
        errors = [];
      p.on('pageerror', (e) => errors.push(e.message));
      if (setup) await setup(ctx, p);
      const ready = () => p.waitForFunction(() => !document.querySelector('#boot') && !!window.__t);
      if (goto) {
        await p.goto(url);
        await ready();
      }
      return Object.assign(p, { ctx, errors, ready, ev: (code) => p.evaluate((c) => window.__t(c), code), done: () => ctx.close() });
    },
    async close() {
      await browser.close();
      server.close();
    },
  };
}
// Reads the file a click or a call saves.
export async function saved(p, action) {
  const [d] = await Promise.all([p.waitForEvent('download', { timeout: 60000 }), action()]);
  return { name: d.suggestedFilename(), data: fs.readFileSync(await d.path()) };
}
