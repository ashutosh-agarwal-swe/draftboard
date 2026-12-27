// Phones, tablets and small windows, by touch, and slow or missing connections.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { BROWSER, devices, open } from './harness.mjs';

let S;
before(async () => {
  S = await open();
});
after(async () => {
  await S.close();
});
const LIST = [
  'iPhone SE',
  'iPhone 15 Pro',
  'iPhone 15 Pro landscape',
  'Pixel 7',
  'Galaxy S9+',
  'iPad Mini',
  'iPad Pro 11 landscape',
].filter((n) => devices[n]);
const device = (n) => {
  const { defaultBrowserType, isMobile, ...d } = devices[n];
  return BROWSER === 'firefox' ? d : { ...d, isMobile };
}; // Firefox has no mobile mode

describe('devices', () => {
  for (const name of LIST) {
    test(name, async () => {
      const p = await S.page(device(name));
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'nothing pushes the page sideways');
      const b = await p.locator('#page').boundingBox(),
        vw = p.viewportSize().width;
      assert.ok(b.x >= 0 && b.x + b.width <= vw + 1 && b.width > 80, 'the whole design is in view');
      for (const m of ['m-edit', 'm-view', 'm-file', 'm-export']) {
        await p.tap(`[data-menu=${m}]`);
        const r = await p.locator('#' + m).boundingBox();
        assert.ok(r.x >= 0 && r.x + r.width <= vw + 1, `${m} fits`);
        await p.tap(`[data-menu=${m}]`);
      }
      await p.tap('[data-tab=shapes]');
      const n = await p.ev('els().length');
      await p.tap('[data-sh="0"]');
      assert.equal(await p.ev('els().length'), n + 1);
      await p.ev('(openNew(), 0)');
      const d = await p.locator('#modal .dlg').boundingBox();
      assert.ok(d.width <= vw && d.height <= p.viewportSize().height, 'dialogs fit');
      await p.tap('#modal [data-v=x]');
      assert.deepEqual(p.errors, []);
      await p.done();
    });
  }
  test('200% zoom and a 320 px wide window (WCAG reflow)', async () => {
    const p = await S.page({ viewport: { width: 320, height: 640 } });
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= 321));
    await p.done();
  });
  test(
    'two fingers pan and pinch, and never move the item under them',
    { skip: BROWSER !== 'chromium' && 'needs Chromium touch input' },
    async () => {
      const p = await S.page(device('Pixel 7'));
      await p.ev(`(() => { loadDoc(newDoc(1000, 1000)); addEl(mk('rect', { w: 900, h: 900 })); sel = []; render(); })()`);
      const b = await p.locator('#page').boundingBox(),
        cx = b.x + b.width / 2,
        cy = b.y + b.height / 2,
        c = await p.ctx.newCDPSession(p),
        at = await p.ev('[els()[0].x, els()[0].y]'),
        z = await p.ev('zoom');
      const send = (type, d) =>
        c.send('Input.dispatchTouchEvent', {
          type,
          touchPoints:
            d == null
              ? []
              : d === 1
                ? [{ x: cx - 30, y: cy, id: 1 }]
                : [
                    { x: cx - d, y: cy, id: 1 },
                    { x: cx + d, y: cy, id: 2 },
                  ],
        });
      await send('touchStart', 1);
      await send('touchStart', 30);
      for (const d of [40, 50, 60, 75]) {
        await send('touchMove', d);
        await p.waitForTimeout(40);
      }
      await send('touchEnd');
      assert.ok((await p.ev('zoom')) > z * 1.8, 'pinching out zooms in');
      assert.deepEqual(await p.ev('[els()[0].x, els()[0].y]'), at);
      assert.deepEqual(p.errors, []);
      await p.done();
    },
  );
});

describe('connections', () => {
  test('Google Fonts never answering does not hold up the editor', async () => {
    const p = await S.page(
        {},
        {
          fonts: 'hang',
          goto: false,
          setup: (ctx) =>
            ctx.route(
              (u) => u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com',
              () => {},
            ),
        },
      ),
      t = Date.now();
    await p.goto(S.url, { waitUntil: 'commit' });
    await p.ready();
    assert.ok(Date.now() - t < 5000, `${Date.now() - t} ms`);
    assert.ok(await p.locator('#page .el').count());
    await p.done();
  });
  test('fonts that arrive late are used when they do', async () => {
    const css = '@font-face{font-family:"Archivo Black";src:local("Arial"),local("Liberation Sans"),local("DejaVu Sans")}';
    let go;
    const wait = new Promise((r) => {
      go = r;
    });
    const p = await S.page(
      {},
      {
        fonts: 'late',
        goto: false,
        setup: (ctx) =>
          ctx.route(
            (u) => u.hostname === 'fonts.googleapis.com' && u.pathname.startsWith('/css2'),
            async (r) => {
              await wait;
              await r.fulfill({ contentType: 'text/css', headers: { 'access-control-allow-origin': '*' }, body: css });
            },
          ),
      },
    );
    await p.goto(S.url, { waitUntil: 'commit' });
    await p.ready();
    assert.equal(await p.getAttribute('#webfonts', 'media'), 'print');
    go();
    await p.waitForFunction(() => document.querySelector('#webfonts').media === 'all');
    assert.ok(await p.evaluate(() => [...document.fonts].some((f) => /Archivo Black/.test(f.family))));
    assert.deepEqual(p.errors, []);
    await p.done();
  });
  test(
    'slow 3G: something useful shows at once, and it works when loaded',
    { skip: BROWSER !== 'chromium' && 'needs Chromium throttling', timeout: 90000 },
    async () => {
      const p = await S.page({}, { goto: false }),
        c = await p.ctx.newCDPSession(p);
      await c.send('Network.enable');
      await c.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: 400,
        downloadThroughput: 50000,
        uploadThroughput: 50000,
      });
      const t = Date.now();
      await p.goto(S.url, { waitUntil: 'commit' });
      await p.waitForSelector('#boot-t');
      assert.ok(Date.now() - t < 3000, 'the loading message');
      assert.match(await p.textContent('#boot-t'), /Loading/);
      await p.waitForFunction(
        () => !document.querySelector('#boot-t') || /slow/.test(document.querySelector('#boot-t').textContent),
        null,
        { timeout: 15000 },
      );
      await p.waitForFunction(() => !document.querySelector('#boot'), null, { timeout: 60000 });
      assert.deepEqual(p.errors, []);
      await p.done();
    },
  );
  test('once loaded, everything works with no connection', async () => {
    const p = await S.page();
    await p.ctx.setOffline(true);
    await p.click('[data-tab=shapes]');
    await p.click('[data-sh="0"]');
    await p.ev('saveNow()');
    await p.waitForFunction(() => document.querySelector('#savest').textContent === 'Saved');
    // Playwright's offline mode for WebKit also blocks downloads that never touch the network, so there it checks up to that point.
    if (BROWSER !== 'webkit') {
      const [d] = await Promise.all([p.waitForEvent('download'), p.ev(`(MENU.pdf(), 0)`)]);
      assert.match(d.suggestedFilename(), /\.pdf$/);
    }
    await p.done();
  });
  test('it starts quickly', async () => {
    const p = await S.page();
    const ms = await p.ev('bootMs');
    assert.ok(ms < 4000, `${ms} ms`);
    assert.ok(S.bytes < 1.3e6, `the page is ${S.bytes} bytes`);
    await p.done();
  });
});
