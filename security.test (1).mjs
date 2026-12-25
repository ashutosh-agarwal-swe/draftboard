// Attacks on the team server: signing in, access to designs, other websites, hostile input, guessing, unsafe settings.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import http from 'node:http';
import { after, before, describe, test } from 'node:test';
import { SERVER, tempDir, CLIENT, TOKENS, design, share, startServer, upload } from './helpers.mjs';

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
const wait = async (fn, ms = 8000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 50));
  }
};

describe('sign-in is needed everywhere', () => {
  const X = 'a'.repeat(20),
    H = 'a'.repeat(64);
  const routes = [
    ['GET', '/api/health'],
    ['GET', '/api/stats'],
    ['POST', '/api/telemetry'],
    ['GET', '/api/me'],
    ['GET', '/api/me/export'],
    ['DELETE', '/api/me'],
    ['GET', '/api/designs'],
    ['GET', '/api/designs?trash=1'],
    ['POST', '/api/designs'],
    ['GET', `/api/designs/${X}`],
    ['DELETE', `/api/designs/${X}`],
    ['DELETE', `/api/designs/${X}?permanent=1`],
    ['POST', `/api/designs/${X}/write`],
    ['POST', `/api/designs/${X}/presence`],
    ['PUT', `/api/designs/${X}/thumb`],
    ['POST', `/api/designs/${X}/restore`],
    ['GET', `/api/designs/${X}/access`],
    ['PUT', `/api/designs/${X}/access`],
    ['GET', `/api/designs/${X}/events?client=${CLIENT}`],
    ['GET', `/api/designs/${X}/versions`],
    ['POST', `/api/designs/${X}/versions`],
    ['GET', `/api/designs/${X}/versions/${X}`],
    ['GET', '/api/templates'],
    ['POST', '/api/templates'],
    ['GET', `/api/templates/${X}`],
    ['DELETE', `/api/templates/${X}`],
    ['GET', '/api/brand'],
    ['PUT', '/api/brand'],
    ['POST', '/api/assets'],
    ['GET', `/api/assets/${H}`],
    ['GET', '/api/no-such-route'],
  ];
  for (const [method, url] of routes) {
    test(`${method} ${url.replace(X, ':id').replace(X, ':vid').replace(H, ':hash')}`, async () => {
      for (const who of [null, 'x'.repeat(30)])
        assert.ok([401, 429].includes(await status(who, url, { method })), 'refused without a valid token');
    });
  }
  test('only these addresses answer without signing in, and they reveal nothing', async () => {
    assert.deepEqual(await (await s.call(null, '/healthz')).json(), { ok: true });
    assert.deepEqual(await (await s.call(null, '/readyz')).json(), { ok: true });
    assert.equal(await status(null, '/'), 200);
    assert.match(await (await s.call(null, '/robots.txt')).text(), /Disallow: \//);
    assert.equal(await status(null, '/metrics'), 404, 'metrics are off unless a token is set');
    for (const p of [
      '/data/draftboard.db',
      '/server/draftboard-server.mjs',
      '/.env',
      '/..%2f..%2fetc/passwd',
      '/fonts/../server/draftboard-server.mjs',
    ])
      assert.equal(await status(null, p), 404, p);
  });
});
describe('who can open a design', () => {
  test('private designs are hidden from everyone else, in every way', async () => {
    const id = await share(s, 'ana');
    assert.equal(await status('ben', `/api/designs/${id}`), 200, 'open to the team by default');
    assert.equal(await status('ana', `/api/designs/${id}/access`, { method: 'PUT', json: { general: 'none', members: [] } }), 200);
    for (const [m, u, json] of [
      ['GET', ''],
      ['GET', '/access'],
      ['GET', '/versions'],
      ['GET', `/events?client=${CLIENT}`],
      ['POST', '/write', { client: CLIENT, writes: [{ k: 'meta', v: { name: 'x' } }] }],
      ['DELETE', ''],
      ['POST', '/restore', {}],
      ['POST', '/versions', {}],
    ])
      assert.equal(await status('ben', `/api/designs/${id}${u}`, { method: m, json }), 404, `${m} ${u}`);
    assert.ok(!(await (await s.call('ben', '/api/designs')).json()).designs.some((d) => d.id === id));
    assert.equal(await status('cat', `/api/designs/${id}`), 200, 'an admin can');
  });
  test('viewers can look but not change', async () => {
    const id = await share(s, 'ana');
    await s.call('ana', `/api/designs/${id}/access`, {
      method: 'PUT',
      json: { general: 'none', members: [{ user: 'ben', role: 'viewer' }] },
    });
    assert.equal(await status('ben', `/api/designs/${id}`), 200);
    assert.equal(
      await status('ben', `/api/designs/${id}/write`, {
        method: 'POST',
        json: { client: CLIENT, writes: [{ k: 'meta', v: { name: 'x' } }] },
      }),
      403,
    );
    assert.equal(await status('ben', `/api/designs/${id}`, { method: 'DELETE' }), 403);
    const a = await (await s.call('ben', `/api/designs/${id}/access`)).json();
    assert.deepEqual([a.users, a.admins], [[], []], 'the team list is only for people who manage access');
  });
  test('an image is only for people who can open something that uses it', async () => {
    const blob = await upload(s, 'ana', 7),
      id = await share(s, 'ana', { 'a:pic': { blob, w: 1, h: 1 } });
    assert.equal(await status('ben', `/api/assets/${blob}`), 200);
    await s.call('ana', `/api/designs/${id}/access`, { method: 'PUT', json: { general: 'none', members: [] } });
    assert.equal(await status('ben', `/api/assets/${blob}`), 404);
    assert.equal(
      await status('ben', '/api/designs', { method: 'POST', json: design({ 'a:steal': { blob, w: 1, h: 1 } }) }),
      400,
      "can't be pulled into their own design either",
    );
    assert.equal(await status('ana', `/api/assets/${blob}`), 200);
  });
  test('an image that only an old version uses stays readable to people who can open the design', async () => {
    const blob = await upload(s, 'ana', 8),
      id = await share(s, 'ana', { 'a:pic': { blob, w: 1, h: 1 } });
    await s.call('ana', `/api/designs/${id}/versions`, { method: 'POST', json: { label: 'with picture' } });
    await s.call('ana', `/api/designs/${id}/write`, { method: 'POST', json: { client: CLIENT, writes: [{ k: 'a:pic', v: null }] } });
    assert.equal(await status('ben', `/api/assets/${blob}`), 200);
    await s.call('ana', `/api/designs/${id}/access`, { method: 'PUT', json: { general: 'none', members: [] } });
    assert.equal(await status('ben', `/api/assets/${blob}`), 404);
  });
});
describe('requests from other websites', () => {
  test('changes need the editor header and the same origin', async () => {
    const auth = { authorization: `Bearer ${TOKENS.ana}`, 'content-type': 'application/json' };
    assert.equal((await fetch(`${s.base}/api/designs`, { method: 'POST', headers: auth, body: '{}' })).status, 403);
    assert.equal(await status('ana', '/api/designs', { method: 'POST', json: design(), headers: { origin: 'https://evil.example' } }), 403);
  });
  test('unknown host names are refused (DNS rebinding)', async () => {
    assert.equal((await raw({ host: 'evil.example' })).status, 421);
  });
  test('nothing allows another site to read answers', async () => {
    assert.equal(
      (await s.call('ana', '/api/designs', { headers: { origin: 'https://evil.example' } })).headers.get('access-control-allow-origin'),
      null,
    );
  });
});
describe('hostile input', () => {
  test('files are checked by their bytes', async () => {
    assert.equal(
      await status('ana', '/api/assets', {
        method: 'POST',
        body: '<html><script>alert(1)</script>',
        headers: { 'content-type': 'image/png' },
      }),
      415,
    );
    const id = (
        await (
          await s.call('ana', '/api/assets', {
            method: 'POST',
            body: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
          })
        ).json()
      ).id,
      r = await s.call('ana', `/api/assets/${id}`);
    assert.equal(r.headers.get('content-disposition'), 'attachment');
    assert.match(r.headers.get('content-security-policy'), /sandbox/);
  });
  test('bad shapes, keys and sizes are refused', async () => {
    const id = await share(s, 'ana'),
      w = (writes) => status('ana', `/api/designs/${id}/write`, { method: 'POST', json: { client: CLIENT, writes } });
    assert.equal(await w([{ k: '__proto__', v: {} }]), 400);
    assert.equal(await w([{ k: 'meta', v: null }]), 400);
    assert.equal(await w([{ k: 'e:x', v: [1] }]), 400);
    assert.equal(await w([]), 400);
    let deep = {};
    for (let i = 0; i < 40; i++) deep = { a: deep };
    assert.equal(await w([{ k: 'e:x', v: deep }]), 400);
    assert.equal(await w([{ k: 'e:x', v: { t: 'x'.repeat(600000) } }]), 400);
    assert.equal(
      await status('ana', '/api/designs', { method: 'POST', body: '{"keys":', headers: { 'content-type': 'application/json' } }),
      400,
    );
    assert.equal(await status('ana', "/api/designs/' OR 1=1 --"), 404);
  });
  test('a design name full of markup comes back as plain data', async () => {
    const name = '"><img src=x onerror=alert(1)>',
      r = await s.call('ana', '/api/designs', { method: 'POST', json: { keys: { meta: { name } } } }),
      { id } = await r.json();
    const got = (await (await s.call('ana', '/api/designs')).json()).designs.find((d) => d.id === id);
    assert.equal(got.name, name);
  });
});
test('guessing tokens is slowed down, raises an alert, and never locks out the real person', async () => {
  const got = [],
    hook = http.createServer((q, r) => {
      let b = '';
      q.on('data', (d) => {
        b += d;
      });
      q.on('end', () => {
        got.push(JSON.parse(b).text);
        r.end('ok');
      });
    });
  await new Promise((r) => hook.listen(0, '127.0.0.1', r));
  const s = await startServer({ DRAFTBOARD_ALERT_WEBHOOK: `http://127.0.0.1:${hook.address().port}/`, DRAFTBOARD_LOG: 'json' }),
    codes = [];
  for (let i = 0; i < 60; i++) codes.push((await s.call('wrong-token-wrong-token-' + i, '/api/designs')).status);
  assert.ok(codes.includes(429));
  assert.equal((await s.call('ana', '/api/designs')).status, 200);
  await wait(() => got.length);
  assert.equal(got.length, 1, 'one alert, not one per try');
  assert.match(got[0], /guessing tokens/);
  assert.ok(!s.log().includes('wrong-token'), 'tokens never reach the log');
  for (const l of s.log().trim().split('\n').slice(1)) JSON.parse(l);
  await s.stop();
  hook.close();
});
test('metrics need their own token and hold no names', async () => {
  const M = 'metrics-token-metrics-token-1',
    s = await startServer({ DRAFTBOARD_METRICS_TOKEN: M });
  await share(s, 'ana');
  assert.equal((await s.call('ana', '/metrics')).status, 401);
  const t = await (await s.call(M, '/metrics')).text();
  assert.match(t, /draftboard_requests_total\{route="POST \/api\/designs",status="201"\} 1/);
  assert.match(t, /draftboard_request_seconds_bucket/);
  assert.ok(!t.includes('ana'));
  await s.stop();
});
test('it refuses to start when a setting is unsafe', () => {
  const run = (env) =>
      spawnSync(process.execPath, ['--no-warnings', SERVER], {
        encoding: 'utf8',
        timeout: 5000,
        env: { PATH: process.env.PATH, DRAFTBOARD_DATA: path.join(tempDir(), 'd.db'), ...env },
      }),
    T = 'x'.repeat(24);
  for (const [env, why] of [
    [{}, /set DRAFTBOARD_TOKENS/],
    [{ DRAFTBOARD_TOKEN: 'short' }, /24 characters/],
    [{ DRAFTBOARD_TOKENS: `a: ${'x'.repeat(23)}` }, /24 characters/],
    [{ DRAFTBOARD_TOKEN: T, DRAFTBOARD_MAX_IMAGE_MB: '15MB' }, /plain number/],
    [{ DRAFTBOARD_USER_HEADER: 'X-User', HOST: '0.0.0.0' }, /only safe/],
    [{ DRAFTBOARD_TOKEN: T, DRAFTBOARD_ALERT_WEBHOOK: 'http://hooks.example/x' }, /https/],
    [{ DRAFTBOARD_TOKEN: T, DRAFTBOARD_METRICS_TOKEN: 'short' }, /24 characters/],
    [{ DRAFTBOARD_INSECURE_NO_AUTH: '1', HOST: '0.0.0.0' }, /Refusing/],
  ]) {
    const r = run(env);
    assert.equal(r.status, 1, JSON.stringify(env));
    assert.match(r.stderr, why);
  }
});
