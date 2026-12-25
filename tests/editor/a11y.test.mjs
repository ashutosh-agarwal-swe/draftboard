// WCAG 2.2 AA checks that can be automated: names, contrast, keyboard, focus, target size, reduced motion.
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
const focused = () =>
  p.evaluate(() => {
    const e = document.activeElement;
    return e.dataset.m || e.dataset.menu || e.dataset.tab || e.id || e.name || e.tagName;
  });
// Runs in the page: every visible control needs a name, and every visible word needs enough contrast with what is behind it.
const audit = () => {
  const vis = (n) => {
    const r = n.getBoundingClientRect(),
      c = getComputedStyle(n);
    return r.width > 0 && r.height > 0 && c.visibility !== 'hidden' && !n.closest('[aria-hidden=true],[inert]');
  };
  const name = (n) =>
    (
      n.getAttribute('aria-label') ||
      (n.getAttribute('aria-labelledby') || '')
        .split(' ')
        .map((i) => document.getElementById(i)?.textContent || '')
        .join('') ||
      [...(n.labels || [])].map((l) => l.textContent).join('') ||
      (/INPUT|SELECT|TEXTAREA/.test(n.tagName) ? '' : n.textContent) ||
      n.querySelector?.('img[alt]')?.alt ||
      n.title ||
      n.placeholder ||
      ''
    ).trim();
  const cv = document.createElement('canvas').getContext('2d', { willReadFrequently: true }),
    rgb = (c) => {
      cv.clearRect(0, 0, 1, 1);
      cv.fillStyle = c;
      cv.fillRect(0, 0, 1, 1);
      const d = cv.getImageData(0, 0, 1, 1).data;
      return [d[0], d[1], d[2], d[3] / 255];
    };
  const lum = (c) =>
    c
      .slice(0, 3)
      .map((v) => {
        v /= 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      })
      .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const over = (a, b) => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3])).concat(1);
  const bg = (n) => {
    const L = [];
    for (let x = n; x; x = x.parentElement) {
      const s = getComputedStyle(x);
      if (s.backgroundImage !== 'none') return null;
      const c = rgb(s.backgroundColor);
      if (c[3] > 0) L.push(c);
      if (c[3] === 1) break;
    }
    let r = [255, 255, 255, 1];
    for (const c of L.reverse()) r = over(c, r);
    return r;
  };
  const ids = [...document.querySelectorAll('[id]')].map((n) => n.id),
    out = { unnamed: [], contrast: [], dupes: ids.filter((x, i) => ids.indexOf(x) !== i), small: [] };
  for (const n of document.querySelectorAll('button,input:not([type=hidden]),select,textarea,a[href],[role=button],[role=dialog]'))
    if (vis(n) && !name(n)) out.unnamed.push(n.outerHTML.slice(0, 120));
  for (const n of document.querySelectorAll('button,[role=button]')) {
    const r = n.getBoundingClientRect();
    if (vis(n) && !n.closest('#page,#over') && (r.width < 23.5 || r.height < 23.5))
      out.small.push(`${Math.round(r.width)}x${Math.round(r.height)} ${n.outerHTML.slice(0, 80)}`);
  }
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) {
    const n = w.currentNode.parentElement;
    if (!w.currentNode.data.trim() || !vis(n) || n.closest('#page,#tpls,option,script,style,noscript,:disabled,.sr,.skip,[data-hc]'))
      continue;
    const s = getComputedStyle(n),
      b = bg(n);
    if (!b) continue;
    let op = 1;
    for (let x = n; x; x = x.parentElement) op *= +getComputedStyle(x).opacity;
    const c = rgb(s.color);
    c[3] *= op;
    const f = over(c, b),
      a = lum(f),
      d = lum(b),
      r = (Math.max(a, d) + 0.05) / (Math.min(a, d) + 0.05),
      px = parseFloat(s.fontSize),
      big = px >= 24 || (px >= 18.66 && +s.fontWeight >= 700);
    if (r < (big ? 3 : 4.5) - 0.02) out.contrast.push(`${r.toFixed(2)} "${w.currentNode.data.trim().slice(0, 30)}"`);
  }
  return { unnamed: [...new Set(out.unnamed)], contrast: [...new Set(out.contrast)], dupes: out.dupes, small: [...new Set(out.small)] };
};
const clean = { unnamed: [], contrast: [], dupes: [], small: [] };

for (const colorScheme of ['light', 'dark']) {
  test(`names, contrast and target size in every panel (${colorScheme})`, async () => {
    const q = await S.page({ colorScheme, reducedMotion: 'reduce' });
    for (const t of await q.$$eval('[data-tab]', (L) => L.map((x) => x.dataset.tab))) {
      await q.click(`[data-tab=${t}]`);
      assert.deepEqual(await q.evaluate(audit), clean, t);
    }
    for (const m of ['m-edit', 'm-view', 'm-file', 'm-export']) {
      await q.click(`[data-menu=${m}]`);
      assert.deepEqual(await q.evaluate(audit), clean, m);
      await q.keyboard.press('Escape');
    }
    await q.ev(
      `loadDoc((() => { const d = newDoc(); d.pages[0].els = TYPES.filter(t => t !== 'conn').map((t, i) => mk(t, { x: i * 60, y: i * 60, w: 200, h: 120, ...(t === 'path' ? { pts: [[0, 0], [1, 1]] } : {}) })); return d; })())`,
    );
    for (let i = 0; i < (await q.ev('els().length')); i++) {
      await q.ev(`(sel = [els()[${i}].id], render(), renderInspector(true))`);
      assert.deepEqual(await q.evaluate(audit), clean, await q.ev(`els()[${i}].type`));
    }
    for (const m of [
      'new',
      'designs',
      'cards',
      'bulk',
      'recolour',
      'about',
      'shortcuts',
      'report',
      'erase',
      'video',
      'versions',
      'check',
    ]) {
      await q.ev(`(MENU.${m}(), 0)`);
      if (m === 'video' && !(await q.ev('videoTypes().length'))) {
        // Playwright's WebKit can't record video; Safari can. Without it, the editor says so instead of opening a dialog.
        await q.waitForFunction(() => /can't record video/.test(document.querySelector('#toast').textContent));
        continue;
      }
      await q.waitForSelector('#modal .dlg');
      assert.deepEqual(await q.evaluate(audit), clean, m);
      await q.keyboard.press('Escape');
    }
    assert.deepEqual(q.errors, []);
    await q.done();
  });
}
test('menus from the keyboard', async () => {
  await p.focus('[data-menu=m-file]');
  await p.keyboard.press('ArrowDown');
  assert.equal(await focused(), 'new');
  assert.equal(await p.getAttribute('[data-menu=m-file]', 'aria-expanded'), 'true');
  await p.keyboard.press('End');
  assert.equal(await focused(), 'erase');
  await p.keyboard.press('ArrowDown');
  assert.equal(await focused(), 'new');
  await p.keyboard.press('v');
  assert.equal(await focused(), 'versions');
  await p.keyboard.press('Escape');
  assert.equal(await focused(), 'm-file');
  assert.equal(await p.getAttribute('[data-menu=m-file]', 'aria-expanded'), 'false');
});
test('panels from the keyboard', async () => {
  await p.focus('[data-tab=templates]');
  await p.keyboard.press('ArrowDown');
  assert.equal(await focused(), 'text');
  assert.equal(await p.isVisible('#pane-text'), true);
  await p.keyboard.press('End');
  assert.equal(await focused(), 'layers');
  assert.equal(await p.locator('[role=tab][tabindex="0"]').count(), 1);
});
test('dialogs keep focus, submit with Enter, and give focus back', async () => {
  await p.focus('[data-menu=m-view]');
  await p.keyboard.press('Enter');
  for (let i = 0; i < 2; i++) await p.keyboard.press('ArrowDown');
  await p.keyboard.press('Enter');
  await p.waitForSelector('#modal [name=gs]');
  await p.waitForFunction(() => document.activeElement.name === 'gs');
  for (let i = 0; i < 8; i++) {
    await p.keyboard.press(i % 3 ? 'Tab' : 'Shift+Tab');
    assert.ok(await p.evaluate(() => !!document.activeElement.closest('#modal')), 'focus stays inside');
  }
  await p.fill('#modal [name=gs]', '55');
  await p.keyboard.press('Enter');
  // the dialog closes and hands focus back a moment after the key, so wait rather than look once
  await p.waitForSelector('#modal', { state: 'hidden' });
  await p.waitForFunction(() => window.__t('view.gs') === 55 && document.activeElement.dataset.menu === 'm-view');
  await p.ev('MENU.grid()');
});
test('a whole design can be made without a mouse', async () => {
  const says = (t) => p.waitForFunction((x) => document.querySelector('#sr').textContent.includes(x), t);
  await p.ev(
    `(() => { loadDoc(newDoc(1000, 1000)); els().push(mk('rect', { x: 0, y: 0 }), mk('text', { x: 300, y: 300, text: 'Title' })); done(); sel = []; render(); })()`,
  );
  await p.focus('#vp');
  await p.keyboard.press('Tab');
  await says('Rectangle, 1 of 2');
  await p.keyboard.press('Shift+ArrowRight');
  assert.equal(await p.ev('els()[0].x'), 10);
  await p.keyboard.press('Tab');
  await says('Title, 2 of 2');
  await p.keyboard.press('Enter');
  await p.keyboard.press('ControlOrMeta+A');
  await p.keyboard.type('Changed');
  await p.keyboard.press('Escape');
  assert.equal(await p.ev('els()[1].text'), 'Changed');
  await p.focus('#vp');
  await p.ev('(sel = [els()[1].id], render())');
  await p.keyboard.press('Tab');
  assert.notEqual(await focused(), 'vp', 'Tab leaves the page after the last item, so nobody gets stuck');
  await p.click('[data-tab=layers]');
  await p.focus('#layers .lt');
  await p.keyboard.press('Alt+ArrowDown');
  assert.equal(await p.ev('els()[0].type'), 'text');
});
test('the page language, one main heading, and a way past the toolbar', async () => {
  assert.equal(await p.getAttribute('html', 'lang'), 'en');
  assert.equal(await p.locator('h1').count(), 1);
  assert.equal(await p.getAttribute('.skip', 'href'), '#vp');
});
test('no errors', () => assert.deepEqual(p.errors, []));
