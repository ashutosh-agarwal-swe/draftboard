// What people bring in and take out: spreadsheets, charts, documents, diagrams written as text, design tokens, business cards.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { open, saved } from './harness.mjs';

let S, p;
before(async () => {
  S = await open();
  p = await S.page();
});
after(async () => {
  await S.close();
});
const ev = (c) => p.ev(c),
  J = JSON.stringify,
  fresh = (w = 1000, h = 1000) => ev(`(loadDoc(newDoc(${w}, ${h})), 0)`),
  toast = () => p.textContent('#toast');
// Brings a file in the way the file picker does. `bytes` may be a string (UTF-8) or a list of byte values.
const bring = (name, bytes) =>
  p.evaluate(
    async ([n, b]) => {
      window.__f = new File([typeof b === 'string' ? b : new Uint8Array(b)], n);
      await window.__t('importDocument(window.__f)');
    },
    [name, bytes],
  );
// A Word or PowerPoint file, from the parts inside it
const office = (name, parts) =>
  p.evaluate(
    async ([n, P]) => {
      window.__p = Object.entries(P).map(([name, t]) => ({
        name,
        data: typeof t === 'string' ? new TextEncoder().encode(t) : new Uint8Array(t),
      }));
      window.__f = new File([await window.__t('makeZip(window.__p)')], n);
      await window.__t('importDocument(window.__f)');
    },
    [name, parts],
  );
const PNG = [...Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')];
const imported = () =>
  ev(
    `doc.pages.slice(1).map(q => ({ bg: q.bg, notes: q.notes || '', els: q.els.map(e => ({ type: e.type, text: e.text, fill: e.fill, color: e.color, kind: e.kind, list: e.list, rot: e.rot, x: e.x, y: e.y, w: e.w, h: e.h, r: e.r, sw: e.sw, h1: e.h1, h2: e.h2, size: e.size, a: !!e.a, cells: e.cells })) }))`,
  );
const words = async () => (await imported()).flatMap((q) => q.els.filter((e) => e.type === 'text').map((e) => e.text));

// ---------- charts and spreadsheets ----------
test('1. a chart takes numbers such as years as headings, and a button settles the unclear cases', async () => {
  const d = (t, hr = null) =>
    ev(`(() => { const d = parseData(${J(t)}, ${J(hr)}); return [d.series.map(s => s.n), d.series.map(s => s.v), d.cats]; })()`);
  assert.deepEqual(await d('Quarter,2024,2025\nQ1,5,6\nQ2,7,8'), [
    ['2024', '2025'],
    [
      [5, 7],
      [6, 8],
    ],
    ['Q1', 'Q2'],
  ]);
  assert.deepEqual((await d('Quarter,2024\nQ1,5'))[0], ['2024'], 'one year');
  assert.deepEqual((await d(',10,20\nA,5,6'))[0], ['10', '20'], 'nothing over the names');
  assert.deepEqual((await d('Jan,2000\nFeb,500'))[1], [[2000, 500]], 'sales of 2,000 are not a year');
  assert.deepEqual((await d('A,5,6\nB,7,8'))[0], ['Series 1', 'Series 2']);
  assert.deepEqual((await d('Size,10,20\nA,5,6', true))[0], ['10', '20'], 'set by hand');
  await fresh();
  await ev(`(els().push(mk('chart', { data: 'Size,10,20\\nA,5,6' })), sel = [els()[0].id], done())`);
  assert.equal(await p.getAttribute('#insp [data-act=charthead]', 'aria-pressed'), 'false');
  await p.click('#insp [data-act=charthead]');
  assert.equal(await p.getAttribute('#insp [data-act=charthead]', 'aria-pressed'), 'true');
  assert.deepEqual(await ev('[els()[0].hr, sanDoc(clone(doc)).pages[0].els[0].hr]'), [true, true]);
});
test('2. chart numbers can have separators and currency signs', async () => {
  const v = (t) => ev(`parseData(${J(t)}).series.map(s => s.v)`);
  assert.deepEqual(await v('Q,A,B\nx,"1,234",$1200\ny,€50,"($1,500.50)"\nz,12%,−7'), [
    [1234, 50, 12],
    [1200, -1500.5, -7],
  ]);
  assert.deepEqual(await v('Q;A;B\nx;1.234,5;12,5\ny;3,25;1 000'), [
    [1234.5, 3.25],
    [12.5, 1000],
  ]);
  assert.deepEqual(await v('Q\tA\nx\t1,234\ny\tCA$2,000,000'), [[1234, 2000000]]);
  assert.deepEqual(await v('Q,A\nx,1e3\ny,.5\nz,10kg'), [[1000, 0.5, 10]]);
});
test('3. each spreadsheet has one separator', async () => {
  const c = (t) => ev(`parseCSV(${J(t)})`);
  assert.deepEqual(await c('Item,Colours\nShirt,red; blue\nHat,green'), [
    ['Item', 'Colours'],
    ['Shirt', 'red; blue'],
    ['Hat', 'green'],
  ]);
  assert.deepEqual(await c('Item;Price\nShirt;1,50\nHat;2,25'), [
    ['Item', 'Price'],
    ['Shirt', '1,50'],
    ['Hat', '2,25'],
  ]);
  assert.deepEqual(await c('a\tb\n"x, y"\t1;2'), [
    ['a', 'b'],
    ['x, y', '1;2'],
  ]);
  assert.deepEqual(await c('sep=;\na;b,c'), [['a', 'b,c']]);
  assert.deepEqual(await c('just words\nmore words'), [['just words'], ['more words']]);
  await fresh();
  await bring('stock.csv', 'Item,Colours\nShirt,red; blue');
  assert.deepEqual(await ev('els()[0].cells'), [
    ['Item', 'Colours'],
    ['Shirt', 'red; blue'],
  ]);
});
const WIN = [...Buffer.from('Name,Role\r\nÉmile Côté,Président €', 'latin1')].map((b, i, a) => (i === a.length - 1 ? 0x80 : b)); // € is 0x80 in Windows-1252
test('4. spreadsheets and text saved by Windows programs keep their accents', async () => {
  await fresh();
  await bring('people.csv', WIN);
  assert.deepEqual((await ev('els()[0].cells'))[1], ['Émile Côté', 'Président €']);
  for (const [enc, bytes] of [
    ['UTF-8 with a mark', [0xef, 0xbb, 0xbf, ...Buffer.from('Émile,1')]],
    ['UTF-16', [0xff, 0xfe, ...Buffer.from('Émile,1', 'utf16le')]],
    ['plain UTF-8', [...Buffer.from('Émile,1')]],
  ]) {
    await fresh();
    await bring('a.csv', bytes);
    assert.deepEqual(await ev('els()[0].cells'), [['Émile', '1']], enc);
  }
  await fresh();
  await bring('note.txt', [...Buffer.from('Crème brûlée', 'latin1')]);
  assert.deepEqual(await words(), ['Crème brûlée']);
  // badges, by bulk create
  await fresh();
  await ev(`(els().push(mk('text', { text: '{{Name}}', w: 800 })), done())`);
  const made = p.evaluate((b) => {
    window.__f = new File([new Uint8Array(b)], 'people.csv');
    return window.__t('bulkFromFile(window.__f)');
  }, WIN);
  await p.click('#modal button.primary');
  await made;
  await p.waitForFunction(() => window.__t('doc.pages.length') === 2);
  assert.equal(await ev('doc.pages[1].els[0].text'), 'Émile Côté');
});
test('19. chart labels have enough digits to tell values apart', async () => {
  const f = (v) => ev(`${J(v)}.map(numLabels(${J(v)}))`);
  assert.deepEqual(await f([1234, 1236]), ['1,234', '1,236']);
  assert.deepEqual(await f([0.001, 0.002, 0]), ['0.001', '0.002', '0']);
  assert.deepEqual(await f([12300, 45600]), ['12.3k', '45.6k']);
  assert.deepEqual(await f([1234567, 1234569]), ['1,234,567', '1,234,569']);
  assert.deepEqual(await f([2500000, 1e9]), ['2.5M', '1B']);
  assert.deepEqual(await f([0, 5000, 10000]), ['0', '5,000', '10k']);
  const T = await ev(
    `chartPrims(mk('chart', { data: 'Q,A\\na,1234\\nb,1236', w: 600, h: 400 })).filter(x => x.k === 'text').map(x => x.t)`,
  );
  assert.ok(T.includes('1,234') && T.includes('1,236'), T.join(' '));
  const tiny = await ev(
    `chartPrims(mk('chart', { data: 'Q,A\\na,0.0000000000012', w: 600, h: 400 })).filter(x => x.k === 'text').map(x => x.t)`,
  );
  assert.equal(new Set(tiny).size, tiny.length, 'no two axis marks read the same: ' + tiny.join(' '));
  for (const kind of ['bar', 'column', 'line']) {
    const out = await ev(
      `(() => { const e = mk('chart', { kind: '${kind}', data: 'Q,A,B\\na,1234567,1234569\\nb,1234561,-1234563', w: 420, h: 300 }); return chartPrims(e).filter(x => x.k === 'text').map(x => { mctx.font = (x.bold ? 700 : 400) + ' ' + x.size + 'px "' + e.font + '", sans-serif'; const w = mctx.measureText(x.t).width, l = x.align === 'middle' ? x.x - w / 2 : x.align === 'end' ? x.x - w : x.x; return [x.t, l, l + w]; }).filter(x => x[1] < -1 || x[2] > 421); })()`,
    );
    assert.deepEqual(out, [], kind + ': labels stay inside the chart');
  }
});
test('20. an empty chart cell is a gap, not a zero', async () => {
  assert.deepEqual(await ev(`parseData('Q,A\\na,5\\nb,\\nc,n/a\\nd,0').series[0].v`), [5, null, null, 0]);
  const n = await ev(
    `(() => { const P = (kind) => chartPrims(mk('chart', { kind, data: 'Q,A\\na,5\\nb,6\\nc,\\nd,7\\ne,8', grid: true, vals: true, w: 600, h: 400 })); return { runs: P('line').filter(x => x.k === 'poly' && x.op == null).map(x => x.pts.length), dots: P('line').filter(x => x.k === 'circ').length, bars: P('column').filter(x => x.k === 'rect').length, rows: P('bar').filter(x => x.k === 'rect').length }; })()`,
  );
  assert.deepEqual(n, { runs: [2, 2], dots: 4, bars: 4, rows: 4 });
});
test('21. a chart says what it leaves out', async () => {
  const notes = (o) => ev(`chartNotes(mk('chart', ${J(o)})).join(' ')`);
  const rows = (n, c = 1) =>
    [
      'Q,' + Array.from({ length: c }, (_, i) => 'S' + i).join(','),
      ...Array.from(
        { length: n },
        (_, i) =>
          `r${i},${Array(c)
            .fill(i + 1)
            .join(',')}`,
      ),
    ].join('\n');
  assert.equal(await notes({ data: rows(50, 6) }), '');
  assert.match(await notes({ data: rows(63) }), /first 50 rows.*13/);
  assert.match(await notes({ data: rows(3, 8) }), /first 6 columns.*2/);
  assert.match(await notes({ kind: 'pie', data: 'A,B\nx,5\ny,-3' }), /1 negative/);
  assert.match(await notes({ kind: 'pie', data: 'A,B,C\nx,5,6' }), /only the first column/);
  assert.match(await notes({ data: 'A,B\nx,5\ny,lots' }), /1 cell.*number/);
  await fresh();
  await ev(`(els().push(mk('chart', { data: ${J(rows(63))} })), sel = [els()[0].id], done())`);
  assert.match(await p.textContent('#chnote'), /first 50 rows/);
  assert.ok((await ev('checkDesign().map(x => x.msg)')).some((m) => /first 50 rows/.test(m)));
  await p.fill('#insp [data-k=data]', 'A,B\nx,1');
  assert.equal((await p.textContent('#chnote')).trim(), '', 'goes away as soon as the data fits');
  const long = rows(300);
  assert.equal(
    await ev(`(els()[0].data = ${J(long)}, sanDoc(clone(doc)).pages[0].els[0].data.length)`),
    long.length,
    'and saving does not cut the data',
  );
});
test('22. words in tables and charts can be searched and copied in a PDF', async (t) => {
  await fresh();
  await ev(
    `(els().push(mk('table', { x: 50, y: 50, w: 800, h: 300, cells: [['Plan', 'Price'], ['Starter', 'Free'], ['Équipe', '$12']] }), mk('chart', { x: 50, y: 400, w: 800, h: 500, data: 'Quarter,Sales\\nSpring,1234\\nAutumn,1236' }), mk('table', { x: 50, y: 50, w: 10, h: 10, hidden: true, cells: [['Secret']] })), done())`,
  );
  const f = await saved(p, () => ev('exportPdf()')),
    at = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dbt-')), 'a.pdf');
  fs.writeFileSync(at, f.data);
  let text;
  try {
    text = execFileSync('pdftotext', ['-layout', at, '-'], { encoding: 'utf8' });
  } catch {
    return t.skip('pdftotext is not installed');
  }
  for (const w of ['Plan', 'Starter', 'Équipe', '$12', 'Spring', '1,234', '1,236'])
    assert.ok(text.includes(w), w + ' is missing from: ' + text);
  assert.ok(!text.includes('Secret'));
  assert.match(text, /Starter\s+Free/, 'a row reads across');
});
test('31. Check design and Markdown read chart data pasted from a spreadsheet', async () => {
  await fresh();
  await ev(`(els().push(mk('chart', { data: 'Quarter\\tSales\\nQ1\\t"1,200"\\nQ2\\t$50' })), done())`);
  assert.deepEqual(
    (await ev('checkDesign().map(x => x.msg)')).filter((m) => /numbers/.test(m)),
    [],
  );
  const md = await ev('designMarkdown()');
  assert.match(md, /\| Quarter \| Sales \|\n\| --- \| --- \|\n\| Q1 \| 1,200 \|\n\| Q2 \| \$50 \|/);
});

// ---------- PowerPoint ----------
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main',
  NS = `xmlns:a="${A}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"`,
  X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
  RT = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/',
  rels = (list) =>
    `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, to]) => `<Relationship Id="${id}" Type="${RT}${type}" Target="${to}"/>`).join('')}</Relationships>`,
  xf = (x, y, w, h, at = '') => `<a:xfrm${at}><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm>`,
  nv = (id, tag = 'Sp', extra = '') =>
    `<p:nv${tag}Pr><p:cNvPr id="${id}" name="Item ${id}"/><p:cNv${tag}Pr>${extra}</p:cNv${tag}Pr><p:nvPr/></p:nv${tag}Pr>`,
  sp = (id, box, geom, fill, rest = '') =>
    `<p:sp>${nv(id)}<p:spPr>${box}<a:prstGeom prst="${geom}"><a:avLst/></a:prstGeom>${fill}</p:spPr>${rest}</p:sp>`,
  say = (t, rpr = '') =>
    `<p:txBody><a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0"/><a:p><a:r><a:rPr lang="en-US" sz="200"${rpr}/><a:t>${t}</a:t></a:r></a:p></p:txBody>`,
  scheme = (v, mod = '') => `<a:solidFill><a:schemeClr val="${v}">${mod}</a:schemeClr></a:solidFill>`;
// Each slide: [what is on it, attributes of the slide, extra relationships]. 1000 slide units = 1 px on a 1000 px page.
const deck = (slides, more = {}) => ({
  'ppt/presentation.xml': `${X}<p:presentation ${NS}><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`).join('')}</p:sldIdLst><p:sldSz cx="1000000" cy="1000000"/></p:presentation>`,
  'ppt/_rels/presentation.xml.rels': rels(slides.map((_, i) => [`rId${i + 1}`, 'slide', `slides/slide${i + 1}.xml`])),
  'ppt/theme/theme1.xml': `${X}<a:theme xmlns:a="${A}"><a:themeElements><a:clrScheme name="x"><a:dk1><a:sysClr val="windowText" lastClr="101010"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="102030"/></a:dk2><a:lt2><a:srgbClr val="EEEEEE"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2></a:clrScheme></a:themeElements></a:theme>`,
  'ppt/slideMasters/slideMaster1.xml': `${X}<p:sldMaster ${NS}><p:cSld><p:spTree/></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2"/></p:sldMaster>`,
  'ppt/slideMasters/_rels/slideMaster1.xml.rels': rels([['rId1', 'theme', '../theme/theme1.xml']]),
  'ppt/slideLayouts/slideLayout1.xml': `${X}<p:sldLayout ${NS}><p:cSld><p:spTree/></p:cSld></p:sldLayout>`,
  'ppt/slideLayouts/_rels/slideLayout1.xml.rels': rels([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']]),
  'ppt/media/a.png': PNG,
  ...Object.fromEntries(
    slides.flatMap(([body, at = '', extra = []], i) => [
      [`ppt/slides/slide${i + 1}.xml`, `${X}<p:sld ${NS}${at}><p:cSld><p:spTree>${body}</p:spTree></p:cSld></p:sld>`],
      [
        `ppt/slides/_rels/slide${i + 1}.xml.rels`,
        rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId2', 'image', '../media/a.png'], ...extra]),
      ],
    ]),
  ),
  ...more,
});
const pic = (id, box) =>
  `<p:pic>${nv(id, 'Pic')}<p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${box}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
test('5. PowerPoint items keep their order, so a background photo stays behind the words', async () => {
  await fresh();
  await office(
    'a.pptx',
    deck([[pic(2, xf(0, 0, 1e6, 1e6)) + sp(3, xf(1e5, 1e5, 5e5, 1e5), 'rect', '<a:noFill/>', say('On top')) + pic(4, xf(0, 0, 1e5, 1e5))]]),
  );
  assert.deepEqual(
    (await imported())[0].els.map((e) => e.type),
    ['image', 'text', 'image'],
  );
});
test('6. PowerPoint shapes keep theme colours', async () => {
  await fresh();
  const style = `<p:style><a:lnRef idx="0"><a:schemeClr val="accent1"/></a:lnRef><a:fillRef idx="1"><a:schemeClr val="accent2"/></a:fillRef><a:effectRef idx="0"><a:schemeClr val="accent1"/></a:effectRef><a:fontRef idx="minor"><a:schemeClr val="lt1"/></a:fontRef></p:style>`;
  await office(
    'a.pptx',
    deck([
      [
        sp(2, xf(0, 0, 1e5, 1e5), 'rect', scheme('accent1')) +
          sp(3, xf(0, 0, 1e5, 1e5), 'rect', scheme('accent1', '<a:lumMod val="50000"/>')) +
          sp(4, xf(0, 0, 1e5, 1e5), 'rect', '', style + say('White words')) +
          sp(5, xf(0, 0, 1e5, 1e5), 'rect', '<a:noFill/>', style) +
          sp(6, xf(0, 0, 1e5, 1e5), 'rect', `<a:noFill/><a:ln w="2000">${scheme('tx1')}</a:ln>`),
      ],
    ]),
  );
  const E = (await imported())[0].els;
  assert.deepEqual(
    E.map((e) => [e.type, e.type === 'text' ? e.color : e.fill]),
    [
      ['rect', '#4472c4'],
      ['rect', '#203864'],
      ['rect', '#ed7d31'],
      ['text', '#ffffff'],
      ['rect', 'transparent'],
    ],
  );
  assert.ok(E[4].sw > 0, 'an outline on its own is kept');
});
test('23. PowerPoint: rotation, shape types, connector lines and notes come in; hidden slides do not', async () => {
  await fresh();
  const line = (id, geom, box, ends = '', join = '') =>
    `<p:cxnSp>${nv(id, 'CxnSp', join)}<p:spPr>${box}<a:prstGeom prst="${geom}"><a:avLst/></a:prstGeom><a:ln w="3000">${scheme('accent1')}${ends}</a:ln></p:spPr></p:cxnSp>`;
  const notes = `${X}<p:notes ${NS}><p:cSld><p:spTree><p:sp><p:nvSpPr><p:cNvPr id="2" name="n"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p><a:r><a:t>Say hello</a:t></a:r></a:p><a:p><a:r><a:t>Then pause</a:t></a:r></a:p></p:txBody></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="n"/><p:cNvSpPr/><p:nvPr><p:ph type="sldNum" idx="2"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p><a:fld id="{1}" type="slidenum"><a:t>7</a:t></a:fld></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>`;
  await office(
    'a.pptx',
    deck(
      [
        [
          sp(2, xf(1e5, 1e5, 2e5, 1e5, ' rot="2700000"'), 'triangle', scheme('accent1')) +
            sp(3, xf(5e5, 1e5, 2e5, 1e5), 'flowChartDecision', scheme('accent2')) +
            sp(4, xf(1e5, 7e5, 2e5, 1e5), 'heart', scheme('accent2')) +
            line(
              5,
              'bentConnector3',
              xf(2e5, 2e5, 3e5, 5e4, ' flipV="1"'),
              '<a:tailEnd type="triangle"/>',
              '<a:stCxn id="2" idx="0"/><a:endCxn id="3" idx="1"/>',
            ) +
            line(6, 'straightConnector1', xf(1e5, 5e5, 3e5, 4e5), '<a:headEnd type="oval"/>') +
            sp(7, xf(4e5, 4e5, 2e5, 1e5, ' rot="5400000"'), 'rect', '<a:noFill/>', say('Sideways')),
          '',
          [['rId9', 'notesSlide', '../notesSlides/notesSlide1.xml']],
        ],
        [sp(2, xf(0, 0, 1e5, 1e5), 'rect', '', say('Not shown')), ' show="0"'],
        [sp(2, xf(0, 0, 1e5, 1e5), 'rect', '', say('Last'))],
      ],
      { 'ppt/notesSlides/notesSlide1.xml': notes },
    ),
  );
  const P = await imported();
  assert.equal(P.length, 2);
  assert.match(await toast(), /1 hidden slide/);
  assert.equal(P[0].notes, 'Say hello\nThen pause');
  const [tri, dia, heart, conn, line2, side] = P[0].els;
  assert.deepEqual([tri.type, tri.kind, tri.rot], ['poly', 'triangle', 45]);
  assert.deepEqual([dia.type, dia.kind], ['poly', 'diamond']);
  assert.equal(heart.type, 'vec');
  assert.deepEqual([conn.type, conn.a, conn.h1, conn.h2], ['conn', true, 'none', 'arrow'], 'joined to its shapes');
  assert.deepEqual([line2.type, line2.h1, line2.h2], ['line', 'circle', 'none']);
  assert.ok(Math.abs(line2.w - 500) < 1 && Math.abs(line2.rot - 53.1) < 0.2, `${line2.w} at ${line2.rot}`);
  assert.equal(side.rot, 90);
  assert.ok(Math.abs(side.x + side.w / 2 - 500) < 60 && Math.abs(side.y + side.h / 2 - 450) < 60, 'turned in place');
});
test('23. a design saved as PowerPoint comes back with its shapes, turns and notes', async () => {
  await fresh();
  await ev(
    `(els().push(mk('poly', { kind: 'star', x: 100, y: 100, w: 200, h: 200, rot: 30, fill: '#2563eb' }), mk('ellipse', { x: 400, y: 100, w: 200, h: 100 }), mk('line', { x: 100, y: 500, w: 400, rot: -20, h2: 'arrow' }), mk('text', { x: 100, y: 600, w: 400, text: 'Hello', rot: 15 })), page().notes = 'A note', done())`,
  );
  const f = await saved(p, () => ev('exportPptx()'));
  await fresh();
  await bring('back.pptx', [...f.data]);
  const [pg] = await imported();
  assert.equal(pg.notes, 'A note');
  assert.deepEqual(
    pg.els.map((e) => [e.type, Math.round(e.rot)]),
    [
      ['vec', 30],
      ['ellipse', 0],
      ['line', -20],
      ['text', 15],
    ],
  );
  assert.ok(Math.abs(pg.els[2].x - 100) < 2 && Math.abs(pg.els[3].x - 100) < 2 && Math.abs(pg.els[3].y - 600) < 4);
});

// ---------- Word ----------
const WN = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" xmlns:v="urn:schemas-microsoft-com:vml"`,
  wp = (t, ppr = '') => `<w:p>${ppr ? `<w:pPr>${ppr}</w:pPr>` : ''}<w:r><w:t>${t}</w:t></w:r></w:p>`,
  word = (body, more = {}) => ({ 'word/document.xml': `${X}<w:document ${WN}><w:body>${body}</w:body></w:document>`, ...more });
test('7. Word text inside content controls is kept', async () => {
  await fresh();
  const box = (inner) => `<w:sdt><w:sdtPr/><w:sdtContent>${inner}</w:sdtContent></w:sdt>`;
  await office(
    'a.docx',
    word(
      wp('Before') +
        box(wp('In a control') + box(wp('And one inside it'))) +
        `<w:p><w:r><w:t>Dear </w:t></w:r>${box('<w:r><w:t>Ana</w:t></w:r>')}</w:p>` +
        `<w:tbl><w:tr><w:tc>${wp('Cell')}</w:tc>${box(`<w:tc>${wp('Controlled cell')}</w:tc>`)}</w:tr>${box(`<w:tr><w:tc>${box(wp('Row two'))}</w:tc></w:tr>`)}</w:tbl>`,
    ),
  );
  assert.equal((await words()).join('\n'), 'Before\nIn a control\nAnd one inside it\nDear Ana');
  assert.deepEqual((await imported())[0].els.find((e) => e.type === 'table').cells, [
    ['Cell', 'Controlled cell'],
    ['Row two', ''],
  ]);
});
test('8. a Word text box comes in once', async () => {
  await fresh();
  const inner = `<w:txbxContent>${wp('In the box')}${wp('Second line')}</w:txbxContent>`;
  await office(
    'a.docx',
    word(
      `<w:p><w:r><w:t>Beside it</w:t></w:r><w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wps:txbx>${inner}</wps:txbx></w:drawing></mc:Choice><mc:Fallback><w:pict><v:textbox>${inner}</v:textbox></w:pict></mc:Fallback></mc:AlternateContent></w:r></w:p>` +
        `<w:p><w:r><w:pict><v:textbox><w:txbxContent>${wp('Old style box')}</w:txbxContent></v:textbox></w:pict></w:r></w:p>`,
    ),
  );
  assert.equal((await words()).join('\n'), 'Beside it\nIn the box\nSecond line\nOld style box');
});
test('24. numbered lists in Word stay numbered', async () => {
  await fresh();
  const lvl = (i, fmt, text) => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/></w:lvl>`,
    num = (id, l = 0) => `<w:numPr><w:ilvl w:val="${l}"/><w:numId w:val="${id}"/></w:numPr>`;
  await office(
    'a.docx',
    word(
      wp('One', num(1)) +
        wp('Two', num(1)) +
        wp('Dot', num(2)) +
        wp('Plain') +
        wp('Three', num(1)) +
        wp('Plain again') +
        wp('Styled', '<w:pStyle w:val="Num"/>') +
        wp('Top', num(4)) +
        wp('Under', num(4, 1)) +
        wp('Next', num(4)),
      {
        'word/numbering.xml': `${X}<w:numbering ${WN}><w:abstractNum w:abstractNumId="0">${lvl(0, 'decimal', '%1.')}${lvl(1, 'lowerLetter', '%2)')}</w:abstractNum><w:abstractNum w:abstractNumId="1">${lvl(0, 'bullet', '·')}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num><w:num w:numId="3"><w:abstractNumId w:val="0"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num><w:num w:numId="4"><w:abstractNumId w:val="0"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num></w:numbering>`,
        'word/styles.xml': `${X}<w:styles ${WN}><w:style w:type="paragraph" w:styleId="Num"><w:name w:val="My numbers"/><w:pPr>${num(3)}</w:pPr></w:style></w:styles>`,
      },
    ),
  );
  const L = (await imported())[0].els.map((e) => [e.list, e.text.replaceAll('\u00a0', ' ')]);
  assert.deepEqual(L, [
    ['number', 'One\nTwo'],
    ['bullet', 'Dot'],
    ['none', 'Plain'],
    ['none', '3. Three'],
    ['none', 'Plain again'],
    ['number', 'Styled'],
    ['none', '1. Top\n    a) Under\n2. Next'],
  ]);
});

// ---------- HTML and Markdown ----------
const html = (h) => ev(`blocksFromHTML(${J(h)}).map(b => b.cells || [b.k, b.t])`),
  md = (t) => ev(`blocksFromMarkdown(${J(t)}).filter(b => b.k !== 'gap').map(b => b.cells || [b.k, b.t])`);
test('9. HTML text that sits directly in a <div> or the page is kept', async () => {
  assert.deepEqual(
    await html(
      'Top <b>words</b><div>In a div<p>A paragraph</p>after it</div><section><span>Deep</span> text</section>end<script>no()</script>',
    ),
    [
      ['body', 'Top words'],
      ['body', 'In a div'],
      ['body', 'A paragraph'],
      ['body', 'after it'],
      ['body', 'Deep text'],
      ['body', 'end'],
    ],
  );
  assert.deepEqual(await html('<ul><li>One<ul><li>Inner</li></ul></li><li><p>Two</p></li></ul><dl><dt>Term</dt><dd>Meaning</dd></dl>'), [
    ['bullet', 'One'],
    ['bullet', 'Inner'],
    ['bullet', 'Two'],
    ['body', 'Term'],
    ['body', 'Meaning'],
  ]);
});
test('26. HTML line breaks are kept', async () => {
  assert.deepEqual(
    await html(
      '<p>one<br>two</p><div>three<br/>four</div><h1>Big<br>name</h1><table><tr><td>a<br>b</td></tr></table><blockquote><p>x</p><p>y</p></blockquote>',
    ),
    [['body', 'one\ntwo'], ['body', 'three\nfour'], ['title', 'Big\nname'], [['a\nb']], ['quote', 'x\ny']],
  );
});
test('10. Markdown leaves underscores in names and spaced stars alone', async () => {
  const t = async (s) => (await md(s))[0][1];
  assert.equal(await t('Set my_var_name to 2 * 3 * 4 and 2*3*4'), 'Set my_var_name to 2 * 3 * 4 and 2*3*4');
  assert.equal(
    await t('A **bold** and *slanted* and _this_ and __that__, ~~gone~~ é_à_é'),
    'A bold and slanted and this and that, gone é_à_é',
  );
  assert.equal(await t('Code `a_b_c *x*` and \\*stars\\* and [a *link*](https://x.y/a_b_c)'), 'Code a_b_c *x* and *stars* and a link');
});
test('25. Markdown: wrapped lines join, front matter goes, ~~~ blocks are code', async () => {
  assert.deepEqual(
    await md(
      '---\ntitle: My page\ntags: [a, b]\n---\n\nA line that\nwraps twice  \nthen breaks\n\n- an item\n  that wraps\n- another\n\n> quoted\n> words\n\n~~~js\nconst a = 1;\n```\n~~~\nUnderlined\n---\n\na | b\n--- | ---\n1 | x \\| y\n\nIt began in\n2024. It ended.\n\n    indented code',
    ),
    [
      ['title', 'My page'],
      ['body', 'A line that wraps twice\nthen breaks'],
      ['bullet', 'an item that wraps'],
      ['bullet', 'another'],
      ['quote', 'quoted words'],
      ['code', 'const a = 1;\n```'],
      ['heading', 'Underlined'],
      [
        ['a', 'b'],
        ['1', 'x | y'],
      ],
      ['body', 'It began in 2024. It ended.'],
      ['code', 'indented code'],
    ],
  );
  assert.deepEqual(await md('---\nname: x\n---\n# Real title'), [['title', 'Real title']]);
  assert.deepEqual(await md('---\n\nA rule, not front matter\n\n---'), [['body', 'A rule, not front matter']]);
});
test('36. Markdown export escapes symbols, and reading it back gives the same words', async () => {
  const T = [
    '5 * 3 * 2 and *this* and a_b_c _d_',
    '# not a heading\n1. not a list\n- nor this\n+ or this\n> or this',
    '[x] <b>y</b> `z` C:\\new ~~no~~ A&amp;B',
    'two\nlines',
  ];
  await fresh();
  await ev(
    `(doc.name = 'A *new* plan', els().push(...${J(T)}.map((text, i) => mk('text', { text, y: 50 + i * 220, w: 900, size: 20 }))), done())`,
  );
  const out = await ev('designMarkdown()');
  assert.match(out, /^# A \\\*new\\\* plan\n/);
  assert.match(out, /\\# not a heading/);
  assert.match(out, /1\\\. not a list/);
  assert.deepEqual(
    (await md(out)).slice(1).map((b) => b[1]),
    T,
  );
  await fresh();
  await ev(`(els().push(mk('table', { cells: [['a|b', 'c*d*'], ['x', 'y\\\\']] })), done())`);
  assert.deepEqual((await md(await ev('designMarkdown()')))[1], [
    ['a|b', 'c*d*'],
    ['x', 'y\\'],
  ]);
});

// ---------- diagrams from text ----------
const dg = (t, kind) =>
  ev(
    `(() => { const g = parseDiagram(${J(t)}, ${J(kind || null)} || undefined); if (g.error) return g.error; const n = new Map(g.nodes.map(x => [x.key, x.text])); return { n: g.nodes.map(x => x.text), e: g.edges.map(([a, b, l]) => [n.get(a) ?? a, l, n.get(b) ?? b].join('|')), ends: g.edges.map(e => e[3]), k: g.nodes.map(x => x.kind), dir: g.dir }; })()`,
  );
test('11. every way of writing a link is read', async () => {
  const r = await dg(
    'flowchart TD\nA ---> B\nB -. maybe .-> C\nC --x D\nD --o E\nE <--> F\nF === G\nG -- yes --> H\nH ==>|big| I\nI -.- J\nJ x--x K\nK-->L-->M\nM -..-> N',
  );
  assert.deepEqual(r.e, [
    'A||B',
    'B|maybe|C',
    'C||D',
    'D||E',
    'E||F',
    'F||G',
    'G|yes|H',
    'H|big|I',
    'I||J',
    'J||K',
    'K||L',
    'L||M',
    'M||N',
  ]);
  assert.deepEqual(r.n, [...'ABCDEFGHIJKLMN']);
  await fresh();
  await ev(`buildDiagram('flowchart TD\\nA --x B\\nB --o C\\nC --> D\\nD --- E\\nE -.-> F', 'flow')`);
  assert.deepEqual(await ev(`els().filter(e => e.type === 'conn').sort((a, b) => a.y - b.y).map(e => [e.h2, e.dash])`), [
    ['bar', 'solid'],
    ['circle', 'solid'],
    ['arrow', 'solid'],
    ['none', 'solid'],
    ['arrow', 'dash'],
  ]);
});
test('12. symbols inside labels are just words', async () => {
  const r = await dg(
    'flowchart LR\nA[Salt & pepper; oil] --> B["x --> y; (z) & w"]\nB -->|a & b --> c| C{"Is it > 5?"}\nC --> D(Use #quot;this#quot;); D --> E & F',
  );
  assert.deepEqual(r.n, ['Salt & pepper; oil', 'x --> y; (z) & w', 'Is it > 5?', 'Use "this"', 'E', 'F']);
  assert.equal(r.e[1], 'x --> y; (z) & w|a & b --> c|Is it > 5?');
  assert.equal(r.e.length, 5);
  assert.deepEqual((await dg('Start -> [Read a -> b] -> (End & stop)')).n, ['Start', 'Read a -> b', 'End & stop']);
  assert.deepEqual((await dg('flowchart TD\nA[if a < b and c > d] --> B')).n, ['if a < b and c > d', 'B']);
});
test('13. labels survive classes and the newer shape syntax', async () => {
  const r = await dg(
    'flowchart TD\nA[Start here]:::big --> B{Sure?}:::warn\nB --> C@{ shape: cyl, label: "Order store" }\nC --> D@{ shape: diam, label: "Done, or not?" }:::x\nD e1@--> A\ne1@{ animate: true }\nclassDef big fill:#f00',
  );
  assert.deepEqual(r.n, ['Start here', 'Sure?', 'Order store', 'Done, or not?']);
  assert.deepEqual(r.k, ['process', 'decision', 'data', 'decision']);
});
test('14. front matter is not part of the diagram', async () => {
  assert.deepEqual((await dg('---\ntitle: My flow\nconfig:\n  theme: dark\n---\nflowchart LR\n  A --> B')).e, ['A||B']);
  assert.deepEqual((await dg('---\ntitle: x\n---\nStart -> End')).n, ['Start', 'End']);
});
test('15. other kinds of Mermaid diagram are turned down with a reason, and the text is not lost', async () => {
  for (const [t, what] of [
    ['sequenceDiagram\nAlice->>Bob: Hi', /sequence/],
    ['%% c\nstateDiagram-v2\n[*] --> On', /state/],
    ['erDiagram\nA ||--o{ B : has', /entity/],
    ['classDiagram\nA <|-- B', /class/],
    ['pie title Pets\n"Dogs" : 5', /pie/],
  ])
    assert.match(String(await dg(t)), what);
  await fresh();
  await ev(`(buildDiagram('sequenceDiagram\\nAlice->>Bob: Hi', 'flow'), 0)`);
  assert.equal(await ev('els().length'), 0);
  assert.match(await p.textContent('#modal'), /sequence diagram/);
  assert.match(await p.inputValue('#modal [name=src]'), /Alice/);
  await p.keyboard.press('Escape');
  assert.ok((await dg('Timeline\n  Spring\n  Summer', 'mind')).n.includes('Timeline'), 'ordinary words are still fine');
});
test('16. subgraphs are drawn as titled frames around their shapes', async () => {
  const src =
    'flowchart TD\nsubgraph one [Front desk]\n  A[Greet] --> B[Sign in]\n  subgraph in1 [Inner]\n    X --> Y\n  end\nend\nsubgraph Back office\n  C --> D\nend\nB --> C\none --> Z';
  const r = await dg(src);
  assert.deepEqual(r.n, ['Greet', 'Sign in', 'X', 'Y', 'C', 'D', 'Z']);
  await fresh(1600, 1600);
  await ev(`buildDiagram(${J(src)}, 'flow')`);
  const g = await ev(
    `(() => { const by = (t) => els().find(e => e.type === 'text' && e.text === t), fr = (t) => els().find(e => e.type === 'rect' && e.name === 'Group: ' + t), sh = (t) => byId(by(t).lab), inb = (a, b) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h, F = fr('Front desk'), I = fr('Inner'), K = fr('Back office');
      return { titles: ['Front desk', 'Inner', 'Back office'].map(t => !!by(t) && inb(by(t), fr(t))), in1: [inb(sh('Greet'), F), inb(sh('X'), I), inb(I, F), inb(sh('C'), K), inb(sh('D'), K)], out: [inb(sh('Z'), F), inb(sh('Z'), K), inb(sh('C'), F)], apart: F.y + F.h <= K.y || K.y + K.h <= F.y || F.x + F.w <= K.x || K.x + K.w <= F.x, behind: Math.max(...[F, I, K].map(f => els().indexOf(f))) < Math.min(...els().filter(e => e.fk || e.type === 'conn').map(e => els().indexOf(e))), toFrame: els().some(e => e.type === 'conn' && e.a.id === F.id), page: els().every(e => e.x >= -1 && e.y >= -1 && e.x + e.w <= 1601 && e.y + e.h <= 1601) }; })()`,
  );
  assert.deepEqual(g, {
    titles: [true, true, true],
    in1: [true, true, true, true, true],
    out: [false, false, false],
    apart: true,
    behind: true,
    toFrame: true,
    page: true,
  });
});
test('17. two people with the same name stay two people', async () => {
  const r = await dg('Name,Title,Manager\nAna Roy,Chief,\nSam Lee,Design,Ana Roy\nSam Lee,Sales,Ana Roy\nKim,Junior,Sam Lee', 'org');
  assert.deepEqual(r.n, ['Ana Roy\nChief', 'Sam Lee\nDesign', 'Sam Lee\nSales', 'Kim\nJunior']);
  assert.equal(r.e.length, 3);
  await fresh();
  await ev(
    `(buildDiagram('Name,Title,Manager\\nAna Roy,Chief,\\nSam Lee,Design,Ana Roy\\nSam Lee,Sales,Ana Roy\\nKim,Junior,Sam Lee', 'org'), 0)`,
  );
  assert.match(await toast(), /Sam Lee/, 'says which one it chose');
  const ids = await dg('ID;Name;Manager ID\n1;Ana;\n2;Sam;1\n3;Sam;1\n4;Kim;3', 'org');
  assert.deepEqual([ids.n.length, ids.e.length], [4, 3]);
  assert.equal(
    await ev(
      `(() => { const g = parseDiagram('ID;Name;Manager ID\\n1;Ana;\\n2;Sam;1\\n3;Sam;1\\n4;Kim;3', 'org'), kids = g.edges.filter(e => e[1] === g.nodes[3].key); return kids[0][0] === g.nodes[2].key; })()`,
    ),
    true,
  );
  assert.equal((await dg('Name,Manager\nSam,Sam', 'org')).e.length, 0, 'nobody is their own manager');
});
test('18. a mind map stays a mind map when a line has an arrow in it', async () => {
  const r = await dg('Plan\n  Sign-up -> trial\n  Email', 'mind');
  assert.deepEqual(
    [r.n, r.e],
    [
      ['Plan', 'Sign-up -> trial', 'Email'],
      ['Plan||Sign-up -> trial', 'Plan||Email'],
    ],
  );
  assert.deepEqual((await dg('Plan -> A\nPlan -> B', 'mind')).n, ['Plan', 'A', 'B'], 'arrows alone still work');
});
test('32. a diagram that is too big says what was left out', async () => {
  const big = (n) => ['flowchart TD', ...Array.from({ length: n }, (_, i) => `n${i} --> n${i + 1}`)].join('\n');
  await fresh();
  await ev(`(buildDiagram(${J(big(230))}, 'flow'), 0)`);
  assert.match(await toast(), /first 200 shapes.*31/);
  for (const t of [
    'Root\n' + Array.from({ length: 210 }, (_, i) => `  item ${i}`).join('\n'),
    'Name,Manager\n' + Array.from({ length: 211 }, (_, i) => `p${i},p0`).join('\n'),
  ])
    assert.deepEqual(await ev(`(g => [g.nodes.length, g.cut])(parseDiagram(${J(t)}, 'org'))`), [200, 11]);
});
test('33. diagrams can run upwards or right to left, and a shape can link to itself', async () => {
  const at = (dir) =>
    ev(
      `(loadDoc(newDoc(1000, 1000)), buildDiagram('flowchart ${dir}\\nA --> B', 'flow'), ['A', 'B'].map(t => byId(els().find(e => e.text === t).lab)).map(s => [Math.round(s.x), Math.round(s.y)]))`,
    );
  const [bt, rl, td] = [await at('BT'), await at('RL'), await at('TD')];
  assert.ok(bt[0][1] > bt[1][1], 'up');
  assert.ok(rl[0][0] > rl[1][0], 'right to left');
  assert.ok(td[0][1] < td[1][1], 'down');
  const loop = await ev(
    `(loadDoc(newDoc(1000, 1000)), buildDiagram('flowchart TD\\nA[Retry] -->|again| A\\nA --> B', 'flow'), (() => { const c = els().find(e => e.type === 'conn' && e.a.id === e.b.id), s = byId(c.a.id), g = connGeom(c); return { label: c.label, out: g.pts.some(q => q[0] > s.x + s.w + 5 || q[0] < s.x - 5 || q[1] < s.y - 5 || q[1] > s.y + s.h + 5), len: g.pts.length > 2, kept: sanDoc(clone(doc)).pages[0].els.some(e => e.type === 'conn' && e.a.id === e.b.id) }; })())`,
  );
  assert.deepEqual(loop, { label: 'again', out: true, len: true, kept: true });
});
test('34. deleting a shape takes its connectors with it, and older loose ones are pointed out', async () => {
  await fresh();
  await ev(`(buildDiagram('A -> B\\nB -> C', 'flow'), sel = [els().find(e => e.text === 'B').lab], delSel())`);
  assert.deepEqual(await ev('els().map(e => e.text || e.type)'), ['rect', 'A', 'rect', 'C']);
  assert.match(await toast(), /2 connectors/);
  await ev('undo()');
  assert.equal(await ev(`els().filter(e => e.type === 'conn').length`), 2);
  await ev(`(page().els = els().filter(e => e.text !== 'B' && e.id !== els().find(x => x.text === 'B').lab), done())`);
  assert.equal((await ev('checkDesign().map(x => x.msg)')).filter((m) => /isn.t there any more/.test(m)).length, 2);
});

// ---------- design tokens, business cards, templates ----------
test('27. design tokens: rgb(), hsl() and a last value with no semicolon', async () => {
  const t = (s) => ev(`parseTokens(${J(s)}).colors`);
  assert.deepEqual(
    await t(
      ':root { --red: rgb(200, 55, 30); --blue: rgb(37 99 235 / 50%); --green: hsl(120, 100%, 25%); --sky: hsl(0.5turn 100% 50%); --short: #abc; /* --old: #000000; */ --last: #0b6b53 }',
    ),
    [
      { n: 'red', c: '#c8371e' },
      { n: 'blue', c: '#2563eb' },
      { n: 'green', c: '#008000' },
      { n: 'sky', c: '#00ffff' },
      { n: 'short', c: '#aabbcc' },
      { n: 'last', c: '#0b6b53' },
    ],
  );
  assert.deepEqual(await t('--only: #123456'), [{ n: 'only', c: '#123456' }]);
  assert.deepEqual(await t('{"brand":{"$type":"color","$value":"hsl(0, 100%, 50%)"}}'), [{ n: 'brand', c: '#ff0000' }]);
});
test('28. design tokens: shared colours and shared names are both kept, in and out', async () => {
  const two = '--ink: #111111; --text: #111111; --ink: #222222; --ink: #222222;';
  assert.deepEqual(await ev(`parseTokens(${J(two)}).colors`), [
    { n: 'ink', c: '#111111' },
    { n: 'text', c: '#111111' },
    { n: 'ink', c: '#222222' },
  ]);
  await fresh();
  await ev(`(doc.ds.colors = parseTokens(${J(two)}).colors, 0)`);
  assert.deepEqual(
    Object.values(await ev('tokensJSON().colors')).map((c) => [c.name, c.$value]),
    [
      ['ink', '#111111'],
      ['text', '#111111'],
      ['ink', '#222222'],
    ],
  );
  assert.match(await ev('tokensCSS()'), /--ink: #111111;\n {2}--text: #111111;\n {2}--ink-2: #222222;/);
  await ev(`(els().push(mk('rect', { fill: '#222222', tk: { fill: 2 } })), sel = [els()[0].id], done())`);
  assert.equal(await p.locator('#insp .swd:first-of-type [data-tok]').count(), 3, 'and all three can be picked');
});
const LONG = {
  name: 'Wolfeschlegelsteinhausenbergerdorff Featherstonehaugh',
  title: 'Design lead',
  company: 'Northwind',
  phone: '+1 555 0100',
  email: 'wolfeschlegelsteinhausen.featherstonehaugh@northwind-studio.example.com',
  web: 'example.com',
  addr: '12 Harbour Street, Springfield',
  tag: '',
};
test('29. long names and emails shrink on a business card instead of breaking inside a word', async () => {
  for (const style of ['classic', 'centered', 'split', 'band', 'dark', 'vertical'])
    for (const qr of [true, false]) {
      const r = await ev(
        `(() => { loadDoc(newDoc(1050, 600, 300)); const v = '${style}' === 'vertical', P = buildCardFit(${J(LONG)}, '${style}', v ? 600 : 1050, v ? 1050 : 600, null, ${qr}, false); return { broken: P[0].els.filter(e => e.type === 'text' && e.name !== 'Initials' && textLayout(mctx, e).lines.some((l, i, a) => i && !/[ @]$/.test(a[i - 1].t) && !e.text.includes(a[i - 1].t + ' ') && !e.text.includes(a[i - 1].t + '\\n'))).map(e => e.text), pt: Math.min(...P[0].els.filter(e => e.type === 'text').map(e => e.size)) / 300 * 72, bad: cardProblems(P, v ? 600 : 1050, v ? 1050 : 600) }; })()`,
      );
      assert.deepEqual([style, qr, r.broken, r.bad], [style, qr, [], []]);
      assert.ok(r.pt >= 4.7, `${style}: ${r.pt} pt is still readable`);
    }
  // and when a spreadsheet fills in a team's cards
  await fresh();
  await ev(
    `(els().push(mk('text', { text: '{{Email}}\\nsecond line', w: 300, size: 40 })), bulkRows = { head: ['Email'], data: [['${LONG.email}']], shrink: true, images: new Map() }, bulkBuild())`,
  );
  await p.waitForFunction(() => window.__t('doc.pages.length') === 2);
  const b = await ev(
    '[splitsWord(doc.pages[1].els[0]), doc.pages[1].els[0].text, textLayout(mctx, doc.pages[1].els[0]).lines.map(l => l.t)]',
  );
  assert.equal(b[0], false);
  assert.ok(
    b[2].slice(0, -2).every((l) => /[@.]$/.test(l)),
    `breaks only after an @ or a dot: ${JSON.stringify(b)}`,
  );
});
// Every browser measures type a little differently, and a word that only just misses its line shows up in some and not in others.
// So the widths are stretched and squeezed here, which finds in one browser what would otherwise fail in another.
test('29. names and addresses stay whole however wide the browser draws its type', async () => {
  const r = await ev(`(() => {
    const real = CanvasRenderingContext2D.prototype.measureText,
      bad = [],
      check = (e, f, where) => {
        const l = textLayout(mctx, e).lines.map((x) => x.t);
        l.forEach((t, i) => {
          const before = l[i - 1];
          if (i && !/[@./_]$/.test(before) && !e.text.includes(before + ' ') && !e.text.includes(before + '\\n')) bad.push([f, where, 'cut', l]);
        });
        if (/@[^\\s]*-\\n/.test(e.text)) bad.push([f, where, 'broken after a hyphen', l]);
      };
    loadDoc(newDoc(1050, 600, 300));
    try {
      for (let i = 0; i <= 140; i++) {
        const f = 0.85 + i * 0.0025;
        CanvasRenderingContext2D.prototype.measureText = function (t) { return { width: real.call(this, t).width * f }; };
        for (const style of ['classic', 'centered', 'split', 'band', 'dark', 'vertical']) {
          const v = style === 'vertical', W = v ? 600 : 1050, H = v ? 1050 : 600;
          const P = buildCardFit(${J(LONG)}, style, W, H, null, i % 2 === 0, false);
          P[0].els.filter((e) => e.type === 'text' && e.name !== 'Initials').forEach((e) => check(e, f, style));
          if (f > 0.95 && f < 1.05 && cardProblems(P, W, H).length) bad.push([f, style, cardProblems(P, W, H)]);
        }
        const e = mk('text', { text: '${LONG.email}', w: 300, size: 16 });
        check(fitWords(e, 16), f, 'spreadsheet');
      }
    } finally {
      CanvasRenderingContext2D.prototype.measureText = real;
    }
    return bad.slice(0, 5);
  })()`);
  assert.deepEqual(r, []);
  assert.equal(
    await ev(`breakLong('Smith-Jones-Featherstonehaugh', (t) => t.length < 14)`),
    'Smith-Jones-\nFeatherstonehaugh',
    'a hyphen in a name is a fine place to break',
  );
});
test('30. the Dark card shows the address', async () => {
  const t = await ev(
    `(loadDoc(newDoc(1050, 600, 300)), buildCardFit(${J({ ...LONG, name: 'Ana Roy', email: 'a@b.co' })}, 'dark', 1050, 600, null, true, true).flatMap(q => q.els).filter(e => e.type === 'text').map(e => e.text))`,
  );
  assert.ok(t.some((x) => x.includes('12 Harbour Street')));
});
test('35. every template passes its own contrast check, at every shape of page', async () => {
  for (const [w, h, dpi] of [
    [1080, 1080, 96],
    [1920, 1080, 96],
    [1080, 1920, 96],
    [2550, 3300, 300],
  ])
    assert.deepEqual(
      await ev(
        `TPL.flatMap((t) => { loadDoc(newDoc(${w}, ${h}, ${dpi})); doc.pages[0] = materialize(t); render(); return checkDesign().filter(x => /contrast/.test(x.msg)).map(x => t.name + ': ' + x.msg); })`,
      ),
      [],
      `${w} × ${h}`,
    );
});
test('a new diagram sends its lines round the shapes in between', async () => {
  const src = 'flowchart TD\nA --> B\nB --> C\nC --> D\nA -- skip --> D';
  await ev(`(loadDoc(newDoc(1000, 1000)), buildDiagram(${J(src)}, 'flow'), 0)`);
  const r = await ev(`(() => {
    const box = Object.fromEntries(els().filter((e) => e.type !== 'conn' && e.type !== 'text').map((e) => [labelFor(e.id).text, aabb(e)])),
      c = els().filter((e) => e.type === 'conn').find((e) => e.a.id === nodeOf(els().find((x) => x.text === 'A')).id && e.b.id === nodeOf(els().find((x) => x.text === 'D')).id),
      { pts } = connGeom(c);
    return ['B', 'C'].map((k) => pts.slice(1).some((p, i) => Math.max(p[0], pts[i][0]) > box[k].l + 1 && Math.min(p[0], pts[i][0]) < box[k].r - 1 && Math.max(p[1], pts[i][1]) > box[k].t + 1 && Math.min(p[1], pts[i][1]) < box[k].b - 1));
  })()`);
  assert.deepEqual(r, [false, false]);
});
test('unfinished or hostile text neither breaks nor stalls the readers', async () => {
  for (const c of [
    "parseDiagram('graph TD\\nA@{')",
    "parseDiagram('graph TD\\nA@{'.repeat(4000))",
    "parseDiagram('graph TD\\n' + 'A['.repeat(9000))",
    "parseDiagram('graph TD\\nsubgraph')",
    "parseDiagram('graph TD\\nend\\nend')",
    "parseDiagram('graph')",
    "parseTokens('--'.repeat(100000))",
    "parseTokens('/*'.repeat(50000))",
    "blocksFromMarkdown('**a '.repeat(50000))",
    "blocksFromMarkdown('\\n'.repeat(200000))",
    "parseCSV('\"'.repeat(200000))",
    "mdEsc('*_'.repeat(50000))",
  ]) {
    const ms = await ev(`(() => { const t = performance.now(); ${c}; return performance.now() - t; })()`);
    assert.ok(ms < 1500, `${c}: ${Math.round(ms)} ms`);
  }
});
test('no errors', () => assert.deepEqual(p.errors, []));
