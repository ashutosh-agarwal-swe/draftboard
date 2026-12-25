// Hostile files given to the editor.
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
const ev = (c) => p.ev(c);

test('hostile project files are cleaned, field by field', async () => {
  const d = await ev(
    `sanDoc(JSON.parse(${JSON.stringify(JSON.stringify({ name: '<script>', w: 1e9, h: -5, pages: [{ id: '__proto__', bg: 'url(x)', els: [{ type: 'text', text: '<img onerror=alert(1)>', font: '"};x', color: 'red;}', link: 'javascript:alert(1)', size: 'NaN' }, { type: 'evil' }, { type: 'image', asset: 'constructor' }, { type: 'icon', icon: 'toString' }] }], assets: { a1: { src: 'https://track.example/x.png' }, b2: { src: 'data:text/html;base64,AAAA' } } }))}))`,
  );
  assert.deepEqual([d.w, d.h, Object.keys(d.assets)], [8000, 16, []]);
  const [t, i, ic] = d.pages[0].els;
  assert.deepEqual(
    [t.font, t.color, t.link, t.size, i.asset, ic.icon, d.pages[0].bg],
    ['Schibsted Grotesk', '#141210', '', 48, null, 'star', '#ffffff'],
  );
  assert.notEqual(d.pages[0].id, '__proto__');
});
test('nothing hostile runs or loads when it is shown and exported', async () => {
  const hits = [];
  p.on('request', (r) => {
    if (/evil\.example/.test(r.url())) hits.push(r.url());
  });
  await ev(
    `(() => { window.__x = 0; const B = '"><img src=x onerror="window.__x=1"><svg onload="window.__x=1">'; const d = newDoc(); d.name = B; d.pages[0].comments = [{ id: 'cmmt1', x: 1, y: 1, t: B, by: B, at: 1, done: false, rep: [] }]; d.pages[0].els = [mk('text', { text: B, name: B, link: 'https://evil.example/"onclick="x' }), mk('table', { cells: [[B, B]], name: B }), mk('chart', { data: B + ',' + B + '\\n' + B + ',3' }), mk('qr', { text: B }), mk('rect', { name: B, alt: B })]; loadDoc(d); for (const t of ['layers', 'comments', 'styles', 'page']) document.querySelector('[data-tab=' + t + ']').click(); els().forEach(e => { sel = [e.id]; render(); renderInspector(true); }); const f = document.createElement('div'); f.innerHTML = pageHTML(page(), () => '', B) + pageSVG(page()); document.body.append(f); setTimeout(() => f.remove(), 100); })()`,
  );
  await p.waitForTimeout(250);
  assert.equal(await p.evaluate(() => window.__x), 0);
  assert.deepEqual(hits, []);
  await ev(`loadDoc(newDoc())`);
});
test('SVG pictures: scripts and outside links go, artwork stays', async () => {
  const clean = (t) => ev(`sanitizeSvgText(${JSON.stringify(t)})`),
    NS = 'xmlns="http://www.w3.org/2000/svg"';
  const c = await clean(
    `<svg ${NS} onload="x()"><script>x()</script><style>.a{fill:red}.b{fill:url(https://evil.example/a)}@import "https://evil.example/c";</style><a href="javascript:x()"><path class="a" d="M0 0h9"/></a><image href="https://evil.example/i.png"/><foreignObject><b/></foreignObject><rect style="fill:u\\72l(https://evil.example/)"/></svg>`,
  );
  assert.doesNotMatch(c, /script|onload|evil|foreignObject|<a/i);
  assert.match(c, /<path class="a" d="M0 0h9"/);
  assert.match(c, /\.a\{fill:red\}/);
  assert.match(
    await clean(
      `<?xml version="1.0"?>\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">\n<svg ${NS}><path d="M0 0h1"/></svg>`,
    ),
    /<path/,
    'files from Illustrator and Inkscape open',
  );
  await assert.rejects(clean(`<!DOCTYPE svg [<!ENTITY a "x"><!ENTITY b "&a;&a;">]><svg ${NS}><text>&b;</text></svg>`), /Unsafe/);
});
test('no errors', () => assert.deepEqual(p.errors, []));
