// The calculations inside the editor, checked one at a time.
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

test('QR codes: size, finder patterns and the timing line follow the standard', async () => {
  const q = await ev(
    `(() => { const r = QR.encode('https://example.com', 'M'); return { n: r.n, v: r.v, rows: r.M.map(x => x.join('')) }; })()`,
  );
  assert.deepEqual([q.v, q.n], [2, 25]);
  for (const [x, y] of [
    [0, 0],
    [18, 0],
    [0, 18],
  ])
    assert.deepEqual(
      [0, 1, 2, 3, 4, 5, 6].map((i) => q.rows[y + i].slice(x, x + 7)),
      ['1111111', '1000001', '1011101', '1011101', '1011101', '1000001', '1111111'],
    );
  assert.equal(q.rows[6].slice(8, 17), '101010101');
  assert.equal(await ev(`QR.encode('x'.repeat(3000), 'H')`), null, 'too long is refused');
});
test('contrast ratios match WCAG', async () => {
  assert.equal(await ev(`cratio('#000000', '#ffffff')`), 21);
  assert.equal((await ev(`cratio('#767676', '#ffffff')`)).toFixed(2), '4.54');
});
test('spreadsheets: quotes, commas, tabs and line ends', async () => {
  assert.deepEqual(await ev(`parseCSV('a,"b, ""c""",d\\r\\n1\\t2\\t3\\n\\n')`), [
    ['a', 'b, "c"', 'd'],
    ['1', '2', '3'],
  ]);
});
test('diagrams from text', async () => {
  const g = await ev(
    `(() => { const g = parseDiagram('Start -> In stock?\\nIn stock? -yes-> Ship'); return [g.nodes.map(n => n.kind), g.edges.map(e => e[2])]; })()`,
  );
  assert.deepEqual(g, [
    ['process', 'decision', 'process'],
    ['', 'yes'],
  ]);
  assert.equal(await ev(`parseDiagram('flowchart LR\\n A[One] -->|go| B((Two))').dir`), 'LR');
  // a long chain with shortcuts is laid out at once, not in exponential time
  assert.ok(
    (await ev(
      `(() => { const n = [], e = []; for (let i = 0; i < 90; i++) { n.push({ id: 'a' + i, w: 1, h: 1 }, { id: 'b' + i, w: 1, h: 1 }); if (i) e.push(['a' + (i - 1), 'a' + i], ['a' + (i - 1), 'b' + i], ['b' + i, 'a' + i]); } const t = performance.now(); layoutGraph(n, e, 'TB'); return performance.now() - t; })()`,
    )) < 500,
  );
});
test('zip files can be read back, byte for byte', async () => {
  assert.deepEqual(
    await ev(
      `(async () => { const z = await readZip(await makeZip([{ name: 'é.txt', data: new TextEncoder().encode('héllo') }, { name: 'b.bin', data: new Uint8Array([0, 255, 3]) }]).arrayBuffer()); return [z.names(), await z.text('é.txt'), [...await z.bytes('b.bin')]]; })()`,
    ),
    [['é.txt', 'b.bin'], 'héllo', [0, 255, 3]],
  );
});
// Area of the result, measured from pixels, against the area worked out by hand. Browsers soften curved edges a little
// differently, so it allows 1 %.
const area = (kind, shapes) =>
  ev(
    `(() => { loadDoc(newDoc(800, 800)); const S = ${shapes}; els().push(...S); sel = S.map(e => e.id); done(); combineSel('${kind}'); const e = els()[els().length - 1], c = pageCanvas({ ...page(), els: [{ ...e, fill: '#000000', sw: 0 }] }, 1, { transparent: true }), d = c.getContext('2d').getImageData(0, 0, 800, 800).data; let a = 0; for (let i = 3; i < d.length; i += 4) a += d[i] / 255; return { a, n: els().length, nodes: (e.nodes || []).length, type: e.type }; })()`,
  );
const near = (got, want, what) => assert.ok(Math.abs(got - want) < Math.max(12, want * 0.01), `${what}: ${got} should be about ${want}`);
test('combining shapes gives the right areas, and keeps curves as curves', async () => {
  const sq = `[mk('rect', { x: 100, y: 100, w: 200, h: 200 }), mk('rect', { x: 200, y: 200, w: 200, h: 200 })]`;
  for (const [k, want] of [
    ['unite', 70000],
    ['subtract', 30000],
    ['intersect', 10000],
    ['exclude', 60000],
  ])
    near((await area(k, sq)).a, want, k);
  const R = 100,
    lens = 2 * R * R * Math.acos(0.5) - 0.5 * R * Math.sqrt(4 * R * R - R * R),
    full = Math.PI * R * R,
    two = `[mk('ellipse', { x: 100, y: 100, w: 200, h: 200 }), mk('ellipse', { x: 200, y: 100, w: 200, h: 200 })]`;
  for (const [k, want] of [
    ['unite', 2 * full - lens],
    ['subtract', full - lens],
    ['intersect', lens],
    ['exclude', 2 * full - 2 * lens],
  ]) {
    const r = await area(k, two);
    near(r.a, want, 'circles, ' + k);
    assert.ok(r.nodes <= 14, `${k}: ${r.nodes} points, so curves were kept`);
  }
});
test('combining copes with shared edges, identical shapes, holes, rotation and three at once', async () => {
  near(
    (await area('unite', `[mk('rect', { x: 100, y: 100, w: 100, h: 100 }), mk('rect', { x: 200, y: 100, w: 100, h: 100 })]`)).a,
    20000,
    'side by side',
  );
  const same = `[mk('rect', { x: 100, y: 100, w: 100, h: 100 }), mk('rect', { x: 100, y: 100, w: 100, h: 100 })]`;
  near((await area('unite', same)).a, 10000, 'identical');
  assert.equal((await area('subtract', same)).n, 2, 'nothing left: both shapes stay');
  near(
    (await area('subtract', `[mk('rect', { x: 100, y: 100, w: 300, h: 300 }), mk('rect', { x: 200, y: 200, w: 100, h: 100 })]`)).a,
    80000,
    'a hole',
  );
  near(
    (await area('intersect', `[mk('rect', { x: 100, y: 100, w: 200, h: 200 }), mk('rect', { x: 100, y: 100, w: 200, h: 200, rot: 45 })]`))
      .a,
    8 * 100 * 100 * (Math.SQRT2 - 1),
    'an octagon',
  );
  near((await area('unite', `[0, 1, 2].map(i => mk('rect', { x: 100 + i * 50, y: 100 + i * 50, w: 100, h: 100 }))`)).a, 25000, 'three');
  assert.equal(
    (await area('intersect', `[mk('rect', { x: 0, y: 0, w: 50, h: 50 }), mk('rect', { x: 300, y: 300, w: 50, h: 50 })]`)).n,
    2,
    'no overlap: nothing changes',
  );
  assert.ok(
    (
      await area(
        'exclude',
        `[...Array(2)].map((_, i) => mk('vec', { ...libShape('cloud'), closed: true, x: 100 + i * 80, y: 100, w: 300, h: 260 }))`,
      )
    ).nodes > 8,
  );
});
test('no errors', () => assert.deepEqual(p.errors, []));
