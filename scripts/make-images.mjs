// Redraws the icons and the link preview picture in site/static from the editor itself.
// Needed only when the look changes: node scripts/make-images.mjs (needs `npm ci` and a Playwright Chromium).
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'site', 'static');
fs.mkdirSync(OUT, { recursive: true });
const MARK = 'M7 2h9a14 14 0 0 1 14 14v9a5 5 0 0 1-5 5H7a5 5 0 0 1-5-5V7a5 5 0 0 1 5-5z';

const browser = await chromium.launch();
const page = await browser.newPage();
const icon = async (size, { pad = 0, bg = 'transparent' } = {}) => {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<body style="margin:0;background:${bg}"><svg style="display:block;padding:${pad}px" width="${size - 2 * pad}" height="${size - 2 * pad}" viewBox="0 0 32 32"><path fill="#c8371e" d="${MARK}"/></svg>`,
  );
  return page.screenshot({ omitBackground: true });
};
for (const n of [192, 512]) fs.writeFileSync(path.join(OUT, `icon-${n}.png`), await icon(n));
fs.writeFileSync(path.join(OUT, 'icon-180.png'), await icon(180, { pad: 22, bg: '#fff' }));
fs.writeFileSync(path.join(OUT, 'icon-maskable-512.png'), await icon(512, { pad: 104, bg: '#fff' })); // the middle 80 % stays visible in any mask

// favicon.ico: one 32 px PNG in an ICO container
const png = await icon(32);
const ico = Buffer.alloc(22);
ico.writeUInt16LE(1, 2);
ico.writeUInt16LE(1, 4);
ico[6] = ico[7] = 32;
ico.writeUInt16LE(1, 10);
ico.writeUInt16LE(32, 12);
ico.writeUInt32LE(png.length, 14);
ico.writeUInt32LE(22, 18);
fs.writeFileSync(path.join(OUT, 'favicon.ico'), Buffer.concat([ico, png]));

// og.png: the editor (site/static/editor.webp, drawn by scripts/make-art.mjs) on the mat, 1200 × 630
const shot = fs.readFileSync(path.join(OUT, 'editor.webp')).toString('base64');
await page.setViewportSize({ width: 1200, height: 630 });
await page.setContent(`<body style="margin:0;width:1200px;height:630px;overflow:hidden;background-color:#17594a;background-image:linear-gradient(#ffffff40 1px,transparent 1px),linear-gradient(90deg,#ffffff40 1px,transparent 1px),linear-gradient(#ffffff14 1px,transparent 1px),linear-gradient(90deg,#ffffff14 1px,transparent 1px);background-size:100px 100px,100px 100px,20px 20px,20px 20px;color:#fff;font-family:Inter,system-ui,sans-serif;position:relative">
<div style="position:absolute;left:60px;top:64px;width:440px">
<div style="font:400 62px/1 'Archivo Black';letter-spacing:-1px">Draftboard</div>
<div style="font-size:36px;font-weight:600;line-height:1.25;margin-top:26px">A free design editor with nothing to sign up for</div>
<div style="font-size:24px;line-height:1.45;margin-top:26px">Your designs stay on your device.</div></div>
<img src="data:image/webp;base64,${shot}" style="position:absolute;left:530px;top:84px;width:980px;border-radius:10px;box-shadow:0 18px 40px #0006">`);
await page.waitForFunction(() => document.images[0].complete);
fs.writeFileSync(path.join(OUT, 'og.png'), await page.screenshot());
await browser.close();
for (const f of fs.readdirSync(OUT)) console.log(f, fs.statSync(path.join(OUT, f)).size);
