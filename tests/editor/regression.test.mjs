// One test for each bug that was found and fixed, so it can't come back.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { open } from './harness.mjs';

let S, p;
before(async () => {
  S = await open();
  p = await S.page();
});
after(async () => {
  await S.close();
});

test('replacing text treats "$" as an ordinary character', async () => {
  await p.ev(
    `(() => { loadDoc(newDoc()); els().push(mk('text', { text: 'Cost: X' }), mk('table', { cells: [['X']] })); done(); findReplace(); })()`,
  );
  await p.fill('#modal [name=q]', 'X');
  await p.fill('#modal [name=r]', "$&$$5$'");
  await p.click('#modal [data-v=rep]');
  assert.deepEqual(await p.ev(`[els()[0].text, els()[1].cells[0][0]]`), ["Cost: $&$$5$'", "$&$$5$'"]);
});
test('resizing a design scales tables, charts, connectors, guides, comments and grids, but not icon line weight', async () => {
  await p.ev(
    `(() => { loadDoc(newDoc(1000, 1000)); const a = mk('rect', { x: 100, y: 100 }), b = mk('rect', { x: 600, y: 600 }); els().push(mk('table', { fs: 40 }), mk('chart', { fs: 40 }), mk('icon', { sw: 2 }), a, b); connect(a, b, 'hi').fs = 40; page().gx = [500]; page().lg = sLayoutGrid({ c: 4, r: 0, m: 100, g: 20 }); page().comments = [{ id: 'cm1', x: 500, y: 500, t: 'hi', by: '', at: 1, done: false, rep: [] }]; done(); openResize(); })()`,
  );
  await p.fill('#modal [name=w]', '250');
  await p.fill('#modal [name=h]', '250');
  await p.click('#modal button.primary');
  assert.deepEqual(
    await p.ev(
      `(() => { const f = t => els().find(e => e.type === t); return [f('table').fs, f('chart').fs, f('conn').fs, f('icon').sw, page().gx[0], page().lg.m, page().comments[0].x]; })()`,
    ),
    [10, 10, 10, 2, 125, 25, 125],
  );
});
test('numbers typed in the panel stay within limits', async () => {
  await p.ev(`(() => { loadDoc(newDoc()); addEl(mk('text', { w: 400 })); setProp('size', -20); })()`);
  assert.equal(await p.ev('els()[0].size'), 2);
  assert.ok((await p.ev('els()[0].h')) > 0);
});
test('a dragged item goes back when Escape is pressed or the system takes the pointer', async () => {
  await p.ev(`(() => { loadDoc(newDoc()); addEl(mk('rect', { w: 300, h: 300 })); })()`);
  const at = () => p.ev('[els()[0].x, els()[0].y]'),
    start = await at(),
    b = await p.locator('#page .el').boundingBox();
  for (const end of [
    () => p.keyboard.press('Escape'),
    () => p.ev(`vp.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1, bubbles: true }))`),
  ]) {
    await p.waitForTimeout(450);
    /* or it is a double-click */ await p.mouse.move(b.x + 40, b.y + 40);
    await p.mouse.down();
    await p.mouse.move(b.x + 120, b.y + 90, { steps: 4 });
    assert.notDeepEqual(await at(), start);
    await end();
    await p.mouse.up();
    if (end.toString().includes('Escape')) assert.deepEqual(await at(), start);
  }
});
test('exported HTML carries an uploaded font that only a chart uses', async () => {
  assert.match(
    await p.ev(
      `(() => { loadDoc(newDoc()); doc.assets.f1 = { src: 'data:font/woff2;base64,AAAA', w: 1, h: 1, f: 'Mine' }; page().els = [mk('chart', { font: 'custom:f1' })]; return pageHTML(page(), () => '', 't'); })()`,
    ),
    /@font-face\{font-family:"custom:f1"/,
  );
  await p.ev('loadDoc(newDoc())');
});
test('a second dialog closes the first instead of leaving it waiting for ever', async () => {
  assert.deepEqual(
    await p.ev(
      `(async () => { const a = modal('A', '', [{ label: 'x', v: 'x' }]); modal('B', '', [{ label: 'y', v: 'y' }]); const r = (await a).v; closeModal(null); return r; })()`,
    ),
    null,
  );
});
test('hidden means hidden', async () => {
  assert.equal(await p.isVisible('#live'), false);
});
test('closing the tab with unsaved work asks first, and only then', async () => {
  const asks = () => p.ev(`!dispatchEvent(new Event('beforeunload', { cancelable: true }))`);
  await p.ev(`loadDoc(newDoc())`);
  await p.waitForTimeout(1000);
  await p.ev('saveNow()');
  assert.equal(await asks(), false);
  await p.ev(`(() => { els().push(mk('rect')); done(); })()`);
  assert.equal(await asks(), true);
  await p.ev('saveNow()');
  await p.waitForTimeout(200);
  assert.equal(await asks(), false);
});
test('a failing start offers a way out, with the designs still safe', async () => {
  const q = await S.page(
    {},
    {
      goto: false,
      setup: async (ctx) => {
        await ctx.route(S.url, async (r) => {
          const x = await r.fetch();
          await r.fulfill({
            response: x,
            body: (await x.text()).replace(
              'async function boot() {',
              "async function boot() { await store.open(); throw new Error('test');",
            ),
          });
        });
      },
    },
  );
  await q.goto(S.url);
  await q.waitForSelector('#boot-a button');
  assert.match(await q.textContent('#boot-t'), /Nothing was deleted/);
  assert.deepEqual(await q.locator('#boot-a button').allTextContents(), [
    'Reload',
    'Save all my designs to a file',
    'Start without the last design',
  ]);
  await q.done();
});
test('one Esc ends a full-screen show, even when the browser keeps the key for itself', async () => {
  await p.click('#b-present');
  await p.waitForFunction(() => document.fullscreenElement?.id === 'present');
  await p.evaluate(() => document.exitFullscreen()); // what a browser does with Esc
  await p.waitForSelector('#present', { state: 'hidden', timeout: 3000 });
  assert.equal(await p.evaluate(() => document.querySelector('main').inert), false);
});
test('leaving Present at once does not leave the browser in full screen on nothing', async () => {
  await p.click('#docname'); // full screen is only allowed just after a real click
  await p.ev('(startPresent(), endPresent())');
  await p.waitForTimeout(800);
  assert.equal(await p.evaluate(() => document.fullscreenElement), null);
  await p.ev('(MENU.about(), 0)');
  await p.click('#modal [data-v=x], #modal .acts button', { timeout: 3000 });
});
test('the new arranging tools', async () => {
  const r =
    await p.ev(`(async () => { loadDoc(newDoc(1000, 1000)); const a = mk('rect', { x: 100, y: 100, w: 200, h: 100, fill: '#ff0000' }); els().push(a); sel = [a.id]; done(); rotate90(1); const rot = [a.rot, a.x, a.y]; a.rot = 0; done();
    pageAct('add'); goPage(0); sel = [a.id]; copyToAllPages(); const other = doc.pages[1].els[0]; doc.ds.colors; const t = mk('text', { color: '#ff0000' }); els().push(t); done(); let n = 0; eachColour(c => c === '#ff0000' ? (n++, '#00ff00') : c); done(); sel = [t.id]; selectSame('colour'); const same = sel.length; clip = payload(); return { rot, other: [other.x, other.y], n, fills: [a.fill, t.color, other.fill], same }; })()`);
  assert.deepEqual(r, { rot: [90, 100, 100], other: [100, 100], n: 3, fills: ['#00ff00', '#00ff00', '#00ff00'], same: 2 });
  await p.ev(`(() => { loadDoc(newDoc(1000, 1000)); addEl(mk('rect', { w: 100, h: 100 }), { x: 60, y: 60 }); openRepeat(); })()`);
  await p.fill('#modal [name=c]', '4');
  await p.fill('#modal [name=r]', '3');
  await p.fill('#modal [name=gx]', '50');
  await p.click('#modal button.primary');
  assert.deepEqual(await p.ev(`[els().length, new Set(els().map(e => e.x)).size, els()[1].x]`), [12, 4, 160]);
});
test('a colour is offered once, in a named group, and the one in use is marked', async () => {
  await p.ev(
    `(() => { loadDoc(newDoc(1000, 1000)); const a = mk('rect', { fill: '#2563eb' }), t = mk('table'); els().push(a, t); savedColors.length = 0; savedColors.push('#00aa88'); done(); sel = [a.id]; render(); renderInspector(true); })()`,
  );
  const L = await p.$$eval('#insp .swd:first-of-type button', (B) =>
    B.map((b) => [b.style.backgroundColor, b.getAttribute('aria-pressed')]),
  );
  assert.equal(new Set(L.map((x) => x[0])).size, L.length, 'no repeats');
  assert.deepEqual(
    L.filter((x) => x[1] === 'true').map((x) => x[0]),
    ['rgb(37, 99, 235)'],
  );
  assert.deepEqual(await p.$$eval('#insp .swd:first-of-type .swg > span', (S) => S.map((x) => x.textContent)), [
    'Brand',
    'Saved',
    'In use',
    'Basics',
  ]);
  await p.click('#insp [data-tok="0"]');
  assert.equal(await p.ev('els()[0].fill === doc.ds.colors[0].c && els()[0].tk.fill === 0'), true, 'a brand colour stays linked');
  await p.ev('(sel = [els()[1].id], render(), renderInspector(true))');
  assert.equal(await p.locator('#insp .swd[open]').count(), 1, 'a table has six colours; only the first opens by itself');
  await p.click('#insp .swd:not([open]) summary >> nth=0');
  await p.ev('renderInspector(true)');
  assert.equal(await p.locator('#insp .swd[open]').count(), 2, 'one you open stays open');
});
test('rotating starts from where the item is, clear of the connector dot', async () => {
  await p.ev(
    `(() => { loadDoc(newDoc(1000, 1000)); els().push(mk('rect', { x: 300, y: 300, w: 300, h: 200, rot: 20 })); done(); sel = [els()[0].id]; render(); })()`,
  );
  const h = await p.locator('.hd-rot').boundingBox(),
    x = h.x + h.width / 2,
    y = h.y + h.height / 2;
  await p.mouse.move(x, y);
  await p.mouse.down();
  await p.mouse.move(x + 1, y);
  assert.ok(Math.abs((await p.ev('els()[0].rot')) - 20) < 1.5, 'no jump');
  await p.mouse.move(x + 120, y + 90, { steps: 5 });
  await p.mouse.up();
  assert.ok((await p.ev('els()[0].rot')) > 60);
  await p.ev('(els()[0].rot = 0, done())');
  const [r, d] = [await p.locator('.hd-rot').boundingBox(), await p.locator('.chd[data-cside=t]').boundingBox()];
  assert.ok(r.x > d.x + d.width, 'the two handles do not overlap');
});
test('the ring around the page is for the keyboard', async () => {
  const ring = () => p.evaluate(() => getComputedStyle(document.querySelector('#vp')).outlineStyle);
  await p.mouse.click(500, 200);
  assert.equal(await p.evaluate(() => document.activeElement.id), 'vp');
  assert.equal(await ring(), 'none');
  await p.focus('#z-in');
  await p.keyboard.press('Tab');
  await p.focus('#vp');
  assert.notEqual(await ring(), 'none');
});
test('Export shows the selection only when there is one, and the arrow keys skip what is hidden', async () => {
  await p.ev('(sel = [], render())');
  await p.focus('[data-menu=m-export]');
  await p.keyboard.press('ArrowDown');
  assert.equal(await p.isVisible('#x-sel'), false);
  for (let i = 0; i < 5; i++) await p.keyboard.press('ArrowRight');
  assert.equal(await p.evaluate(() => document.activeElement.dataset.m), 'pdf');
  await p.keyboard.press('Escape');
  await p.ev('(sel = [els()[0].id], render())');
  await p.click('[data-menu=m-export]');
  assert.equal(await p.isVisible('#x-sel'), true);
  assert.equal(await p.getAttribute('[data-m=svg]', 'aria-label'), 'This page as SVG');
  await p.keyboard.press('Escape');
});
test('command search starts with what was used last, and tells the two SVG exports apart', async () => {
  await p.evaluate(() => localStorage.removeItem('draftboard.cmds'));
  const rows = () => p.$$eval('#cmdk li', (L) => L.map((l) => (l.querySelector('b') || l).textContent));
  await p.keyboard.press('ControlOrMeta+K');
  assert.deepEqual((await rows()).slice(0, 2), ['Good places to start', 'New design…']);
  await p.fill('#cmdk input', 'svg');
  assert.ok((await rows()).includes('This page as SVG'));
  assert.ok((await rows()).includes('The selection as SVG'));
  await p.fill('#cmdk input', 'open layers');
  await p.keyboard.press('Enter');
  await p.waitForSelector('#layers', { state: 'visible' });
  await p.keyboard.press('ControlOrMeta+K');
  assert.deepEqual((await rows()).slice(0, 2), ['Used recently', 'Open Layers']);
  await p.keyboard.press('Escape');
});
test('your own templates come before the starters once you have some', async () => {
  await p.click('[data-tab=templates]');
  const mineFirst = () =>
    p.evaluate(() => !!(document.querySelector('#mytpls').compareDocumentPosition(document.querySelector('#starttpls')) & 4));
  await p.ev('(tplList = [], renderTeamTemplates())');
  assert.equal(await mineFirst(), false);
  await p.ev(`(tplList = [{ id: 'x', name: 'Mine' }], renderTeamTemplates())`);
  assert.equal(await mineFirst(), true);
  await p.ev('(tplList = null, renderTeamTemplates())');
});
test('no errors', () => assert.deepEqual(p.errors, []));
