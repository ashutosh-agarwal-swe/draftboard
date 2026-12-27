// The editor and the team server together, with the server's real security policy: two people on one design.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createRequire } from 'node:module';
import { TOKENS, startServer } from '../server/helpers.mjs';
import { BROWSER, saved } from './harness.mjs';

const pw = createRequire(import.meta.url)('playwright');
let s, browser, ana, ben, link;
const problems = [];
const person = async (who) => {
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 800 }, acceptDownloads: true });
  await ctx.route(
    (u) => u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com',
    (r) => r.abort(),
  );
  const p = await ctx.newPage();
  p.on('pageerror', (e) => problems.push(`${who}: ${e.message}`));
  p.on('console', (m) => {
    if (/Content.Security.Policy/i.test(m.text()) && !/fonts\.g/.test(m.text())) problems.push(`${who}: ${m.text()}`);
  });
  await p.goto(link || s.base);
  await p.fill('#modal [name=tok]', TOKENS[who]);
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => document.querySelector('#modal').hidden);
  return p;
};
const texts = (p) => p.locator('#page .el.text').allTextContents();
before(async () => {
  s = await startServer();
  browser = await pw[BROWSER].launch();
});
after(async () => {
  await browser.close();
  await s.stop();
});

test('share a design, open the link, and edit together', async () => {
  ana = await person('ana');
  await ana.click('[data-menu=m-file]');
  await ana.click('[data-m=share]');
  await ana.click('#modal button.primary');
  await ana.waitForSelector('#modal input[readonly]');
  link = await ana.inputValue('#modal input[readonly]');
  await ana.click('#modal [data-v=x]');
  ben = await person('ben');
  await ben.waitForSelector('#live:not([hidden])');
  assert.deepEqual(await texts(ben), await texts(ana));
  await ana.waitForFunction(() => /2 here/.test(document.querySelector('#live-t').textContent));
  const n = await ana.locator('#page .el').count();
  await ben.click('[data-tab=shapes]');
  await ben.click('[data-sh="2"]');
  await ana.waitForFunction((k) => document.querySelectorAll('#page .el').length === k, n + 1);
  await ana.click('#b-undo', { trial: true }).catch(() => {});
  assert.equal(await ana.isDisabled('#b-undo'), true, "undo never touches a teammate's work");
  assert.equal(await ben.textContent('#savest'), 'Saved');
});
test('changes made while the connection is down arrive afterwards', async () => {
  const n = await ana.locator('#page .el').count();
  await ben.route('**/api/**/write', (r) => r.abort());
  await ben.click('[data-sh="0"]');
  await ben.waitForFunction(() => /Offline, \d+ waiting/.test(document.querySelector('#savest').textContent));
  await ben.unroute('**/api/**/write');
  await ana.waitForFunction((k) => document.querySelectorAll('#page .el').length === k, n + 1, { timeout: 15000 });
  await ben.waitForFunction(() => document.querySelector('#savest').textContent === 'Saved');
});
test('a sign-in that stops working asks again and keeps the changes', async () => {
  const n = await ana.locator('#page .el').count();
  let bad = true;
  await ben.route('**/api/**/write', (r) =>
    bad ? r.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"Sign in needed"}' }) : r.continue(),
  );
  await ben.click('[data-sh="1"]');
  await ben.waitForSelector('#modal [name=tok]');
  assert.match(await ben.textContent('#modal'), /Your changes are waiting/);
  bad = false;
  await ben.fill('#modal [name=tok]', TOKENS.ben);
  await ben.keyboard.press('Enter');
  await ana.waitForFunction((k) => document.querySelectorAll('#page .el').length === k, n + 1, { timeout: 15000 });
  await ben.unroute('**/api/**/write');
});
test('losing access closes the design at once, without a copy', async () => {
  const id = new URL(link).searchParams.get('d');
  await s.call('ana', `/api/designs/${id}/access`, { method: 'PUT', json: { general: 'none', members: [] } });
  await ben.waitForSelector('#live', { state: 'hidden' });
  assert.equal(await ben.locator('#page .el').count(), 0);
  assert.match(await ben.textContent('#toast'), /no longer have access/);
});
test('download my data, then delete it', async () => {
  await ana.click('[data-menu=m-file]');
  await ana.click('[data-m=mydata]');
  const f = await saved(ana, () => ana.click('#modal [data-v=dl]'));
  assert.equal(JSON.parse(f.data).designs.length, 1);
  await ana.click('[data-menu=m-file]');
  await ana.click('[data-m=mydata]');
  await ana.fill('#modal [name=c]', 'ana');
  await ana.click('#modal [data-v=del]');
  await ana.waitForFunction(() => /Deleted 1 design/.test(document.querySelector('#toast').textContent));
  assert.equal((await (await s.call('cat', '/api/designs')).json()).designs.length, 0);
});
test('an admin sees usage; others are not offered it', async () => {
  link = null;
  const cat = await person('cat');
  await cat.click('[data-menu=m-view]');
  await cat.click('[data-m=usage]');
  await cat.waitForSelector('#modal table');
  assert.match(await cat.textContent('#modal'), /Exports: JSON1/);
  await ana.click('[data-menu=m-view]');
  assert.equal(await ana.isVisible('[data-m=usage]'), false);
});
test('no errors, and nothing broke the security policy', () => assert.deepEqual(problems, []));
