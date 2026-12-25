// The main things people do, end to end: open, add, save, export, reload.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { BROWSER, open, saved } from './harness.mjs';

let S, p;
before(async () => {
  S = await open();
  p = await S.page();
});
after(async () => {
  await S.close();
});
const toastText = () => p.textContent('#toast');

test('it opens with a design, a title and nothing left over from loading', async () => {
  assert.match(await p.title(), /Draftboard/);
  assert.equal(await p.locator('#boot').count(), 0);
  assert.ok((await p.locator('#page .el').count()) > 2);
  assert.equal(await p.textContent('#savest'), 'Saved');
});
test('without a team server, nothing about one is shown', async () => {
  assert.equal(await p.isVisible('#live'), false);
  await p.click('[data-menu=m-file]');
  for (const m of ['shared', 'share', 'access', 'unshare', 'signout', 'mydata']) assert.equal(await p.isVisible(`[data-m=${m}]`), false, m);
  await p.keyboard.press('Escape');
  assert.equal(await p.isVisible('#m-file'), false);
});
test('every panel opens and has something in it', async () => {
  for (const t of await p.$$eval('[data-tab]', (L) => L.map((x) => x.dataset.tab))) {
    await p.click(`[data-tab=${t}]`);
    assert.ok((await p.innerText(`#pane-${t}`)).length > 20, t);
  }
});
test('every menu item opens without an error', async () => {
  const skip = [
    'erase',
    'cmdk',
    'open',
    'importdoc',
    'png1',
    'png2',
    'pngt',
    'jpg',
    'pdf',
    'zip',
    'svg',
    'pptx',
    'html',
    'md',
    'handoff',
    'save',
    'backup',
    'selpng',
    'selsvg',
  ];
  for (const m of (await p.$$eval('.mlist [data-m]', (L) => L.map((x) => x.dataset.m))).filter((x) => !skip.includes(x))) {
    await p.ev(`(MENU['${m}'](), 0)`);
    await p.waitForTimeout(60);
    await p.keyboard.press('Escape');
    assert.deepEqual(p.errors, [], m);
  }
  await p.ev(`(() => { setTool('select'); if (handOn) MENU.hand(); setCvd(''); setTheme('system'); if (view.rulers) MENU.rulers(); })()`);
});
test('add things, undo them, bring them back', async () => {
  await p.ev(`loadDoc(newDoc())`);
  await p.click('[data-tab=shapes]');
  await p.click('[data-sh="2"]');
  await p.click('[data-ln="3"]');
  await p.click('#b-table');
  await p.click('[data-tab=text]');
  await p.click('[data-tp="0"]');
  await p.click('[data-tab=diagrams]');
  await p.click('[data-fc=decision]');
  const n = await p.ev('els().length');
  assert.equal(n, 6);
  for (let i = 0; i < 5; i++) await p.click('#b-undo');
  assert.equal(await p.ev('els().length'), 0);
  for (let i = 0; i < 5; i++) await p.click('#b-redo');
  assert.equal(await p.ev('els().length'), n);
});
test('typing on the page', async () => {
  await p.ev(`loadDoc(newDoc())`);
  await p.click('[data-tab=text]');
  await p.click('[data-tp="0"]');
  await p.focus('#vp');
  await p.keyboard.press('Enter');
  await p.keyboard.press('ControlOrMeta+A');
  await p.keyboard.type('Hello & <welcome>');
  await p.keyboard.press('Escape');
  assert.equal(await p.ev('els()[0].text'), 'Hello & <welcome>');
});
test('designs survive a reload', async () => {
  await p.fill('#docname', 'Kept');
  await p.locator('#docname').blur();
  await p.waitForFunction(() => document.querySelector('#savest').textContent === 'Saved');
  await p.waitForTimeout(900);
  await p.reload();
  await p.ready();
  assert.equal(await p.inputValue('#docname'), 'Kept');
  assert.equal(await p.ev('els()[0].text'), 'Hello & <welcome>');
});

const starts = (d, s) => d.subarray(0, s.length).toString('latin1') === s;
for (const [m, ext, ok] of [
  ['png1', 'png', (d) => starts(d, '\x89PNG')],
  ['jpg', 'jpg', (d) => starts(d, '\xff\xd8\xff')],
  ['pdf', 'pdf', (d) => starts(d, '%PDF-1.4') && d.includes('%%EOF')],
  ['zip', 'zip', (d) => starts(d, 'PK')],
  ['svg', 'svg', (d) => /<svg[^>]*viewBox/.test(d.toString())],
  ['pptx', 'pptx', (d) => starts(d, 'PK') && d.includes('ppt/slides/slide1.xml')],
  ['html', 'html', (d) => d.toString().includes('Hello &amp; &lt;welcome&gt;')],
  ['md', 'md', (d) => d.toString().includes('Hello')],
  ['handoff', 'zip', (d) => d.includes('tokens.css')],
  ['save', 'json', (d) => JSON.parse(d).app === 'draftboard'],
  ['backup', 'zip', (d) => d.includes('Kept.json')],
]) {
  test(`export: ${m}`, async () => {
    await p.waitForTimeout(150);
    /* Chromium drops the 11th download in a second */ const f = await saved(p, async () => {
      await p.click(`.mwrap:has([data-m=${m}]) [data-menu]`);
      await p.click(`[data-m=${m}]`);
    });
    assert.ok(f.name.endsWith('.' + ext), f.name);
    assert.ok(ok(f.data));
  });
}
test('export: GIF, print sheet, STL', async () => {
  await p.ev(`(exportGIF(), 0)`);
  let f = await saved(p, () => p.click('#modal button.primary'));
  assert.ok(starts(f.data, 'GIF89a'));
  await p.ev(`(exportSheet({ paper: 'a4', mode: 'fill', gapMm: 0, bleedMm: 0, marks: true }), 0)`).catch(() => {});
  assert.match(await toastText(), /./);
  f = await saved(p, () => p.ev(`(makeExport({ sel: false, fmt: 'stl', wmm: 40, height: 2, base: 0, margin: 0 }), 0)`));
  assert.equal(f.data.length, 84 + f.data.readUInt32LE(80) * 50);
});
test('present: next, back, leave', async () => {
  await p.ev(`(pageAct('add'), goPage(0))`);
  await p.click('#b-present');
  assert.match(await p.textContent('#present .pc'), /1 \/ 2/);
  await p.keyboard.press('ArrowRight');
  await p.waitForFunction(() => /2 \/ 2/.test(document.querySelector('#present .pc').textContent));
  await p.keyboard.press('Escape');
  await p.waitForSelector('#present', { state: 'hidden' }); // some browsers leave full screen first
});
test('the browser backup can be restored', async () => {
  const f = await saved(p, () => p.ev(`(backupAll(), 0)`)),
    n = await p.ev(`store.heads('designs').then(L => L.length)`);
  await p.setInputFiles('#f-json', { name: 'b.zip', mimeType: 'application/zip', buffer: f.data });
  await p.waitForSelector('#modal .dgrid');
  assert.equal(await p.ev(`store.heads('designs').then(L => L.length)`), n * 2);
  await p.keyboard.press('Escape');
});
test('deleting everything in this browser really does', async () => {
  await p.ev(`(eraseLocal(), 0)`);
  await Promise.all([p.waitForNavigation(), p.click('#modal [data-v=ok]')]);
  await p.ready();
  assert.equal(await p.inputValue('#docname'), 'Sample design');
  assert.equal(await p.ev(`store.heads('designs').then(L => L.length)`), 0);
});
test(`no errors (${BROWSER})`, () => assert.deepEqual(p.errors, []));
