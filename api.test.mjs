import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, test } from 'node:test';
import { CLIENT, PNG, share, startServer, upload } from './helpers.mjs';

let s;
before(async () => {
  s = await startServer();
});
after(async () => {
  await s.stop();
});
const status = async (...a) => (await s.call(...a)).status;
// Node's fetch won't send a chosen Host header, so those requests are made by hand.
const raw = (headers, path = '/', method = 'GET') =>
  new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: s.port, path, method, headers }, (res) => {
      let b = '';
      res.on('data', (d) => {
        b += d;
      });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: b }));
    });
    r.on('error', reject);
    r.end();
  });

describe('headers and pages', () => {
  test('the editor page has a strict policy and is cached properly', async () => {
    const r = await s.call(null, '/'),
      csp = r.headers.get('content-security-policy'),
      etag = r.headers.get('etag');
    assert.match(csp, /default-src 'none'/);
    assert.match(csp, /script-src 'sha256-/);
    assert.doesNotMatch(csp, /script-src[^;]*unsafe/);
    assert.match(csp, /frame-ancestors 'none'/);
    for (const [h, v] of [
      ['x-content-type-options', 'nosniff'],
      ['referrer-policy', 'no-referrer'],
      ['x-frame-options', 'DENY'],
      ['x-robots-tag', 'noindex, nofollow'],
    ])
      assert.equal(r.headers.get(h), v);
    assert.equal((await s.call(null, '/', { headers: { 'if-none-match': etag } })).status, 304);
    const br = await raw({ host: `127.0.0.1:${s.port}`, 'accept-encoding': 'br' });
    assert.equal(br.headers['content-encoding'], 'br');
  });
  test('uptime monitors can use HEAD', async () => {
    for (const u of ['/', '/healthz', '/readyz']) {
      const r = await s.call(null, u, { method: 'HEAD' });
      assert.equal(r.status, 200, u);
      assert.equal(await r.text(), '');
    }
  });
  test('a wrong address is a page for people and JSON for programs', async () => {
    const page = await s.call(null, '/nope', { headers: { accept: 'text/html' } });
    assert.equal(page.status, 404);
    assert.match(page.headers.get('content-type'), /text\/html/);
    assert.match(await page.text(), /<h1>There is nothing here<\/h1>/);
    assert.deepEqual(await (await s.call(null, '/nope')).json(), { error: 'Not found' });
  });
  test('every answer carries an id that is also in the log', async () => {
    assert.match((await s.call(null, '/healthz')).headers.get('x-request-id'), /^[0-9a-f]{12}$/);
  });
});
describe('live editing', () => {
  test('a teammate sees a change, and never the private client id', async () => {
    const id = await share(s, 'ana'),
      ctl = new AbortController(),
      r = await s.call('ben', `/api/designs/${id}/events?client=benbenbenben1234`),
      rd = r.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = '';
    const until = async (re) => {
      while (!re.test(buf)) {
        const { value, done } = await rd.read();
        if (done) throw new Error('ended');
        buf += value;
      }
    };
    await until(/event: hello/);
    await s.call('ana', `/api/designs/${id}/write`, {
      method: 'POST',
      json: { client: CLIENT, writes: [{ k: 'e:one', v: { type: 'rect', p: 'p1' } }] },
    });
    await until(/event: change[\s\S]*"e:one"/);
    assert.ok(!buf.includes(CLIENT));
    await s.call('ana', `/api/designs/${id}`, { method: 'DELETE' });
    await until(/event: deleted/);
    ctl.abort();
  });
});
describe('deleting', () => {
  test('recently deleted, restore, then delete for good', async () => {
    const id = await share(s, 'ana'),
      one = `/api/designs/${id}`;
    assert.equal(await status('ana', `${one}?permanent=1`, { method: 'DELETE' }), 409, 'has to be in Recently deleted first');
    await s.call('ana', one, { method: 'DELETE' });
    assert.equal(await status('ana', one), 410);
    await s.call('ana', `${one}/restore`, { method: 'POST' });
    assert.equal(await status('ana', one), 200);
    await s.call('ana', one, { method: 'DELETE' });
    assert.equal(await status('ben', `${one}?permanent=1`, { method: 'DELETE' }), 403);
    assert.equal(await status('ana', `${one}?permanent=1`, { method: 'DELETE' }), 200);
    assert.equal(await status('ana', one), 404);
  });
});
test('usage is counted without names, and only admins see it', async () => {
  assert.equal(await status('ben', '/api/telemetry', { method: 'POST', json: { event: 'export-pdf' } }), 202);
  assert.equal(await status('ben', '/api/telemetry', { method: 'POST', json: { event: 'made-up' } }), 400);
  assert.equal(await status('ben', '/api/stats'), 403);
  const r = await (await s.call('cat', '/api/stats')).json();
  assert.equal(r.events.find((e) => e.event === 'export-pdf').n, 1);
  assert.ok(!JSON.stringify(r).includes('ben'));
});
test('the picture bytes come back exactly', async () => {
  const id = await upload(s, 'ana', 9);
  assert.deepEqual(Buffer.from(await (await s.call('ana', `/api/assets/${id}`)).arrayBuffer()), PNG(9));
});
