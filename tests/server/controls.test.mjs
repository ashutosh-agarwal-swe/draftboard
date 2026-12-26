// The controls that auditors and privacy law ask about: the security log, sign-ins that end, encrypted backups, access reviews,
// and people's requests about their own data.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { SERVER, TOKENS, share, startServer, tempDir, upload } from './helpers.mjs';

const cli = (env, ...a) =>
  spawnSync(process.execPath, ['--no-warnings', SERVER, ...a], { encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });
const auditDir = (s) => path.join(path.dirname(s.data), 'audit');
const auditFile = (dir) =>
  path.join(
    dir,
    fs.readdirSync(dir).find((f) => f.startsWith('audit-')),
  );
const entries = (s) =>
  fs
    .readFileSync(auditFile(auditDir(s)), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));
const KEY = 'a-long-backup-key-for-the-tests';
const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

test('the security log says who did what, without designs, tokens or full addresses', async () => {
  const s = await startServer({ DRAFTBOARD_LOG: 'json' }),
    id = await share(s, 'ana', { 'e:t': { type: 'text', text: 'TOP SECRET', p: 'p1' } });
  await s.call('ana', `/api/designs/${id}/access`, {
    method: 'PUT',
    json: { general: 'none', members: [{ user: 'ben', role: 'viewer' }] },
  });
  await s.call('cat', `/api/designs/${id}`); // an admin nobody shared it with
  await s.call('ben', `/api/designs/${id}`); // someone it is shared with
  await s.call('wrong-token-wrong-token-wrong', '/api/health');
  await s.call('wrong-token-wrong-token-wrong', '/api/health');
  await s.call('ana', `/api/designs/${id}`, { method: 'DELETE' });
  await s.call('ana', `/api/designs/${id}?permanent=1`, { method: 'DELETE' });
  const log = entries(s),
    find = (e) => log.filter((x) => x.event === e);
  assert.deepEqual(find('started')[0].admins, ['cat']);
  assert.deepEqual(
    find('sign-in').map((e) => e.who),
    ['ana', 'cat', 'ben'],
    'once a day for each person',
  );
  assert.equal(find('sign-in-refused').length, 1, 'guessing cannot fill the disk');
  assert.equal(find('sign-in-refused')[0].from, '127.0.0.0');
  assert.deepEqual(find('access-changed')[0].people, { ben: 'none > viewer' });
  assert.equal(find('access-changed')[0].everyone, 'edit > none');
  assert.deepEqual(
    find('admin-opened-private-design').map((e) => [e.who, e.owner]),
    [['cat', 'ana']],
  );
  assert.equal(find('design-deleted-for-good')[0].who, 'ana');
  const raw = fs.readFileSync(auditFile(auditDir(s)), 'utf8');
  for (const no of ['TOP SECRET', 'wrong-token', ...Object.values(TOKENS)]) assert.ok(!raw.includes(no), no);
  assert.equal(fs.statSync(auditFile(auditDir(s))).mode & 0o777, 0o600);
  assert.match(s.log(), /"msg":"audit","event":"access-changed"/, 'log collectors get it too');
  await s.stop();
});
test('a line changed or removed in the security log is found', async () => {
  const s = await startServer();
  for (const w of ['ana', 'ben', 'cat']) await share(s, w);
  await s.stop();
  const dir = auditDir(s),
    f = auditFile(dir),
    good = fs.readFileSync(f, 'utf8'),
    check = () => cli({ DRAFTBOARD_DATA: s.data }, 'audit');
  assert.match(check().stdout, /intact: 7 entries/);
  fs.writeFileSync(f, good.replace('"who":"ben"', '"who":"ana"'));
  assert.match(check().stderr, /was changed at or just before line/);
  fs.writeFileSync(
    f,
    good
      .split('\n')
      .filter((_, i) => i !== 3)
      .join('\n'),
  );
  assert.match(check().stderr, /was changed at or just before line 4/);
  // it carries on from where it was after a restart
  fs.writeFileSync(f, good);
  const again = await startServer({}, s.dir);
  await share(again, 'ana');
  await again.stop();
  assert.equal(check().status, 0);
});
test('sign-ins can be kept as a hash, and end on their last day', async () => {
  const made = cli({}, 'token', 'dee', day(30)).stdout,
    token = /^ {2}(\S{32})$/m.exec(made)[1],
    line = /^ {2}(dee:sha256=\S+)$/m.exec(made)[1];
  assert.ok(!line.includes(token));
  const s = await startServer({
    DRAFTBOARD_TOKENS: `${line},old:${'o'.repeat(30)}@${day(-1)},today:${'t'.repeat(30)}@${day(0)},cat:${TOKENS.cat}`,
  });
  assert.equal((await (await s.call(token, '/api/health')).json()).user, 'dee');
  assert.equal((await s.call(line.split('sha256=')[1].split('@')[0], '/api/health')).status, 401, 'the hash itself opens nothing');
  assert.equal((await s.call('o'.repeat(30), '/api/health')).status, 401);
  assert.equal((await s.call('t'.repeat(30), '/api/health')).status, 200, 'the last day still counts');
  assert.match(s.log(), /end within 14 days.*old.*today/);
  await s.stop();
  for (const bad of ['x:' + 'x'.repeat(30) + '@2027-02-30', 'x:' + 'x'.repeat(30) + '@2027-13-01'])
    assert.match(cli({ DRAFTBOARD_TOKENS: bad, PORT: '0' }).stderr, /is not a date/);
});
test('backups are encrypted, and useless without the key or after any change', async () => {
  const dir = tempDir(),
    s = await startServer({}, dir),
    folder = path.join(dir, 'b'),
    env = { DRAFTBOARD_BACKUP_KEY: KEY, DRAFTBOARD_DATA: s.data };
  const id = await share(s, 'ana', { 'e:t': { type: 'text', text: 'FIND ME', p: 'p1' } });
  const b = cli(env, 'backup', s.data, folder);
  assert.equal(b.status, 0, b.stderr);
  const f = path.join(
      folder,
      fs.readdirSync(folder).find((x) => x.endsWith('.db.enc')),
    ),
    bytes = fs.readFileSync(f);
  assert.ok(!bytes.includes('FIND ME') && !bytes.includes('SQLite format'));
  assert.deepEqual(
    fs.readdirSync(dir).filter((x) => /plain|partial/.test(x)),
    [],
    'no unencrypted copy is left behind',
  );
  assert.equal(cli(env, 'verify', f).status, 0);
  assert.match(cli({}, 'verify', f).stderr, /is encrypted/);
  assert.match(cli({ DRAFTBOARD_BACKUP_KEY: KEY + 'x' }, 'verify', f).stderr, /key is wrong/);
  const hurt = path.join(folder, 'hurt.enc');
  for (const at of [3000, 10, bytes.length - 1]) {
    const c = Buffer.from(bytes);
    c[at] ^= 1;
    fs.writeFileSync(hurt, c);
    assert.match(cli(env, 'verify', hurt).stderr, /damaged or changed/);
  }
  fs.writeFileSync(hurt, bytes.subarray(0, bytes.length - 5000));
  assert.match(cli(env, 'restore', hurt, s.data).stderr, /damaged or changed/);
  await s.stop();
  assert.equal(cli(env, 'restore', f, s.data).status, 0);
  const t = await startServer({}, dir);
  assert.equal((await (await t.call('ana', `/api/designs/${id}`)).json()).keys['e:t'].v.text, 'FIND ME');
  await t.stop();
  assert.deepEqual(
    fs.readdirSync(dir).filter((x) => /restoring/.test(x)),
    [],
  );
});
test('someone erased after a backup is erased again when it is restored, and nobody else is', async () => {
  const dir = tempDir(),
    folder = path.join(dir, 'b');
  let s = await startServer({ DRAFTBOARD_BACKUP_DIR: folder, DRAFTBOARD_BACKUP_HOURS: '1000' }, dir);
  const anas = await share(s, 'ana'),
    bens = await share(s, 'ben', { 'c:n1': { t: 'Hi', by: 'ana', at: 1, x: 0, y: 0, p: 'p1', rep: [] } });
  const b = cli({}, 'backup', s.data, folder);
  assert.equal(b.status, 0, b.stderr);
  const file = /checked: (.+)/.exec(b.stdout)[1];
  assert.equal((await s.call('ana', '/api/me', { method: 'DELETE', json: { confirm: 'ana' } })).status, 200);
  assert.ok(!fs.readFileSync(path.join(folder, 'erasures.jsonl'), 'utf8').includes('ana'), 'the note does not hold the name');
  await s.stop();
  // the worst case: a new machine, with nothing but the backup folder
  const fresh = tempDir(),
    data = path.join(fresh, 'draftboard.db');
  assert.equal(cli({}, 'restore', file, data).status, 0);
  s = await startServer({}, fresh);
  assert.equal((await s.call('cat', `/api/designs/${anas}`)).status, 404);
  assert.equal((await (await s.call('ben', `/api/designs/${bens}`)).json()).keys['c:n1'].v.by, 'Former user');
  assert.ok(entries(s).some((e) => e.event === 'erased-again-after-restore' && e.people === 1));
  // she comes back later: a restart must not touch her
  const back = await share(s, 'ana');
  await s.stop();
  s = await startServer({}, fresh);
  assert.equal((await s.call('ana', `/api/designs/${back}`)).status, 200);
  await s.stop();
});
test('a copy of my data holds everything about me, and nothing of what others said', async () => {
  const s = await startServer(),
    blob = await upload(s, 'ana', 9),
    mine = await share(s, 'ana', { 'a:pic': { blob, w: 1, h: 1 } });
  await share(s, 'ben', {
    'c:n1': { t: 'BENS WORDS', by: 'ben', at: 1, x: 0, y: 0, p: 'p1', rep: [{ t: 'My reply', by: 'ana', at: 2 }] },
  });
  const c = await (await s.call('ana', '/api/me/export')).json();
  assert.equal(c.designs[0].id, mine);
  assert.equal(c.uploads[0].id, blob);
  assert.equal(
    crypto
      .createHash('sha256')
      .update(Buffer.from(c.images[blob].split(',')[1], 'base64'))
      .digest('hex'),
    blob,
  );
  assert.deepEqual(
    c.commentsInOtherDesigns.map((x) => x.text),
    ['My reply'],
  );
  assert.ok(!JSON.stringify(c).includes('BENS WORDS'));
  assert.ok(c.securityLog.some((e) => e.event === 'design-shared' && e.design === mine));
  await s.stop();
});
test('an admin can answer a request for someone who cannot sign in; nobody else can', async () => {
  const s = await startServer({}, tempDir());
  await share(s, 'ana');
  const as = (who, method = 'GET', json, name = 'ana') =>
    s.call(who, method === 'GET' ? '/api/me/export' : '/api/me', {
      method,
      json,
      headers: { 'x-draftboard-for': encodeURIComponent(name) },
    });
  assert.equal((await as('ben')).status, 403);
  assert.equal((await as('ben', 'DELETE', { confirm: 'ana' })).status, 403);
  assert.equal((await (await as('cat')).json()).designs.length, 1);
  assert.equal((await as('cat', 'DELETE', { confirm: 'cat' })).status, 400, 'the name has to match');
  assert.equal((await as('cat', 'DELETE', { confirm: 'ana' })).status, 200);
  assert.equal((await (await as('cat')).json()).designs.length, 0);
  const log = entries(s);
  assert.ok(log.some((e) => e.event === 'data-exported' && e.who === 'cat' && e.about === 'ana'));
  assert.ok(log.some((e) => e.event === 'person-erased' && e.who === 'cat'));
  await s.stop();
});
test('the access review lists everyone, and shows who has left', async () => {
  const dir = tempDir();
  let s = await startServer({}, dir);
  const id = await share(s, 'ana');
  await s.call('ana', `/api/designs/${id}/access`, {
    method: 'PUT',
    json: { general: 'edit', members: [{ user: 'ben', role: 'editor' }] },
  });
  await s.stop();
  s = await startServer({ DRAFTBOARD_TOKENS: `cat:${TOKENS.cat},ben:${TOKENS.ben}@${day(5)}` }, dir);
  assert.equal((await s.call('ben', '/api/people')).status, 403);
  const { people } = await (await s.call('cat', '/api/people')).json(),
    who = Object.fromEntries(people.map((p) => [p.name, p]));
  assert.deepEqual(Object.keys(who), ['ana', 'ben', 'cat']);
  assert.equal(who.ana.canSignIn, false);
  assert.equal(who.ana.owns, 1);
  assert.equal(who.ana.lastSeen, day(0));
  assert.equal(who.ben.until, day(5));
  assert.equal(who.ben.shared, 1);
  assert.equal(who.cat.admin, true);
  await s.stop();
});
test('the editor does not contact Google unless the server is told to', async () => {
  for (const [env, google] of [
    [{}, false],
    [{ DRAFTBOARD_GOOGLE_FONTS: '1' }, true],
  ]) {
    const s = await startServer(env),
      r = await fetch(s.base + '/'),
      html = await r.text(),
      own = html.includes('id="webfonts">') && html.includes('/fonts/fonts.css');
    assert.equal(/googleapis|gstatic/.test(r.headers.get('content-security-policy')), google && !own);
    assert.equal(/<link[^>]+fonts\.googleapis\.com/.test(html.slice(0, html.indexOf('<script>'))), google && !own);
    await s.stop();
  }
});
test('old months of the security log are removed, and recent ones kept', async () => {
  const dir = tempDir(),
    a = path.join(dir, 'audit');
  fs.mkdirSync(a);
  const recent = `audit-${day(-60).slice(0, 7)}.jsonl`;
  for (const f of ['audit-2020-01.jsonl', recent])
    fs.writeFileSync(path.join(a, f), '{"at":"2020-01-01T00:00:00.000Z","event":"old","prev":""}\n');
  const s = await startServer({}, dir);
  const end = Date.now() + 20000;
  while (fs.existsSync(path.join(a, 'audit-2020-01.jsonl')) && Date.now() < end) await new Promise((r) => setTimeout(r, 200));
  assert.ok(!fs.existsSync(path.join(a, 'audit-2020-01.jsonl')));
  assert.ok(fs.existsSync(path.join(a, recent)));
  await s.stop();
});
