// Starts a real team server on a free port with its own database, and talks to it the way the editor does.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SERVER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'server', 'draftboard-server.mjs');
export const TOKENS = { ana: 'ana-token-ana-token-ana-token', ben: 'ben-token-ben-token-ben-token', cat: 'cat-token-cat-token-cat-token' };
export const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'draftboard-test-'));
const freePort = () =>
  new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

export async function startServer(env = {}, dir = tempDir()) {
  const port = await freePort();
  const data = path.join(dir, 'draftboard.db');
  const child = spawn(process.execPath, ['--no-warnings', SERVER], {
    env: {
      PATH: process.env.PATH,
      PORT: String(port),
      DRAFTBOARD_DATA: data,
      DRAFTBOARD_TOKENS: Object.entries(TOKENS)
        .map((e) => e.join(':'))
        .join(','),
      DRAFTBOARD_ADMINS: 'cat',
      ...env,
    },
  });
  let out = '';
  const exited = new Promise((resolve) => child.on('exit', (code) => resolve(code)));
  await new Promise((resolve) => {
    const see = (d) => {
      out += d;
      if (/sign-in: /.test(out)) resolve();
    };
    child.stdout.on('data', see);
    child.stderr.on('data', see);
    exited.then(resolve);
  });
  const base = `http://127.0.0.1:${port}`;
  const call = (who, url, { method = 'GET', json, body, headers = {} } = {}) =>
    fetch(base + url, {
      method,
      body: json !== undefined ? JSON.stringify(json) : body,
      headers: {
        ...(who ? { authorization: `Bearer ${TOKENS[who] || who}` } : {}),
        'x-draftboard': '1',
        ...(json !== undefined ? { 'content-type': 'application/json' } : {}),
        ...headers,
      },
    });
  return {
    base,
    port,
    data,
    dir,
    call,
    exited,
    log: () => out,
    async stop() {
      child.kill('SIGTERM');
      return exited;
    },
  };
}
export const PNG = (fill = 1) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(400, fill)]);
export const design = (extra = {}) => ({
  keys: { meta: { name: 'Plan', w: 100, h: 100, pages: ['p1'] }, 'p:p1': { bg: '#ffffff', order: [] }, ...extra },
});
export async function share(s, who, extra) {
  const r = await s.call(who, '/api/designs', { method: 'POST', json: design(extra) });
  if (r.status !== 201) throw new Error(`share: ${r.status} ${await r.text()}`);
  return (await r.json()).id;
}
export async function upload(s, who, fill) {
  return (await (await s.call(who, '/api/assets', { method: 'POST', body: PNG(fill) })).json()).id;
}
export const CLIENT = 'abcdef1234567890';
