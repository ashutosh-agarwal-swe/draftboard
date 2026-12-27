// Draws the pictures on the About page, in Draftboard itself: one invented print fair across several formats.
// Needed only when they change: node scripts/make-art.mjs (needs `npm ci` and a Playwright Chromium).
// The fonts it uses must be installed on this computer: Archivo Black and Inter.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, open } from '../tests/editor/harness.mjs';

const OUT = path.join(ROOT, 'site', 'static');
const RED = '#c8371e';
const INK = '#121a18';
const YELLOW = '#f6c945';
const SKY = '#bfe0ea';
const GREEN = '#17594a';
const head = (o) => ({ font: 'Archivo Black', lh: 0.92, ls: -2, ...o });
const body = (o) => ({ font: 'Inter', ...o });
// Rows of overlapping circles, each row lower than the last, like a tide going out.
const tide = (W, top, d, colours) =>
  colours.flatMap((fill, row) =>
    Array.from({ length: Math.ceil(W / d) + 1 }, (_, i) => [
      'ellipse',
      { x: (i - (row % 2 ? 0.5 : 0)) * d, y: top + row * d * 0.42, w: d, h: d, fill },
    ]),
  );

const DESIGNS = {
  poster: {
    size: [900, 1270],
    bg: RED,
    els: [
      ['text', head({ x: 60, y: 62, w: 800, size: 236, color: '#ffffff', text: 'LOW\nTIDE' })],
      ['text', head({ x: 64, y: 520, w: 800, size: 98, ls: 0, color: YELLOW, text: 'PRINT FAIR' })],
      [
        'text',
        body({
          x: 66,
          y: 640,
          w: 700,
          size: 34,
          lh: 1.35,
          bold: true,
          color: '#ffffff',
          text: 'Saturday 13 June, 9 to 4\nThe old net loft, Pier 2',
        }),
      ],
      ...tide(900, 800, 225, [YELLOW, SKY, '#ffffff', GREEN, INK]),
    ],
  },
  card: {
    size: [1050, 600],
    bg: '#ffffff',
    els: [
      ...tide(300, -40, 150, [YELLOW, SKY, RED, GREEN, INK]).map(([t, o]) => [t, { ...o, x: o.x - 80 }]),
      ['rect', { x: -5, y: 300, w: 400, h: 310, fill: INK }],
      ['rect', { x: 340, y: -5, w: 720, h: 610, fill: '#ffffff' }],
      ['text', head({ x: 400, y: 120, w: 600, size: 72, color: INK, text: 'Noor Haddad' })],
      ['text', body({ x: 402, y: 212, w: 600, size: 34, color: RED, bold: true, text: 'Printmaker, table 14' })],
      ['text', body({ x: 402, y: 380, w: 600, size: 30, lh: 1.5, color: '#46524f', text: 'noor@example.com\nexample.com/noor' })],
    ],
  },
  flow: {
    size: [900, 1164],
    bg: '#ffffff',
    run: `buildDiagram(${JSON.stringify(
      fs
        .readFileSync(path.join(ROOT, 'site', 'pages', 'about.html'), 'utf8')
        .match(/<pre[^>]*>([\s\S]*?)<\/pre>/)[1]
        .replace(/&gt;/g, '>'),
    )}, 'flow')`,
    recolour: { '#c8371e': GREEN, '#f3ede4': YELLOW },
  },
  slide: {
    size: [1280, 720],
    bg: SKY,
    els: [
      ['text', head({ x: 64, y: 54, w: 1150, size: 74, ls: -1, color: INK, text: 'Posters pay for the fair' })],
      [
        'chart',
        {
          x: 56,
          y: 180,
          w: 1168,
          h: 440,
          kind: 'column',
          pal: 'mono',
          fs: 26,
          data: 'Item,Sales\nPosters,2140\nCards,1260\nZines,980\nTotes,610',
          font: 'Inter',
        },
      ],
      ['text', body({ x: 66, y: 650, w: 1100, size: 24, color: INK, text: 'Sales in dollars. Sample data.' })],
    ],
  },
  badge: {
    size: [700, 940],
    bg: YELLOW,
    els: [
      ['ellipse', { x: 310, y: 40, w: 80, h: 80, fill: GREEN }],
      ['text', body({ x: 60, y: 190, w: 580, size: 40, bold: true, align: 'center', color: INK, text: 'Hello, I print' })],
      ['text', head({ x: 30, y: 300, w: 640, size: 150, align: 'center', color: INK, text: 'Mateo' })],
      ['rect', { x: -5, y: 660, w: 710, h: 290, fill: INK }],
      ['text', head({ x: 60, y: 720, w: 580, size: 64, ls: 0, align: 'center', color: '#ffffff', text: 'Screen printer' })],
      ['text', body({ x: 60, y: 820, w: 580, size: 34, align: 'center', color: YELLOW, text: 'Table 9' })],
    ],
  },
};

const S = await open();
const p = await S.page();
// `node scripts/make-art.mjs editor` redraws only the pictures of the editor, for when its look changes
for (const [name, d] of process.argv[2] === 'editor' ? [] : Object.entries(DESIGNS)) {
  const [w, h] = d.size;
  const data = await p.ev(`(async () => {
    loadDoc(newDoc(${w}, ${h})); page().bg = ${JSON.stringify(d.bg)};
    for (const [t, o] of ${JSON.stringify(d.els || [])}) els().push(mk(t, o));
    ${d.run || ''};
    const map = ${JSON.stringify(d.recolour || {})}; for (const e of els()) for (const k of ['fill', 'stroke', 'color']) if (map[e[k]]) e[k] = map[e[k]];
    sel = []; render(); await document.fonts.ready; await new Promise((r) => setTimeout(r, 300));
    return pageCanvas(page(), Math.min(1, 900 / Math.max(${w}, ${h}))).toDataURL('image/webp', 0.9);
  })()`);
  const bytes = Buffer.from(data.split(',')[1], 'base64');
  fs.writeFileSync(path.join(OUT, `art-${name}.webp`), bytes);
  console.log(name, bytes.length);
}
if (p.errors.length) throw new Error(p.errors.join('\n'));

// The editor itself, with one of the designs open: light and dark, on a computer and on a phone
for (const [file, colorScheme, w, h, scale] of [
  ['editor', 'light', 1440, 900, 1.25],
  ['editor-dark', 'dark', 1440, 900, 1.25],
  ['editor-phone', 'light', 390, 720, 2],
  ['editor-phone-dark', 'dark', 390, 720, 2],
]) {
  const phone = w < 600,
    shot = await S.page({ viewport: { width: w, height: h }, colorScheme, deviceScaleFactor: 2, hasTouch: phone, isMobile: phone }),
    d = DESIGNS.poster;
  await shot.evaluate(
    (data) => {
      window.__artData = data;
    },
    { size: d.size, bg: d.bg, els: d.els },
  );
  await shot.ev(
    "(() => { const d = window.__artData; loadDoc(newDoc(...d.size)); doc.name = 'Low Tide poster'; $('#docname').value = doc.name; page().bg = d.bg; for (const [t, o] of d.els) els().push(mk(t, o)); done(); fitZoom(); render(); })()",
  );
  if (!phone) await shot.click('[data-tab=shapes]');
  await shot.ev(`(sel = ${phone ? '[]' : '[els()[0].id]'}, render(), 0)`);
  await shot.waitForFunction(() => /Saved/.test(document.querySelector('#savest').textContent));
  await shot.waitForTimeout(700);
  const png = (await shot.screenshot()).toString('base64');
  const webp = await shot.evaluate(
    async ([b, cw, ch]) => {
      const i = new Image();
      i.src = `data:image/png;base64,${b}`;
      await i.decode();
      const c = document.createElement('canvas');
      c.width = cw;
      c.height = ch;
      c.getContext('2d').drawImage(i, 0, 0, cw, ch);
      return c.toDataURL('image/webp', 0.86);
    },
    [png, w * scale, h * scale],
  );
  fs.writeFileSync(path.join(OUT, `${file}.webp`), Buffer.from(webp.split(',')[1], 'base64'));
  console.log(file, fs.statSync(path.join(OUT, `${file}.webp`)).size);
  await shot.done();
}
await S.close();
