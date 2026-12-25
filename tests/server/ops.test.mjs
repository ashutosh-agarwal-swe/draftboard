// Backups, restores, erasing a person's data, limits, alerts, metrics and start-up checks.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { CLIENT, SERVER, share, startServer, tempDir, upload } from './helpers.mjs';

const cli = (...a) => spawnSync(process.execPath, ['--no-warnings', SERVER, ...a], { encoding: 'utf8', env: { PATH: process.env.PATH } });
const wait = async (fn, ms = 8000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 50));
  }
};

test('restore drill: back up a running server, lose everything, restore, and get every byte back', async () => {
  const dir = tempDir(),
    backups = path.join(dir, 'backups');
  let s = await startServer({}, dir);
  const blob = await upload(s, 'ana', 3),
    id = await share(s, 'ana', { 'a:pic': { blob, w: 1, h: 1 }, 'e:t': { type: 'text', text: 'Ünïcödé 🎉', p: 'p1' } });
  await s.call('ana', `/api/designs/${id}/versions`, { method: 'POST', json: { label: 'before launch' } });
  await s.call('ana', `/api/designs/${id}/access`, {
    method: 'PUT',
    json: { general: 'none', members: [{ user: 'ben', role: 'viewer' }] },
  });
  const before = await (await s.call('ana', `/api/designs/${id}`)).json();
  const b = cli('backup', s.data, backups);
  assert.equal(b.status, 0, b.stderr);
  const file = path.join(backups, fs.readdirSync(backups)[0]);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600, 'only the server account can read a backup');
  assert.equal(cli('verify', file).status, 0);
  // changes after the backup are what a restore loses
  await s.call('ana', `/api/designs/${id}/write`, {
    method: 'POST',
    json: { client: CLIENT, writes: [{ k: 'e:late', v: { type: 'rect', p: 'p1' } }] },
  });
  assert.match(cli('restore', file, s.data).stderr, /in use/, 'refuses while the server is running');
  await s.stop();
  for (const x of ['', '-wal', '-shm']) fs.rmSync(s.data + x, { force: true });
  const r = cli('restore', file, s.data);
  assert.equal(r.status, 0, r.stderr);
  s = await startServer({}, dir);
  assert.deepEqual(await (await s.call('ana', `/api/designs/${id}`)).json(), before);
  assert.equal((await s.call('ana', `/api/assets/${blob}`)).status, 200);
  assert.equal((await (await s.call('ana', `/api/designs/${id}/versions`)).json()).versions[0].label, 'before launch');
  assert.equal((await (await s.call('ben', `/api/designs/${id}`)).json()).role, 'viewer', 'access settings come back too');
  await s.stop();
  assert.match(cli('restore', file, s.data).stdout, /kept at/, 'the replaced database is kept');
});
test('a damaged backup is caught, and never put in place', () => {
  const dir = tempDir(),
    bad = path.join(dir, 'bad.db'),
    live = path.join(dir, 'live.db');
  fs.writeFileSync(live, 'untouched');
  fs.writeFileSync(bad, 'not a database');
  assert.equal(cli('verify', bad).status, 1);
  assert.equal(cli('restore', bad, live).status, 1);
  assert.equal(fs.readFileSync(live, 'utf8'), 'untouched');
});
test('the server backs itself up, keeps the newest, and reports it', async () => {
  const dir = tempDir(),
    folder = path.join(dir, 'b');
  fs.mkdirSync(folder);
  for (let i = 1; i < 5; i++) {
    const f = path.join(folder, `draftboard-backup-2020-01-0${i}T00-00-00-000Z.db`);
    fs.writeFileSync(f, '');
    fs.utimesSync(f, 1, 1);
  }
  const s = await startServer({ DRAFTBOARD_BACKUP_DIR: folder, DRAFTBOARD_BACKUP_KEEP: '3' }, dir);
  await wait(() =>
    fs.readdirSync(folder).some((f) => /backup-2[1-9]|backup-20[2-9][1-9]/.test(f) && !f.endsWith('.partial') && !f.includes('2020')),
  );
  await wait(() => fs.readdirSync(folder).length === 3);
  await wait(async () => (await (await s.call('cat', '/api/stats')).json()).lastBackup);
  await s.stop();
});
test('a person can take a copy of their data, then erase it', async () => {
  const s = await startServer(),
    mine = await share(s, 'ana'),
    bens = await share(s, 'ben', {
      'c:n1': {
        t: 'Nice',
        by: 'ana',
        at: 1,
        x: 0,
        y: 0,
        p: 'p1',
        rep: [
          { t: 'Agreed', by: 'ana', at: 2 },
          { t: 'Thanks', by: 'ben', at: 3 },
        ],
      },
    });
  await s.call('ana', `/api/designs/${bens}/versions`, { method: 'POST', json: { label: 'v' } });
  await upload(s, 'ana', 5);
  const copy = await (await s.call('ana', '/api/me/export')).json();
  assert.equal(copy.designs[0].id, mine);
  assert.equal(copy.versionsISaved.length, 1);
  assert.equal((await s.call('ana', '/api/me', { method: 'DELETE', json: { confirm: 'yes' } })).status, 400);
  assert.equal((await s.call('ana', '/api/me', { method: 'DELETE', json: { confirm: 'ana' } })).status, 200);
  assert.equal((await s.call('cat', `/api/designs/${mine}`)).status, 404);
  const left = await (await s.call('ben', `/api/designs/${bens}`)).json();
  assert.equal(left.keys['c:n1'].v.by, 'Former user');
  assert.equal(left.keys['c:n1'].v.rep[1].by, 'ben');
  await s.stop();
  const db = new DatabaseSync(s.data);
  for (const t of ['designs', 'keys', 'assets', 'members', 'snapshots', 'templates', 'brand', 'asset_uploaders'])
    assert.ok(
      !JSON.stringify(db.prepare(`SELECT * FROM ${t}`).all()).includes('"ana"') &&
        !JSON.stringify(db.prepare(`SELECT * FROM ${t}`).all()).includes('\\"ana\\"'),
      `no trace of the name in ${t}`,
    );
  db.close();
});
test('limits hold, and going under them is always possible', async () => {
  const dir = tempDir();
  let s = await startServer({}, dir);
  const id = await share(s, 'ana', Object.fromEntries([1, 2, 3].map((i) => [`e:big${i}`, { t: 'x'.repeat(480000) }])));
  await s.stop();
  s = await startServer({ DRAFTBOARD_MAX_DESIGN_MB: '1' }, dir);
  const write = async (k, v) =>
    (await s.call('ana', `/api/designs/${id}/write`, { method: 'POST', json: { client: CLIENT, writes: [{ k, v }] } })).status;
  assert.equal(await write('e:more', { t: 'x' }), 507);
  assert.equal(await write('e:big1', null), 200, 'deleting from a design that is over the limit works');
  await s.stop();
});
test('editor errors are recorded without what was in the design', async () => {
  const s = await startServer({ DRAFTBOARD_LOG: 'json' });
  await s.call('ana', '/api/telemetry', {
    method: 'POST',
    json: { error: 'x is undefined\nfake log line', at: 'data:image/png;base64,SECRET', ua: 'Test' },
  });
  await wait(() => /editor error/.test(s.log()));
  assert.ok(!s.log().includes('SECRET'));
  assert.ok(!/^fake log line/m.test(s.log()));
  await s.stop();
  const off = await startServer({ DRAFTBOARD_TELEMETRY: '0' });
  assert.deepEqual(await (await off.call('ana', '/api/telemetry', { method: 'POST', json: { event: 'start' } })).json(), { ok: false });
  await off.stop();
});
test('it stops cleanly, and an older database opens and gains the new indexes', async () => {
  const dir = tempDir();
  let s = await startServer({}, dir);
  const blob = await upload(s, 'ana', 6),
    id = await share(s, 'ana', { 'a:p': { blob, w: 1, h: 1 } });
  await s.call('ana', `/api/designs/${id}/versions`, { method: 'POST', json: {} });
  assert.equal(await s.stop(), 0);
  const db = new DatabaseSync(s.data);
  db.exec('DROP TABLE snapshot_assets; DROP INDEX keys_blob; DROP TABLE usage;');
  db.close();
  s = await startServer({}, dir);
  assert.equal((await s.call('ben', `/api/assets/${blob}`)).status, 200);
  await s.stop();
  const d = new DatabaseSync(s.data);
  assert.equal(d.prepare('SELECT COUNT(*) AS n FROM snapshot_assets').get().n, 1);
  assert.match(
    JSON.stringify(
      d.prepare(`EXPLAIN QUERY PLAN SELECT 1 FROM keys k WHERE k.k >= 'a:' AND k.k < 'a;' AND json_extract(k.v, '$.blob') = 'x'`).all(),
    ),
    /keys_blob/,
  );
  d.close();
});
