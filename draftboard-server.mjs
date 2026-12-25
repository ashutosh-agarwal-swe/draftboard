// draftboard-server.mjs: shared storage and live co-editing for a team's Draftboard.
// Copyright 2026 Screenside Signals. https://github.com/ashutosh-agarwal-swe/draftboard
// SPDX-License-Identifier: AGPL-3.0-only (with the additional terms in NOTICE, section 7). No warranty. A commercial licence is also available.
//
//   DRAFTBOARD_TOKENS="ana:<long random token>,ben:<another>" node server/draftboard-server.mjs
//
// Node 22.24, 24.24 or 26.15, or later in those lines (earlier ones have known security holes). No packages.
// One SQLite file holds every design and image.
// See README.md › "Sharing and live editing" for every setting and how to put it behind HTTPS,
// and docs/RUNBOOK.md for monitoring, backups, restores and rollbacks.
//
// Backups, without needing any setting (the server can keep running for the first two):
//   node server/draftboard-server.mjs backup  [database] [folder]
//   node server/draftboard-server.mjs verify  <backup file>
//   node server/draftboard-server.mjs restore <backup file> [database]     (stop the server first)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { DatabaseSync } from 'node:sqlite';

const env = process.env;
process.umask(0o077); // the database and its side files are readable by this account only, from the moment they exist
const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(env.DRAFTBOARD_APP || path.join(HERE, '..', 'index.html'));
const DATA = path.resolve(env.DRAFTBOARD_DATA || path.join(HERE, '..', 'data', 'draftboard.db'));
const HOST = env.HOST || '127.0.0.1';
const VERSION = '1.1.0';

// The first version in each supported line with the security fixes of 9 December 2026.
const oldNode = (v) => {
  const [major, minor] = v.split('.').map(Number);
  const least = { 22: 24, 24: 24, 26: 15 }[major];
  return least === undefined ? major < 27 : minor < least;
};

// ---------- backups ----------
// A backup is a complete copy of the database made by SQLite itself, so it is consistent even while people are editing.
// It is opened and checked before it counts as a backup: one that can't be read is worse than none.
const DATA_TABLES = ['designs', 'keys', 'assets', 'members', 'snapshots', 'templates', 'brand'];
function verifyBackup(file) {
  if (!fs.existsSync(file)) throw new Error(`there is no file at ${file}`);
  const b = new DatabaseSync(file, { readOnly: true });
  try {
    const bad = b
      .prepare('PRAGMA integrity_check')
      .all()
      .map((r) => Object.values(r)[0])
      .filter((v) => v !== 'ok');
    if (bad.length) throw new Error('the database file is damaged: ' + bad.slice(0, 3).join('; '));
    const have = new Set(
        b
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
          .all()
          .map((r) => r.name),
      ),
      missing = DATA_TABLES.filter((t) => !have.has(t));
    if (missing.length) throw new Error('this is not a Draftboard database (missing: ' + missing.join(', ') + ')');
    // every image a design uses has to be in the copy too, with the bytes it was saved with
    const lost = b
      .prepare("SELECT COUNT(*) AS n FROM keys WHERE k >= 'a:' AND k < 'a;' AND json_extract(v, '$.blob') NOT IN (SELECT id FROM assets)")
      .get().n;
    if (lost) throw new Error(`${lost} image(s) that designs use are missing`);
    for (const r of b.prepare('SELECT id, bytes FROM assets').iterate())
      if (crypto.createHash('sha256').update(r.bytes).digest('hex') !== r.id) throw new Error(`image ${r.id.slice(0, 12)}… is damaged`);
    return Object.fromEntries(DATA_TABLES.map((t) => [t, b.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n]));
  } finally {
    b.close();
  }
}
function backupTo(source, folder, keep = 14) {
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const file = path.join(folder, `draftboard-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.db`),
    part = file + '.partial';
  const d = source instanceof DatabaseSync ? source : new DatabaseSync(source, { readOnly: true });
  try {
    d.prepare('VACUUM INTO ?').run(part);
  } finally {
    if (d !== source) d.close();
  }
  fs.chmodSync(part, 0o600);
  let counts;
  try {
    counts = verifyBackup(part);
  } catch (e) {
    fs.rmSync(part, { force: true });
    throw e;
  }
  fs.renameSync(part, file);
  const all = fs
    .readdirSync(folder)
    .filter((f) => /^draftboard-backup-.*\.db$/.test(f))
    .sort();
  for (const f of all.slice(0, Math.max(0, all.length - keep))) fs.rmSync(path.join(folder, f), { force: true });
  return { file, counts, bytes: fs.statSync(file).size };
}
// Puts a backup in place. The database it replaces is kept beside it, so a restore can itself be undone.
function restoreBackup(file, target) {
  const counts = verifyBackup(file);
  let kept = null;
  if (fs.existsSync(target)) {
    const d = new DatabaseSync(target);
    try {
      d.exec('PRAGMA locking_mode = EXCLUSIVE; PRAGMA busy_timeout = 500; BEGIN EXCLUSIVE; COMMIT; PRAGMA wal_checkpoint(TRUNCATE);');
    } catch (_) {
      throw new Error('the database is in use. Stop the server, then restore.');
    } finally {
      d.close();
    }
    kept = `${target}.before-restore-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    fs.renameSync(target, kept);
    for (const x of ['-wal', '-shm']) fs.rmSync(target + x, { force: true });
  }
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  fs.copyFileSync(file, target);
  fs.chmodSync(target, 0o600);
  verifyBackup(target);
  return { counts, kept };
}
const COMMAND = path.resolve(process.argv[1] || '') === fileURLToPath(import.meta.url) ? process.argv[2] : undefined;
if (COMMAND) {
  const say = (c) =>
    Object.entries(c)
      .map(([k, n]) => `${n} ${k}`)
      .join(', ');
  try {
    if (COMMAND === 'backup') {
      const r = backupTo(
        path.resolve(process.argv[3] || DATA),
        path.resolve(process.argv[4] || env.DRAFTBOARD_BACKUP_DIR || path.join(HERE, '..', 'data', 'backups')),
        Number(env.DRAFTBOARD_BACKUP_KEEP) || 14,
      );
      console.log(`Backed up and checked: ${r.file}\n${say(r.counts)}`);
    } else if (COMMAND === 'verify' && process.argv[3])
      console.log(`This backup is good: ${say(verifyBackup(path.resolve(process.argv[3])))}`);
    else if (COMMAND === 'restore' && process.argv[3]) {
      const r = restoreBackup(path.resolve(process.argv[3]), path.resolve(process.argv[4] || DATA));
      console.log(
        `Restored: ${say(r.counts)}${r.kept ? `\nThe database that was there is kept at ${r.kept}` : ''}\nStart the server again.`,
      );
    } else throw new Error('use: backup [database] [folder] | verify <file> | restore <file> [database]');
    process.exit(0);
  } catch (e) {
    console.error('draftboard-server: ' + e.message);
    process.exit(1);
  }
}
// A setting that isn't a plain number stops the server, instead of quietly switching that limit off.
const num = (name, d, min = 0) => {
  const v = env[name];
  if (v === undefined || v === '') return d;
  if (!/^\d+(\.\d+)?$/.test(v.trim()) || +v < min) fail(`${name} must be a plain number${min ? ` of at least ${min}` : ''}, such as ${d}`);
  return +v;
};
const PORT = num('PORT', 8790);
const MB = 1024 * 1024;
const LIMITS = {
  asset: num('DRAFTBOARD_MAX_IMAGE_MB', 15, 0.1) * MB,
  storage: num('DRAFTBOARD_MAX_STORAGE_MB', 2048, 1) * MB,
  design: num('DRAFTBOARD_MAX_DESIGN_MB', 50, 1) * MB,
  trashDays: num('DRAFTBOARD_TRASH_DAYS', 30),
  historyDays: num('DRAFTBOARD_HISTORY_DAYS', 30),
  snapshotMinutes: num('DRAFTBOARD_SNAPSHOT_MINUTES', 60),
  versionsPerDesign: 300,
  templates: 500,
  designs: num('DRAFTBOARD_MAX_DESIGNS', 2000, 1),
  keysPerDesign: 20000,
  value: 512 * 1024,
  writeBody: 4 * MB,
  createBody: 40 * MB,
  sseTotal: 500,
  ssePerDesign: 50,
  ssePerPerson: 10, // live connections one named person can hold on one design
  inFlight: 200 * MB, // request bodies being received at once, over everybody
  name: 200, // longest sign-in name
};

// ---------- logging, error tracking, alerts and metrics ----------
// DRAFTBOARD_LOG=json     one JSON object per line, for log collectors. The default is plain text.
// DRAFTBOARD_ACCESS_LOG=1 one line per API request: method, route, status, time and person. Never tokens, addresses or design contents.
// DRAFTBOARD_ALERT_WEBHOOK=https://…  a Slack-style webhook ({"text": "…"}) told about problems, at most once an hour for each kind.
const JSON_LOG = env.DRAFTBOARD_LOG === 'json',
  ACCESS_LOG = env.DRAFTBOARD_ACCESS_LOG === '1';
const write = (level, msg, extra) => {
  const at = new Date().toISOString();
  (level === 'error' ? console.error : console.log)(
    JSON_LOG
      ? JSON.stringify({ at, level, msg, ...extra })
      : [at, ...(level === 'info' ? [] : [level.toUpperCase()]), msg, ...(extra ? [JSON.stringify(extra)] : [])].join(' '),
  );
};
const log = (...a) => write('info', a.map(String).join(' '));
const WEBHOOK = env.DRAFTBOARD_ALERT_WEBHOOK || '';
if (WEBHOOK) {
  let ok = false;
  try {
    const u = new URL(WEBHOOK);
    ok = u.protocol === 'https:' || ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
  } catch (_) {}
  if (!ok) fail('DRAFTBOARD_ALERT_WEBHOOK must be an https:// address');
}
const alerted = new Map();
async function alert(kind, msg) {
  if (Date.now() - (alerted.get(kind) ?? -Infinity) < 3600000) return;
  alerted.set(kind, Date.now());
  write('error', `ALERT ${kind}: ${msg}`);
  if (!WEBHOOK) return;
  try {
    const r = await fetch(WEBHOOK, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: `Draftboard: ${msg}` }),
      signal: AbortSignal.timeout(5000),
      redirect: 'error',
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
  } catch (e) {
    write('error', 'the alert could not be delivered', { kind, why: e.message });
  }
}
// Raises an alert when something happens too often: `max` times within `minutes`.
const recent = new Map();
function tooMany(kind, max, minutes, msg) {
  const now = Date.now(),
    t = (recent.get(kind) || []).filter((x) => now - x < minutes * 60000);
  t.push(now);
  recent.set(kind, t.slice(-max));
  if (t.length >= max) alert(kind, msg(t.length));
}
const LAT = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];
const stats = { requests: new Map(), latency: new Map(), started: Date.now(), clientErrors: 0, backupAt: 0, backupFailed: 0 };
function record(route, status, seconds) {
  const k = `${route}|${status}`;
  stats.requests.set(k, (stats.requests.get(k) || 0) + 1);
  let h = stats.latency.get(route);
  if (!h) stats.latency.set(route, (h = { b: new Uint32Array(LAT.length + 1), sum: 0, n: 0 }));
  const i = LAT.findIndex((x) => seconds <= x);
  h.b[i < 0 ? LAT.length : i]++;
  h.sum += seconds;
  h.n++;
}
const loop = monitorEventLoopDelay({ resolution: 20 });
loop.enable();
// The route with ids taken out, so logs and metrics never hold a design's address.
const routeOf = (m, p) =>
  /^\/api\//.test(p)
    ? `${m} ${p
        .replace(/\/api\/(designs|templates|assets)\/[^/]+/, '/api/$1/:id')
        .replace(/\/versions\/[^/]+$/, '/versions/:id')
        .slice(0, 60)}`
    : p === '/' || p === '/index.html'
      ? 'GET /'
      : 'other';
const KNOWN_ROUTE =
  /^(GET|PUT|POST|DELETE) \/api\/(health|stats|telemetry|me|me\/export|brand|assets|assets\/:id|templates|templates\/:id|designs|designs\/:id(\/(versions|versions\/:id|access|restore|thumb|write|presence|events))?)$|^GET \/$/;

// ---------- who may use it ----------
// DRAFTBOARD_TOKENS="name:token,name:token"  each person gets their own token and is named in cursors.
// DRAFTBOARD_TOKEN="token"                   one shared token for the whole team.
// DRAFTBOARD_USER_HEADER="X-Forwarded-User"  trust a sign-in proxy in front (only when listening on 127.0.0.1).
// DRAFTBOARD_INSECURE_NO_AUTH=1              nobody signs in (only on 127.0.0.1, for trying it out alone).
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
const tokens = [];
if (env.DRAFTBOARD_TOKEN && env.DRAFTBOARD_TOKENS) fail('use either DRAFTBOARD_TOKENS or DRAFTBOARD_TOKEN, not both');
for (const part of (env.DRAFTBOARD_TOKENS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)) {
  const i = part.indexOf(':');
  if (i < 1) fail('DRAFTBOARD_TOKENS entries look like name:token');
  const name = part.slice(0, i).trim(),
    tok = part.slice(i + 1).trim();
  if (name.length > LIMITS.name) fail(`names in DRAFTBOARD_TOKENS can be up to ${LIMITS.name} characters`);
  tokens.push({ user: name, h: sha(tok), len: tok.length });
}
if (env.DRAFTBOARD_TOKEN) {
  const tok = env.DRAFTBOARD_TOKEN.trim();
  tokens.push({ user: '', h: sha(tok), len: tok.length });
}
const USER_HEADER = (env.DRAFTBOARD_USER_HEADER || '').toLowerCase();
const TRUST_PROXY = env.DRAFTBOARD_TRUST_PROXY === '1';
// Admins can manage every shared design, change the team brand kit and delete any template.
const ADMINS = new Set(
  (env.DRAFTBOARD_ADMINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
);
const LOOPBACK = ['127.0.0.1', '::1', 'localhost'].includes(HOST);
const INSECURE = env.DRAFTBOARD_INSECURE_NO_AUTH === '1';
const METRICS_TOKEN = (env.DRAFTBOARD_METRICS_TOKEN || '').trim();
if (METRICS_TOKEN && METRICS_TOKEN.length < 24) fail('DRAFTBOARD_METRICS_TOKEN must be at least 24 characters');
// Usage counts and error reports from the editor. They stay in this database, and hold no names, addresses or design contents.
const TELEMETRY = env.DRAFTBOARD_TELEMETRY !== '0';
const pageUrl = (name) => {
  const v = env[name];
  if (!v) return '';
  let ok = false;
  try {
    ok = new URL(v).protocol === 'https:';
  } catch (_) {}
  if (!ok) fail(`${name} must be an https:// address`);
  return v;
};
const PRIVACY_URL = pageUrl('DRAFTBOARD_PRIVACY_URL'),
  TERMS_URL = pageUrl('DRAFTBOARD_TERMS_URL');
const BACKUP_DIR = env.DRAFTBOARD_BACKUP_DIR ? path.resolve(env.DRAFTBOARD_BACKUP_DIR) : '',
  BACKUP_HOURS = num('DRAFTBOARD_BACKUP_HOURS', 24, 0.1),
  BACKUP_KEEP = num('DRAFTBOARD_BACKUP_KEEP', 14, 1);
function fail(m) {
  console.error('draftboard-server: ' + m);
  process.exit(1);
}
if (tokens.some((t) => t.len < 24))
  fail('every token must be at least 24 characters. Make one with: node -e "console.log(crypto.randomBytes(24).toString(\'base64url\'))"');
if (USER_HEADER && !LOOPBACK)
  fail('DRAFTBOARD_USER_HEADER is only safe when the server listens on 127.0.0.1 behind your proxy. Set HOST=127.0.0.1.');
if (TRUST_PROXY && !LOOPBACK)
  fail('DRAFTBOARD_TRUST_PROXY is only safe when the server listens on 127.0.0.1 behind your proxy. Set HOST=127.0.0.1.');
if (!tokens.length && !USER_HEADER && !(INSECURE && LOOPBACK))
  fail('set DRAFTBOARD_TOKENS, DRAFTBOARD_TOKEN or DRAFTBOARD_USER_HEADER. Refusing to share designs with anyone who can reach this port.');
// Host names this server answers to. Stops DNS rebinding from reaching a server on 127.0.0.1.
const HOSTS = new Set(
  (env.DRAFTBOARD_HOSTS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean),
);
if (LOOPBACK) ['localhost', '127.0.0.1', '[::1]'].forEach((h) => HOSTS.add(h));
const warnedHosts = new Set();
if (!LOOPBACK && !HOSTS.size)
  console.warn(
    'draftboard-server: warning: DRAFTBOARD_HOSTS is empty, so any host name is accepted. Set it to the address people use, e.g. DRAFTBOARD_HOSTS=draftboard.example.com',
  );
const hostOk = (h) => {
  if (!HOSTS.size) return true;
  const name = String(h || '')
    .toLowerCase()
    .replace(/:\d+$/, '');
  return HOSTS.has(name);
};

function whoIs(req) {
  if (USER_HEADER) {
    const u = req.headers[USER_HEADER];
    const n = typeof u === 'string' ? u.trim() : '';
    return n && n.length <= LIMITS.name ? { user: n } : null;
  }
  const m = /^Bearer (.+)$/.exec(req.headers.authorization || '');
  if (m) {
    const h = sha(m[1]);
    const t = tokens.find((t) => crypto.timingSafeEqual(t.h, h));
    if (t) return { user: t.user };
  }
  if (!tokens.length && INSECURE) return { user: '' };
  return null;
}

// ---------- storage ----------
fs.mkdirSync(path.dirname(DATA), { recursive: true, mode: 0o700 });
const db = new DatabaseSync(DATA);
try {
  fs.chmodSync(DATA, 0o600);
} catch (_) {}
db.exec(`
  PRAGMA auto_vacuum = INCREMENTAL; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON;
  CREATE TABLE IF NOT EXISTS designs (id TEXT PRIMARY KEY, name TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL, created_by TEXT NOT NULL DEFAULT '', thumb TEXT NOT NULL DEFAULT '', seq INTEGER NOT NULL DEFAULT 0, bytes INTEGER NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0, deleted_by TEXT NOT NULL DEFAULT '');
  CREATE TABLE IF NOT EXISTS keys (design TEXT NOT NULL REFERENCES designs(id) ON DELETE CASCADE, k TEXT NOT NULL, v TEXT NOT NULL, seq INTEGER NOT NULL, PRIMARY KEY (design, k)) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS assets (id TEXT PRIMARY KEY, type TEXT NOT NULL, size INTEGER NOT NULL, bytes BLOB NOT NULL, created INTEGER NOT NULL, uploaded_by TEXT NOT NULL DEFAULT '');
  CREATE TABLE IF NOT EXISTS members (design TEXT NOT NULL REFERENCES designs(id) ON DELETE CASCADE, user TEXT NOT NULL, role TEXT NOT NULL, PRIMARY KEY (design, user)) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS snapshots (id TEXT PRIMARY KEY, design TEXT NOT NULL REFERENCES designs(id) ON DELETE CASCADE, created INTEGER NOT NULL, by TEXT NOT NULL DEFAULT '', label TEXT NOT NULL DEFAULT '', auto INTEGER NOT NULL DEFAULT 0, bytes INTEGER NOT NULL, data TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS snapshots_design ON snapshots (design, created);
  CREATE TABLE IF NOT EXISTS templates (id TEXT PRIMARY KEY, name TEXT NOT NULL, created INTEGER NOT NULL, by TEXT NOT NULL DEFAULT '', w INTEGER NOT NULL, h INTEGER NOT NULL, thumb TEXT NOT NULL DEFAULT '', bytes INTEGER NOT NULL, data TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS brand (id INTEGER PRIMARY KEY CHECK (id = 1), data TEXT NOT NULL, updated INTEGER NOT NULL, by TEXT NOT NULL DEFAULT '');
`);
for (const [col, def] of [
  ['bytes', 'INTEGER NOT NULL DEFAULT 0'],
  ['deleted', 'INTEGER NOT NULL DEFAULT 0'],
  ['deleted_by', "TEXT NOT NULL DEFAULT ''"],
  ['general', "TEXT NOT NULL DEFAULT 'edit'"],
]) {
  if (
    !db
      .prepare('PRAGMA table_info(designs)')
      .all()
      .some((c) => c.name === col)
  )
    db.exec(`ALTER TABLE designs ADD COLUMN ${col} ${def}`);
}
if (
  !db
    .prepare('PRAGMA table_info(assets)')
    .all()
    .some((c) => c.name === 'uploaded_by')
)
  db.exec("ALTER TABLE assets ADD COLUMN uploaded_by TEXT NOT NULL DEFAULT ''");
// Sizes are counted in bytes as stored. Databases from before this counted characters, so count theirs again once.
if (db.prepare('PRAGMA user_version').get().user_version < 1) {
  db.exec(`UPDATE designs SET bytes = (SELECT COALESCE(SUM(LENGTH(CAST(v AS BLOB))), 0) FROM keys WHERE design = designs.id);
    UPDATE snapshots SET bytes = LENGTH(CAST(data AS BLOB)); UPDATE templates SET bytes = LENGTH(CAST(data AS BLOB)); PRAGMA user_version = 1;`);
}
// The storage total is added up on every write. These let it be read from small indexes, not from rows that hold whole images.
db.exec(
  'CREATE INDEX IF NOT EXISTS designs_bytes ON designs (bytes); CREATE INDEX IF NOT EXISTS assets_size ON assets (size); CREATE INDEX IF NOT EXISTS snapshots_bytes ON snapshots (bytes); CREATE INDEX IF NOT EXISTS templates_bytes ON templates (bytes); CREATE TABLE IF NOT EXISTS asset_uploaders (asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE, user TEXT NOT NULL, PRIMARY KEY (asset_id, user))',
);
// Who may read an image depends on which designs and versions use it. These find them directly, instead of reading the whole database for each image.
db.exec(`CREATE INDEX IF NOT EXISTS keys_blob ON keys (json_extract(v, '$.blob')) WHERE k >= 'a:' AND k < 'a;';
  CREATE TABLE IF NOT EXISTS snapshot_assets (blob TEXT NOT NULL, snapshot TEXT NOT NULL REFERENCES snapshots(id) ON DELETE CASCADE, PRIMARY KEY (blob, snapshot)) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS snapshot_assets_snapshot ON snapshot_assets (snapshot);
  CREATE TABLE IF NOT EXISTS usage (day TEXT NOT NULL, event TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, event)) WITHOUT ROWID;`);
// Runs at every start, not once, so versions saved while an earlier release was put back for a while are picked up too.
{
  const add = db.prepare('INSERT OR IGNORE INTO snapshot_assets (blob, snapshot) VALUES (?, ?)'),
    left = db.prepare('SELECT id, data FROM snapshots WHERE id NOT IN (SELECT snapshot FROM snapshot_assets)');
  db.exec('BEGIN IMMEDIATE');
  for (const r of left.iterate()) for (const m of r.data.matchAll(/"blob":"([a-f0-9]{64})"/g)) add.run(m[1], r.id);
  db.exec('COMMIT');
}
for (const f of [DATA + '-wal', DATA + '-shm'])
  try {
    fs.chmodSync(f, 0o600);
  } catch (_) {}
const q = {
  list: db.prepare('SELECT id, name, updated, thumb, created_by, general FROM designs WHERE deleted = 0 ORDER BY updated DESC LIMIT 2000'),
  myRoles: db.prepare('SELECT design, role FROM members WHERE user = ?'),
  members: db.prepare('SELECT user, role FROM members WHERE design = ? ORDER BY user'),
  member: db.prepare('SELECT role FROM members WHERE design = ? AND user = ?'),
  clearMembers: db.prepare('DELETE FROM members WHERE design = ?'),
  addMember: db.prepare('INSERT INTO members (design, user, role) VALUES (?, ?, ?)'),
  setGeneral: db.prepare('UPDATE designs SET general = ? WHERE id = ?'),
  snapAdd: db.prepare('INSERT INTO snapshots (id, design, created, by, label, auto, bytes, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
  snapLast: db.prepare('SELECT MAX(created) AS t FROM snapshots WHERE design = ?'),
  snapList: db.prepare('SELECT id, created, by, label, auto, bytes FROM snapshots WHERE design = ? ORDER BY created DESC LIMIT 300'),
  snapGet: db.prepare('SELECT data, created, label FROM snapshots WHERE id = ? AND design = ?'),
  snapCount: db.prepare('SELECT COUNT(*) AS n FROM snapshots WHERE design = ?'),
  snapTrim: db.prepare(
    'DELETE FROM snapshots WHERE id IN (SELECT id FROM snapshots WHERE design = ? ORDER BY auto DESC, created ASC LIMIT ?)',
  ),
  snapPurge: db.prepare('DELETE FROM snapshots WHERE created < ?'),
  tplList: db.prepare('SELECT id, name, created, by, w, h, thumb FROM templates ORDER BY created DESC LIMIT 500'),
  tplCount: db.prepare('SELECT COUNT(*) AS n FROM templates'),
  tplGet: db.prepare('SELECT * FROM templates WHERE id = ?'),
  tplAdd: db.prepare('INSERT INTO templates (id, name, created, by, w, h, thumb, bytes, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'),
  tplDel: db.prepare('DELETE FROM templates WHERE id = ?'),
  brandGet: db.prepare('SELECT data, updated, by FROM brand WHERE id = 1'),
  brandPut: db.prepare(
    'INSERT INTO brand (id, data, updated, by) VALUES (1, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET data = excluded.data, updated = excluded.updated, by = excluded.by',
  ),
  trash: db.prepare(
    'SELECT id, name, updated, deleted, deleted_by, created_by, general FROM designs WHERE deleted > 0 ORDER BY deleted DESC',
  ),
  softDelete: db.prepare('UPDATE designs SET deleted = ?, deleted_by = ? WHERE id = ?'),
  hardDelete: db.prepare('DELETE FROM designs WHERE id = ? AND deleted > 0'),
  restore: db.prepare("UPDATE designs SET deleted = 0, deleted_by = '' WHERE id = ?"),
  purge: db.prepare('DELETE FROM designs WHERE deleted > 0 AND deleted < ?'),
  bytes: db.prepare('UPDATE designs SET bytes = bytes + ? WHERE id = ?'),
  totalBytes: db.prepare(
    'SELECT (SELECT COALESCE(SUM(bytes), 0) FROM designs) + (SELECT COALESCE(SUM(size), 0) FROM assets) + (SELECT COALESCE(SUM(bytes), 0) FROM snapshots) + (SELECT COALESCE(SUM(bytes), 0) FROM templates) + (SELECT COALESCE(SUM(LENGTH(CAST(data AS BLOB))), 0) FROM brand) AS n',
  ),
  designBytes: db.prepare('SELECT bytes FROM designs WHERE id = ?'),
  count: db.prepare('SELECT COUNT(*) AS n FROM designs'),
  design: db.prepare('SELECT id, seq, deleted, created_by, general FROM designs WHERE id = ?'),
  insertDesign: db.prepare('INSERT INTO designs (id, name, created, updated, created_by) VALUES (?, ?, ?, ?, ?)'),
  touch: db.prepare('UPDATE designs SET updated = ?, seq = ? WHERE id = ?'),
  rename: db.prepare('UPDATE designs SET name = ? WHERE id = ?'),
  thumb: db.prepare('UPDATE designs SET thumb = ? WHERE id = ?'),
  keys: db.prepare('SELECT k, v, seq FROM keys WHERE design = ?'),
  keyCount: db.prepare('SELECT COUNT(*) AS n FROM keys WHERE design = ?'),
  key: db.prepare('SELECT v FROM keys WHERE design = ? AND k = ?'),
  putKey: db.prepare(
    'INSERT INTO keys (design, k, v, seq) VALUES (?, ?, ?, ?) ON CONFLICT (design, k) DO UPDATE SET v = excluded.v, seq = excluded.seq',
  ),
  delKey: db.prepare('DELETE FROM keys WHERE design = ? AND k = ?'),
  asset: db.prepare('SELECT type, bytes, uploaded_by FROM assets WHERE id = ?'),
  hasAsset: db.prepare('SELECT 1 FROM assets WHERE id = ?'),
  putAsset: db.prepare('INSERT OR IGNORE INTO assets (id, type, size, bytes, created, uploaded_by) VALUES (?, ?, ?, ?, ?, ?)'),
  addAssetUploader: db.prepare('INSERT OR IGNORE INTO asset_uploaders (asset_id, user) VALUES (?, ?)'),
  didUploadAsset: db.prepare('SELECT 1 FROM asset_uploaders WHERE asset_id = ? AND user = ?'),
  touchAsset: db.prepare('UPDATE assets SET created = ?1 WHERE id = ?2 AND created < ?1 - 1200000'),
  assetIds: db.prepare('SELECT id FROM assets WHERE created < ?'),
  delAsset: db.prepare('DELETE FROM assets WHERE id = ?'),
  assetDesigns: db.prepare(
    `SELECT DISTINCT d.id, d.deleted, d.created_by, d.general FROM keys k JOIN designs d ON d.id = k.design WHERE k.k >= 'a:' AND k.k < 'a;' AND json_extract(k.v, '$.blob') = ?`,
  ),
  assetSnaps: db.prepare(
    'SELECT DISTINCT d.id, d.deleted, d.created_by, d.general FROM snapshot_assets a JOIN snapshots s ON s.id = a.snapshot JOIN designs d ON d.id = s.design WHERE a.blob = ?',
  ),
  snapAsset: db.prepare('INSERT OR IGNORE INTO snapshot_assets (blob, snapshot) VALUES (?, ?)'),
  // "my data": everything tied to one person's sign-in name
  myDesigns: db.prepare('SELECT id, name, created, updated, deleted FROM designs WHERE created_by = ?'),
  myTemplates: db.prepare('SELECT id, name, created FROM templates WHERE by = ?'),
  myMemberships: db.prepare('SELECT m.design, m.role, d.name FROM members m JOIN designs d ON d.id = m.design WHERE m.user = ?'),
  myVersions: db.prepare(
    'SELECT id, design, created, label FROM snapshots WHERE by = ? AND design NOT IN (SELECT id FROM designs WHERE created_by = ?)',
  ),
  dropDesigns: db.prepare('DELETE FROM designs WHERE created_by = ?'),
  dropTemplates: db.prepare('DELETE FROM templates WHERE by = ?'),
  dropMemberships: db.prepare('DELETE FROM members WHERE user = ?'),
  dropUploader: db.prepare('DELETE FROM asset_uploaders WHERE user = ?'),
  anonAssets: db.prepare("UPDATE assets SET uploaded_by = '' WHERE uploaded_by = ?"),
  anonVersions: db.prepare("UPDATE snapshots SET by = '' WHERE by = ?"),
  anonDeleted: db.prepare("UPDATE designs SET deleted_by = '' WHERE deleted_by = ?"),
  anonBrand: db.prepare("UPDATE brand SET by = '' WHERE by = ?"),
  allComments: db.prepare("SELECT design, k, v FROM keys WHERE k >= 'c:' AND k < 'c;' AND instr(v, ?) > 0"),
  snapsNaming: db.prepare('SELECT id, data FROM snapshots WHERE instr(data, ?) > 0'),
  setSnapData: db.prepare('UPDATE snapshots SET data = ?, bytes = ? WHERE id = ?'),
  countUse: db.prepare('INSERT INTO usage (day, event, n) VALUES (?, ?, 1) ON CONFLICT (day, event) DO UPDATE SET n = n + 1'),
  useSince: db.prepare('SELECT event, SUM(n) AS n FROM usage WHERE day >= ? GROUP BY event ORDER BY n DESC'),
  useDays: db.prepare('SELECT day, SUM(n) AS n FROM usage WHERE day >= ? GROUP BY day ORDER BY day'),
  usePurge: db.prepare('DELETE FROM usage WHERE day < ?'),
  ping: db.prepare('SELECT 1 AS ok'),
  assetInTpl: db.prepare('SELECT 1 FROM templates WHERE instr(data, ?) > 0 LIMIT 1'),
  assetInBrand: db.prepare('SELECT 1 FROM brand WHERE instr(data, ?) > 0 LIMIT 1'),
  liveRefs: db.prepare(`SELECT json_extract(v, '$.blob') AS b FROM keys WHERE k LIKE 'a:%'`),
  snapData: db.prepare('SELECT data FROM snapshots'),
  tplData: db.prepare('SELECT data FROM templates'),
  brandData: db.prepare('SELECT data FROM brand'),
};
// Removes images nothing refers to any more: not a design, a saved version, a template or the brand kit.
// One pass over the stored data, so the cost grows with the data, not with images times data.
function gcAssets(now = false) {
  // now: also files uploaded in the last hour (after someone erases their data)
  const used = new Set(),
    re = /"blob":"([a-f0-9]{64})"/g;
  for (const r of q.liveRefs.iterate()) if (r.b) used.add(r.b);
  for (const st of [q.snapData, q.tplData, q.brandData]) for (const r of st.iterate()) for (const m of r.data.matchAll(re)) used.add(m[1]);
  let n = 0;
  for (const r of q.assetIds.all(now ? Date.now() - 60000 : Date.now() - 3600000))
    if (!used.has(r.id)) {
      q.delAsset.run(r.id);
      n++;
    }
  if (n) log(`removed ${n} unused file${n === 1 ? '' : 's'}`);
}
const tx = (fn) => {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
};

// ---------- validation ----------
const DID = /^[a-z0-9]{8,40}$/;
const KEY = /^(meta|[pec]:[A-Za-z0-9_-]{1,40}|a:[A-Za-z0-9_-]{1,40})$/;
const CLIENT = /^[a-z0-9]{8,40}$/;
const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
// Parses JSON and drops keys that could reach Object.prototype in code that merges objects.
const parse = (text) => JSON.parse(text, (k, v) => (BAD_KEYS.has(k) ? undefined : v));
function depthOk(v, d = 0) {
  if (d > 32) return false;
  if (v && typeof v === 'object') {
    for (const x of Object.values(v)) if (!depthOk(x, d + 1)) return false;
  }
  return true;
}
const jsonLen = (v) => Buffer.byteLength(JSON.stringify(v));
const text = (v, max, d = '') => (typeof v === 'string' ? v : d).slice(0, max);
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
function checkValue(k, v, user) {
  if (v === null) return k !== 'meta';
  if (!isObj(v) || !depthOk(v)) return false;
  if (k.startsWith('a:')) {
    if (typeof v.blob !== 'string' || !/^[a-f0-9]{64}$/.test(v.blob)) return false;
    const a = q.asset.get(v.blob);
    return !!a && canReadAsset(v.blob, a.uploaded_by, user);
  }
  return true;
}

// Images and fonts are checked by their bytes, never by what the browser says they are.
function sniff(buf) {
  if (buf.length > 12) {
    const tag = buf.subarray(0, 4).toString('latin1');
    if (tag === 'wOF2') return 'font/woff2';
    if (tag === 'wOFF') return 'font/woff';
    if (tag === 'OTTO') return 'font/otf';
    if (tag === 'true' || buf.subarray(0, 4).equals(Buffer.from([0, 1, 0, 0]))) return 'font/ttf';
  }
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 6 && /^GIF8[79]a$/.test(buf.subarray(0, 6).toString('latin1'))) return 'image/gif';
  if (buf.length > 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP')
    return 'image/webp';
  return looksLikeSvg(buf.subarray(0, 4096).toString('utf8')) ? 'image/svg+xml' : null;
}
// Does this start with an <svg> tag, after any XML declaration, comments and plain doctype? It walks forward once.
// (One pattern for all of that can take hours on a few hundred crafted bytes, which would freeze the server for everybody.)
function looksLikeSvg(t) {
  let i = t.charCodeAt(0) === 0xfeff ? 1 : 0;
  for (;;) {
    while (i < t.length && t.charCodeAt(i) <= 32) i++;
    const end = t.startsWith('<?xml', i) ? '?>' : t.startsWith('<!--', i) ? '-->' : /^<!doctype svg/i.test(t.slice(i, i + 13)) ? '>' : '';
    if (!end) return /^<svg[\s>/]/i.test(t.slice(i, i + 5));
    const j = t.indexOf(end, i + 4);
    if (j < 0 || (end === '>' && t.slice(i, j).includes('['))) return false;
    i = j + end.length;
  }
}

// ---------- live connections ----------
const rooms = new Map(); // design id -> { clients: Map(client -> {res, user}), presence: Map(client -> obj) }
let sseCount = 0;
const room = (id) => {
  let r = rooms.get(id);
  if (!r) rooms.set(id, (r = { clients: new Map(), presence: new Map() }));
  return r;
};
function broadcast(id, event, data) {
  const r = rooms.get(id);
  if (!r) return;
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const c of r.clients.values()) push(c, msg);
}
// Writing to a connection that was already ended is an error that would stop the whole server.
function push(c, msg) {
  if (c.res.writableEnded || c.res.destroyed) return;
  if (c.res.writableLength > 8 * MB) c.res.destroy();
  else c.res.write(msg);
}
function hangUp(c) {
  c.res.end();
  setTimeout(() => c.res.destroy(), 5000).unref();
} // someone who stops reading can't hold it open
setInterval(() => {
  for (const r of rooms.values()) for (const c of r.clients.values()) push(c, ': keep-alive\n\n');
}, 25000).unref();

// ---------- rate limits ----------
const buckets = new Map();
function allow(key, rate, burst, cost = 1) {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b) {
    if (buckets.size >= 50000) buckets.delete(buckets.keys().next().value);
    buckets.set(key, (b = { t: now, n: burst }));
  }
  b.n = Math.min(burst, b.n + ((now - b.t) / 1000) * rate);
  b.t = now;
  if (b.n < cost) return false;
  b.n -= cost;
  return true;
}
function clientIp(req) {
  if (TRUST_PROXY) {
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string') {
      const last = xff
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .pop();
      if (last) return last.slice(0, 64);
    }
  }
  return req.socket.remoteAddress || '';
}
const cleanup = () => {
  try {
    q.purge.run(Date.now() - LIMITS.trashDays * 864e5);
    q.snapPurge.run(Date.now() - LIMITS.historyDays * 864e5);
    q.usePurge.run(new Date(Date.now() - 400 * 864e5).toISOString().slice(0, 10));
    gcAssets();
    db.exec('PRAGMA incremental_vacuum(200)');
    watchStorage();
  } catch (e) {
    write('error', 'cleanup failed', { why: e.message });
    alert('cleanup', `the hourly clean-up failed: ${e.message}`);
  }
};
function watchStorage() {
  const pc = Math.round((q.totalBytes.get().n / LIMITS.storage) * 100);
  if (pc >= 95)
    alert('storage-95', `storage is ${pc}% full. People will soon be unable to save. Raise DRAFTBOARD_MAX_STORAGE_MB or delete designs.`);
  else if (pc >= 80) alert('storage-80', `storage is ${pc}% full`);
}
// Regular backups, when DRAFTBOARD_BACKUP_DIR is set. Copy that folder to another machine: a backup on the same disk goes when the disk does.
// It runs as a separate process, so copying and checking a big database never keeps people waiting.
let backingUp = false;
function runBackup() {
  if (backingUp) return;
  backingUp = true;
  execFile(
    process.execPath,
    ['--no-warnings', fileURLToPath(import.meta.url), 'backup', DATA, BACKUP_DIR],
    { env: { ...env, DRAFTBOARD_BACKUP_KEEP: String(BACKUP_KEEP) }, timeout: 3600000 },
    (e, out, err) => {
      backingUp = false;
      if (!e) {
        stats.backupAt = Date.now();
        return log(out.trim().replace(/\n/g, ' · '));
      }
      const why = (err || e.message).trim().slice(0, 300);
      stats.backupFailed++;
      write('error', 'backup failed', { why });
      alert('backup', `the backup failed: ${why}`);
    },
  );
}
if (BACKUP_DIR) {
  // pick up where the last backup left off, so restarting often never means backing up never
  let last = 0;
  try {
    for (const f of fs.readdirSync(BACKUP_DIR))
      if (/^draftboard-backup-.*\.db$/.test(f)) last = Math.max(last, fs.statSync(path.join(BACKUP_DIR, f)).mtimeMs);
  } catch (_) {}
  stats.backupAt = last;
  setInterval(
    () => {
      if (Date.now() - stats.backupAt >= BACKUP_HOURS * 3600000) runBackup();
    },
    Math.min(300000, BACKUP_HOURS * 3600000),
  ).unref();
  if (Date.now() - last >= BACKUP_HOURS * 3600000) setTimeout(runBackup, 2000).unref();
}
setTimeout(cleanup, 10000).unref();
setInterval(cleanup, 3600000).unref();
setInterval(() => {
  const old = Date.now() - 600000;
  for (const [k, b] of buckets) if (b.t < old) buckets.delete(k);
}, 60000).unref();

// ---------- HTTP helpers ----------
let page = null,
  csp = '',
  tag = '',
  pageBr = null,
  pageGz = null;
// DRAFTBOARD_GOOGLE_FONTS=0: the editor never contacts Google; it uses the fonts on each person's computer instead.
// With a fonts/ folder beside index.html (made by scripts/fetch-fonts.mjs), the fonts come from this server and Google is never contacted.
const FONT_DIR = path.join(path.dirname(APP), 'fonts'),
  OWN_FONTS = fs.existsSync(path.join(FONT_DIR, 'fonts.css'));
const GOOGLE_FONTS = env.DRAFTBOARD_GOOGLE_FONTS !== '0' && !OWN_FONTS;
function loadApp() {
  let html = fs.readFileSync(APP, 'utf8');
  // only the page's own <head> links: the same words also appear inside the editor's code (for HTML exports) and must stay
  if (!GOOGLE_FONTS) {
    const cut = html.indexOf('<script>');
    html =
      html
        .slice(0, cut)
        .replace(/[ \t]*<link\s[^>]*https:\/\/fonts\.(googleapis|gstatic)\.com[^>]*>\n?/g, '')
        .replace(
          /(\s*)<\/head>/,
          OWN_FONTS ? '$1<link rel="stylesheet" href="/fonts/fonts.css" media="print" id="webfonts">$1</head>' : '$1</head>',
        ) + html.slice(cut);
  }
  const hashes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
    (m) => `'sha256-${crypto.createHash('sha256').update(m[1]).digest('base64')}'`,
  );
  csp = [
    "default-src 'none'",
    `script-src ${hashes.join(' ')}`,
    `style-src 'self' 'unsafe-inline'${GOOGLE_FONTS ? ' https://fonts.googleapis.com' : ''}`,
    `font-src ${GOOGLE_FONTS ? 'https://fonts.gstatic.com ' : OWN_FONTS ? "'self' " : ''}data:`,
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "media-src 'self' blob: data:",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
    "manifest-src 'self'",
  ].join('; ');
  page = Buffer.from(html);
  tag = `"${crypto.createHash('sha256').update(page).update(csp).digest('base64url').slice(0, 22)}"`;
  pageBr = zlib.brotliCompressSync(page, {
    params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: page.length },
  });
  pageGz = zlib.gzipSync(page, { level: 9 });
}
loadApp();
fs.watchFile(APP, { interval: 2000 }, () => {
  try {
    loadApp();
    log('reloaded', APP);
  } catch (e) {
    log('could not reload app:', e.message);
  }
});

const BASE_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'cache-control': 'no-store',
  'x-robots-tag': 'noindex, nofollow',
};
// A person who opens a wrong address gets a page, not a line of JSON. Programs still get JSON.
const PAGE_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const errorPage = (status, title, msg) =>
  Buffer.from(
    `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} · Draftboard</title><style>:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;font:17px/1.5 system-ui,sans-serif;background:light-dark(#e7e4df,#171513);color:light-dark(#141210,#efebe5)}main{padding:24px;max-width:34rem}h1{margin:0 0 8px;font-size:32px}a{display:inline-block;margin-top:8px;padding:10px 16px;border-radius:8px;background:#c8371e;color:#fff;text-decoration:none;font-weight:700}small{opacity:.75}</style></head><body><main><small>Error ${status}</small><h1>${title}</h1><p>${msg}</p><a href="/">Open the editor</a></main></body></html>`,
  );
const ICON = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path fill="#c8371e" d="M7 2h9a14 14 0 0 1 14 14v9a5 5 0 0 1-5 5H7a5 5 0 0 1-5-5V7a5 5 0 0 1 5-5z"/></svg>',
);
if (env.DRAFTBOARD_HSTS === '1') BASE_HEADERS['strict-transport-security'] = 'max-age=31536000; includeSubDomains';
class HttpError extends Error {
  constructor(status, msg) {
    super(msg);
    this.status = status;
  }
}
function send(res, status, body, headers = {}) {
  if (res.headersSent) return res.end();
  const isBuf = Buffer.isBuffer(body),
    text = isBuf ? body : JSON.stringify(body);
  res.writeHead(status, {
    ...BASE_HEADERS,
    'content-type': isBuf ? 'application/octet-stream' : 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    ...headers,
  });
  res.end(res.req && res.req.method === 'HEAD' ? undefined : text);
}
let inFlight = 0; // bytes of request bodies in memory right now
async function body(req, limit) {
  const len = Number(req.headers['content-length'] || 0);
  if (len > limit) throw new HttpError(413, 'Too large');
  const chunks = [];
  let n = 0;
  try {
    for await (const c of req) {
      n += c.length;
      inFlight += c.length;
      if (n > limit) throw new HttpError(413, 'Too large');
      if (inFlight > LIMITS.inFlight) throw new HttpError(503, 'The server is busy. Try again in a moment.');
      chunks.push(c);
    }
    return Buffer.concat(chunks);
  } catch (e) {
    throw e instanceof HttpError ? e : new HttpError(400, 'The request stopped part-way');
  } finally {
    inFlight -= n;
  }
}
async function json(req, limit) {
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) throw new HttpError(415, 'Send JSON');
  let v;
  try {
    v = parse((await body(req, limit)).toString('utf8'));
  } catch (e) {
    if (e instanceof HttpError) throw e;
  }
  if (!isObj(v)) throw new HttpError(400, 'Bad JSON');
  return v;
}
const newId = () => crypto.randomBytes(10).toString('hex');
// Roles: owner > editor > viewer. Per-design access needs names (one token per person, or single sign-on);
// with one shared token everybody is the same person, so everybody can do everything.
const RANK = { viewer: 1, editor: 2, owner: 3 };
const PERMS = () => !!USER_HEADER || tokens.some((t) => t.user);
function roleOf(d, user) {
  if (!d) return null;
  if (!PERMS() || ADMINS.has(user) || d.created_by === user) return 'owner';
  const m = q.member.get(d.id, user);
  if (m) return m.role;
  return d.general === 'edit' ? 'editor' : d.general === 'view' ? 'viewer' : null;
}
const need = (role, min) => {
  if (!role) throw new HttpError(404, 'Not found');
  if (RANK[role] < RANK[min])
    throw new HttpError(
      403,
      min === 'owner' ? 'Only the owner or a server admin can do that' : 'You can view this design but not change it',
    );
};
function canReadAsset(id, uploadedBy, user) {
  if (!PERMS() || ADMINS.has(user) || (user && (uploadedBy === user || q.didUploadAsset.get(id, user)))) return true;
  const needle = `"blob":"${id}"`;
  if (q.assetInBrand.get(needle) || q.assetInTpl.get(needle)) return true;
  for (const d of q.assetDesigns.iterate(id)) if (!d.deleted && roleOf(d, user)) return true;
  for (const d of q.assetSnaps.iterate(id)) if (!d.deleted && roleOf(d, user)) return true;
  return false;
}
function snapshot(id, user, label, auto) {
  const keys = {};
  for (const r of q.keys.iterate(id)) keys[r.k] = JSON.parse(r.v);
  const data = JSON.stringify(keys),
    size = Buffer.byteLength(data);
  if (q.totalBytes.get().n + size > LIMITS.storage) {
    log(`skipped a version of ${id}: storage is full`);
    return null;
  }
  const vid = newId();
  q.snapAdd.run(vid, id, Date.now(), user, String(label || '').slice(0, 80), auto ? 1 : 0, size, data);
  for (const k of Object.keys(keys)) if (k.startsWith('a:') && typeof keys[k].blob === 'string') q.snapAsset.run(keys[k].blob, vid);
  const n = q.snapCount.get(id).n;
  if (n > LIMITS.versionsPerDesign) q.snapTrim.run(id, n - LIMITS.versionsPerDesign);
  return vid;
}
// After an access change, connections of people who can no longer open the design are closed.
function recheckRoom(id) {
  const r = rooms.get(id);
  if (!r) return;
  const d = q.design.get(id);
  for (const conn of r.clients.values()) {
    if (!roleOf(d, conn.user)) hangUp(conn);
    else push(conn, 'event: access\ndata: {}\n\n');
  }
}
// What the editor may report: a fixed list of things people do, counted by day for the whole team. Nothing else is accepted.
const EVENTS = new Set([
  'start',
  'present',
  'design-shared',
  'template-saved',
  'tool-combine',
  'tool-diagram',
  'tool-bulk',
  'tool-card',
  ...[
    'png',
    'jpg',
    'webp',
    'pdf',
    'print',
    'sheet',
    'svg',
    'pptx',
    'html',
    'handoff',
    'gif',
    'video',
    'md',
    'zip',
    'json',
    'stl',
    'dxf',
  ].map((x) => 'export-' + x),
  ...['docx', 'pptx', 'md', 'html', 'txt', 'csv', 'svg', 'json'].map((x) => 'import-' + x),
]);
const countUse = (e) => {
  if (TELEMETRY) q.countUse.run(new Date().toISOString().slice(0, 10), e);
};
// Erases one person: their designs (with every version), templates, access and upload records. Where they took part in other people's
// designs, those stay and the name is removed from comments and saved versions.
function eraseUser(user) {
  const needle = JSON.stringify(user).slice(1, -1),
    changed = [];
  const anon = (v) => {
    let hit = false;
    if (v && v.by === user) {
      v.by = 'Former user';
      hit = true;
    }
    for (const r of v && Array.isArray(v.rep) ? v.rep : [])
      if (r && r.by === user) {
        r.by = 'Former user';
        hit = true;
      }
    return hit;
  };
  tx(() => {
    q.dropDesigns.run(user);
    q.dropTemplates.run(user);
    q.dropMemberships.run(user);
    q.dropUploader.run(user);
    q.anonAssets.run(user);
    q.anonVersions.run(user);
    q.anonDeleted.run(user);
    q.anonBrand.run(user);
    for (const r of q.allComments.all(needle)) {
      const v = JSON.parse(r.v);
      if (!anon(v)) continue;
      const str = JSON.stringify(v),
        seq = q.design.get(r.design).seq + 1;
      q.putKey.run(r.design, r.k, str, seq);
      q.bytes.run(Buffer.byteLength(str) - Buffer.byteLength(r.v), r.design);
      q.touch.run(Date.now(), seq, r.design);
      changed.push({ design: r.design, k: r.k, v, seq });
    }
    for (const r of q.snapsNaming.all(needle)) {
      const keys = JSON.parse(r.data);
      let hit = false;
      for (const [k, v] of Object.entries(keys)) if (k.startsWith('c:') && anon(v)) hit = true;
      if (hit) {
        const str = JSON.stringify(keys);
        q.setSnapData.run(str, Buffer.byteLength(str), r.id);
      }
    }
  });
  return changed;
}
// Prometheus text format.
function metricsText() {
  const L = [],
    add = (name, type, help, rows) => {
      L.push(`# HELP ${name} ${help}`, `# TYPE ${name} ${type}`);
      for (const [labels, v] of rows) L.push(`${name}${labels ? `{${labels}}` : ''} ${v}`);
    };
  add(
    'draftboard_requests_total',
    'counter',
    'Requests by route and status.',
    [...stats.requests].map(([k, n]) => {
      const i = k.lastIndexOf('|');
      return [`route="${k.slice(0, i)}",status="${k.slice(i + 1)}"`, n];
    }),
  );
  L.push('# HELP draftboard_request_seconds How long requests took.', '# TYPE draftboard_request_seconds histogram');
  for (const [route, h] of stats.latency) {
    let c = 0;
    LAT.forEach((le, i) => {
      c += h.b[i];
      L.push(`draftboard_request_seconds_bucket{route="${route}",le="${le}"} ${c}`);
    });
    L.push(
      `draftboard_request_seconds_bucket{route="${route}",le="+Inf"} ${h.n}`,
      `draftboard_request_seconds_sum{route="${route}"} ${h.sum.toFixed(6)}`,
      `draftboard_request_seconds_count{route="${route}"} ${h.n}`,
    );
  }
  add('draftboard_live_connections', 'gauge', 'People connected to shared designs.', [['', sseCount]]);
  add('draftboard_designs', 'gauge', 'Shared designs, including recently deleted ones.', [['', q.count.get().n]]);
  add('draftboard_storage_bytes', 'gauge', 'Storage used by designs, versions, templates and images.', [['', q.totalBytes.get().n]]);
  add('draftboard_storage_limit_bytes', 'gauge', 'The storage limit.', [['', LIMITS.storage]]);
  add('draftboard_editor_errors_total', 'counter', 'Errors reported by editors.', [['', stats.clientErrors]]);
  add('draftboard_last_backup_timestamp_seconds', 'gauge', 'When the last good backup was made (0 for none).', [
    ['', Math.round(stats.backupAt / 1000)],
  ]);
  add('draftboard_backup_failures_total', 'counter', 'Backups that failed.', [['', stats.backupFailed]]);
  add('draftboard_event_loop_p99_seconds', 'gauge', 'How long the server was too busy to answer, 99th percentile.', [
    ['', (loop.percentile(99) / 1e9).toFixed(4)],
  ]);
  add('process_resident_memory_bytes', 'gauge', 'Memory in use.', [['', process.memoryUsage.rss()]]);
  add('process_start_time_seconds', 'gauge', 'When the server started.', [['', Math.round(stats.started / 1000)]]);
  return L.join('\n') + '\n';
}
// Other people only ever see a peer id derived from a browser's private client id, so nobody can
// connect, write or set presence as someone else's browser.
const PEER_KEY = crypto.randomBytes(32);
const peerOf = (client) => crypto.createHmac('sha256', PEER_KEY).update(client).digest('base64url').slice(0, 16);

// ---------- routes ----------
async function handle(req, res) {
  let url;
  try {
    url = new URL(req.url, 'http://x');
  } catch (_) {
    throw new HttpError(400, 'Bad address');
  }
  const p = url.pathname,
    m = req.method === 'HEAD' ? 'GET' : req.method; // uptime monitors often ask with HEAD
  // For uptime monitors and load balancers, before sign-in and the host check. They say nothing about the team or its designs.
  if (m === 'GET' && p === '/healthz') return send(res, 200, { ok: true });
  if (m === 'GET' && p === '/readyz') {
    let ok = false;
    try {
      ok = q.ping.get().ok === 1;
      fs.accessSync(path.dirname(DATA), fs.constants.W_OK);
    } catch (_) {
      ok = false;
    }
    return send(res, ok && !stopping ? 200 : 503, { ok: ok && !stopping });
  }
  if (!hostOk(req.headers.host)) {
    const h = String(req.headers.host || '').slice(0, 100);
    if (!warnedHosts.has(h) && warnedHosts.size < 20) {
      warnedHosts.add(h);
      log(`refused a request for host "${h}". If that is your address, add it to DRAFTBOARD_HOSTS.`);
    }
    throw new HttpError(421, 'Unknown host. The server admin can add it to DRAFTBOARD_HOSTS.');
  }
  if (m === 'GET' && (p === '/' || p === '/index.html')) {
    const h = {
      ...BASE_HEADERS,
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': csp,
      'cache-control': 'no-cache',
      etag: tag,
      vary: 'accept-encoding',
    };
    if (req.headers['if-none-match'] === tag) {
      res.writeHead(304, h);
      return res.end();
    }
    const ae = String(req.headers['accept-encoding'] || ''),
      enc = /\bbr\b/.test(ae) ? 'br' : /\bgzip\b/.test(ae) ? 'gzip' : '',
      out = enc === 'br' ? pageBr : enc ? pageGz : page;
    res.writeHead(200, { ...h, ...(enc ? { 'content-encoding': enc } : {}), 'content-length': out.length });
    return res.end(req.method === 'HEAD' ? undefined : out);
  }
  if (m === 'GET' && p === '/robots.txt')
    return send(res, 200, Buffer.from('User-agent: *\nDisallow: /\n'), { 'content-type': 'text/plain; charset=utf-8' }); // a team's private server doesn't belong in search results
  if (m === 'GET' && (p === '/favicon.ico' || p === '/favicon.svg'))
    return send(res, 200, ICON, {
      'content-type': 'image/svg+xml',
      'cache-control': 'public, max-age=86400',
      'content-security-policy': PAGE_CSP,
    });
  if (m === 'GET' && OWN_FONTS && /^\/fonts\/[a-z0-9-]{1,80}\.(css|woff2)$/.test(p)) {
    let f;
    try {
      f = fs.readFileSync(path.join(FONT_DIR, p.slice(7)));
    } catch (_) {
      throw new HttpError(404, 'Not found');
    }
    return send(res, 200, f, {
      'content-type': p.endsWith('.css') ? 'text/css; charset=utf-8' : 'font/woff2',
      'cache-control': p.endsWith('.css') ? 'public, max-age=3600' : 'public, max-age=31536000, immutable',
    });
  }
  if (m === 'GET' && p === '/metrics' && METRICS_TOKEN) {
    const t = /^Bearer (.+)$/.exec(req.headers.authorization || '');
    if (!t || !crypto.timingSafeEqual(sha(t[1]), sha(METRICS_TOKEN))) {
      if (!allow('auth:' + clientIp(req), 0.2, 10)) throw new HttpError(429, 'Too many sign-in attempts');
      throw new HttpError(401, 'Sign in needed');
    }
    return send(res, 200, Buffer.from(metricsText()), { 'content-type': 'text/plain; version=0.0.4; charset=utf-8' });
  }
  if (!p.startsWith('/api/')) throw new HttpError(404, 'Not found');

  const ip = clientIp(req);
  const who = whoIs(req);
  if (!who) {
    if (req.headers.authorization) tooMany('sign-in', 50, 5, (n) => `${n} failed sign-ins in 5 minutes. Someone may be guessing tokens.`);
    if (!allow('auth:' + ip, 0.2, 10)) throw new HttpError(429, 'Too many sign-in attempts');
    throw new HttpError(401, 'Sign in needed');
  }
  const rk = who.user ? 'u:' + who.user : 'ip:' + ip;
  if (!allow('req:' + rk, 60, 600)) throw new HttpError(429, 'Slow down');
  // Browsers can't add this header to a cross-site request without asking first, and we never say yes.
  if (m !== 'GET' && req.headers['x-draftboard'] !== '1') throw new HttpError(403, 'Missing request header');
  const origin = req.headers.origin;
  if (origin && m !== 'GET') {
    let ok = false;
    try {
      ok = new URL(origin).host === String(req.headers.host || '').toLowerCase();
    } catch (_) {}
    if (!ok) throw new HttpError(403, 'Cross-site request');
  }
  const user = who.user;
  req.who = user;

  if (m === 'GET' && p === '/api/health')
    return send(res, 200, {
      app: 'draftboard',
      version: VERSION,
      user,
      perms: PERMS(),
      admin: ADMINS.has(user) || !PERMS(),
      telemetry: TELEMETRY,
      ...(PRIVACY_URL ? { privacy: PRIVACY_URL } : {}),
      ...(TERMS_URL ? { terms: TERMS_URL } : {}),
    });

  // ---- usage counts and error reports from the editor ----
  if (p === '/api/telemetry' && m === 'POST') {
    if (!TELEMETRY) return send(res, 202, { ok: false });
    if (!allow('tm:' + rk, 0.5, 30)) return send(res, 202, { ok: false });
    const b = await json(req, 8000);
    if (typeof b.event === 'string' && EVENTS.has(b.event)) {
      countUse(b.event);
      return send(res, 202, { ok: true });
    }
    if (typeof b.error === 'string' && b.error) {
      stats.clientErrors++;
      const one = (v, n) =>
        text(v, n)
          .replace(/data:[^\s'")]+/g, 'data:…')
          .replace(/[\r\n]+/g, ' ⏎ ');
      write('error', 'editor error', {
        error: one(b.error, 300),
        at: one(b.at, 600),
        browser: one(b.ua, 200),
        version: one(b.version, 20),
      });
      tooMany('editor-errors', 20, 10, (n) => `${n} errors in people's editors in 10 minutes. Latest: ${one(b.error, 120)}`);
      return send(res, 202, { ok: true });
    }
    if (typeof b.boot === 'number' && b.boot > 0 && b.boot < 600000) {
      record('editor start', 200, b.boot / 1000);
      return send(res, 202, { ok: true });
    }
    throw new HttpError(400, 'Bad report');
  }
  if (p === '/api/stats' && m === 'GET') {
    if (PERMS() && !ADMINS.has(user)) throw new HttpError(403, 'Only a server admin can see usage');
    const since = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10),
      t = q.totalBytes.get().n;
    return send(res, 200, {
      since,
      events: q.useSince.all(since),
      days: q.useDays.all(since),
      designs: q.count.get().n,
      storage: { used: t, limit: LIMITS.storage },
      people: sseCount,
      errors: stats.clientErrors,
      lastBackup: stats.backupAt || null,
      telemetry: TELEMETRY,
    });
  }

  // ---- my data: a copy of it, and erasing it ----
  if (p === '/api/me' || p === '/api/me/export') {
    if (!user)
      throw new HttpError(400, "Everyone shares one sign-in on this server, so it can't tell whose data is whose. Ask whoever runs it.");
    const d = q.myDesigns.all(user),
      t = q.myTemplates.all(user),
      mem = q.myMemberships.all(user);
    if (p === '/api/me' && m === 'GET')
      return send(res, 200, {
        user,
        designs: d.filter((x) => !x.deleted).length,
        deletedDesigns: d.filter((x) => x.deleted).length,
        templates: t.length,
        sharedWithMe: mem.length,
      });
    if (p === '/api/me/export' && m === 'GET') {
      if (!allow('x:' + rk, 1 / 60, 3)) throw new HttpError(429, 'Slow down');
      const full = d.map((x) => {
        const keys = {};
        for (const r of q.keys.iterate(x.id)) keys[r.k] = JSON.parse(r.v);
        return { ...x, keys };
      });
      return send(
        res,
        200,
        {
          app: 'draftboard',
          kind: 'personal-data',
          exported: new Date().toISOString(),
          user,
          designs: full,
          templates: t.map((x) => ({ ...x, ...JSON.parse(q.tplGet.get(x.id).data) })),
          sharedWithMe: mem,
          versionsISaved: q.myVersions.all(user, user),
        },
        { 'content-disposition': 'attachment; filename="draftboard-my-data.json"' },
      );
    }
    if (p === '/api/me' && m === 'DELETE') {
      const b = await json(req, 2000);
      if (b.confirm !== user) throw new HttpError(400, 'Type your name exactly to confirm');
      const changed = eraseUser(user);
      for (const x of d) {
        broadcast(x.id, 'deleted', {});
        const r = rooms.get(x.id);
        if (r) {
          for (const c of r.clients.values()) hangUp(c);
          rooms.delete(x.id);
        }
      }
      for (const c of changed) broadcast(c.design, 'change', { k: c.k, v: c.v, seq: c.seq, from: '' });
      gcAssets(true);
      db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      log('a person erased their data');
      return send(res, 200, { ok: true, designs: d.length, templates: t.length, comments: changed.length });
    }
    throw new HttpError(405, 'Not allowed');
  }

  if (p === '/api/designs') {
    if (m === 'GET' && url.searchParams.get('trash') === '1') {
      q.purge.run(Date.now() - LIMITS.trashDays * 864e5);
      return send(res, 200, {
        designs: q.trash
          .all()
          .filter((r) => roleOf(r, user) === 'owner')
          .map((r) => ({ id: r.id, name: r.name, updated: r.updated, deleted: r.deleted, deletedBy: r.deleted_by })),
      });
    }
    if (m === 'GET') {
      const offset = Math.max(0, Math.min(LIMITS.designs, parseInt(url.searchParams.get('offset') || '0', 10) || 0));
      const limit = Math.max(1, Math.min(200, parseInt(url.searchParams.get('limit') || '200', 10) || 200));
      const mine = new Map(q.myRoles.all(user).map((r) => [r.design, r.role])),
        out = [];
      let seen = 0,
        hasMore = false;
      for (const r of q.list.iterate()) {
        const role =
          !PERMS() || ADMINS.has(user) || r.created_by === user
            ? 'owner'
            : mine.get(r.id) || (r.general === 'edit' ? 'editor' : r.general === 'view' ? 'viewer' : null);
        if (!role) continue;
        if (seen++ < offset) continue;
        if (out.length >= limit) {
          hasMore = true;
          break;
        }
        out.push({ id: r.id, name: r.name, updated: r.updated, thumb: r.thumb, role, owner: r.created_by });
      }
      return send(res, 200, { designs: out, hasMore });
    }
    if (m === 'POST') {
      if (!allow('c:' + rk, 0.2, 20)) throw new HttpError(429, 'Slow down');
      const b = await json(req, LIMITS.createBody);
      if (q.count.get().n >= LIMITS.designs) throw new HttpError(507, 'The server has reached its design limit');
      const keys = isObj(b.keys) ? Object.entries(b.keys) : [];
      if (!keys.length || keys.length > LIMITS.keysPerDesign) throw new HttpError(400, 'Bad design');
      for (const [k, v] of keys)
        if (!KEY.test(k) || !checkValue(k, v, user) || v === null || jsonLen(v) > LIMITS.value)
          throw new HttpError(400, `Bad part: ${k.slice(0, 50)}`);
      if (!keys.some(([k]) => k === 'meta')) throw new HttpError(400, 'Bad design');
      const id = newId(),
        now = Date.now(),
        name = text(b.keys.meta.name, 120) || 'Untitled design';
      let total = 0;
      for (const [, v] of keys) total += jsonLen(v);
      if (total > LIMITS.design) throw new HttpError(413, 'This design is too large to share');
      if (q.totalBytes.get().n + total > LIMITS.storage) throw new HttpError(507, 'Storage is full');
      tx(() => {
        q.insertDesign.run(id, name, now, now, user);
        let s = 0;
        for (const [k, v] of keys) q.putKey.run(id, k, JSON.stringify(v), ++s);
        q.touch.run(now, s, id);
        q.bytes.run(total, id);
      });
      log(`${user || 'someone'} shared design ${id}`);
      countUse('design-shared');
      return send(res, 201, { id });
    }
  }

  let mm;
  if ((mm = /^\/api\/designs\/([^/]+)\/versions(?:\/([^/]+))?$/.exec(p))) {
    const id = mm[1],
      vid = mm[2];
    if (!DID.test(id)) throw new HttpError(404, 'Not found');
    const d = q.design.get(id);
    if (!d || d.deleted) throw new HttpError(404, 'Not found');
    const role = roleOf(d, user);
    need(role, 'viewer');
    if (!vid && m === 'GET')
      return send(res, 200, {
        versions: q.snapList
          .all(id)
          .map((r) => ({ id: r.id, created: r.created, by: r.by, label: r.label, auto: !!r.auto, bytes: r.bytes })),
      });
    if (!vid && m === 'POST') {
      need(role, 'editor');
      if (!allow('v:' + rk, 0.2, 5)) throw new HttpError(429, 'Slow down');
      const b = await json(req, 2000),
        v = snapshot(id, user, typeof b.label === 'string' ? b.label : '', false);
      if (!v) throw new HttpError(507, 'Storage is full');
      return send(res, 201, { id: v });
    }
    if (vid && m === 'GET') {
      if (!/^[a-f0-9]{20}$/.test(vid)) throw new HttpError(404, 'Not found');
      const r = q.snapGet.get(vid, id);
      if (!r) throw new HttpError(404, 'Not found');
      const body2 = Buffer.from(`{"keys":${r.data}}`);
      res.writeHead(200, { ...BASE_HEADERS, 'content-type': 'application/json; charset=utf-8', 'content-length': body2.length });
      return res.end(body2);
    }
    throw new HttpError(405, 'Not allowed');
  }
  if ((mm = /^\/api\/designs\/([^/]+)(\/[a-z]+)?$/.exec(p))) {
    const id = mm[1],
      sub = mm[2] || '';
    if (!DID.test(id)) throw new HttpError(404, 'Not found');
    const d = q.design.get(id);
    if (!d) throw new HttpError(404, 'Not found');
    const role = roleOf(d, user);
    if (sub === '/restore' && m === 'POST') {
      need(role, 'owner');
      q.restore.run(id);
      log(`${user || 'someone'} restored design ${id}`);
      return send(res, 200, { ok: true });
    }
    if (sub === '' && m === 'DELETE' && url.searchParams.get('permanent') === '1') {
      need(role, 'owner');
      if (!d.deleted) throw new HttpError(409, 'This design was restored and is no longer in Recently deleted');
      q.hardDelete.run(id);
      log(`${user || 'someone'} permanently deleted design ${id}`);
      return send(res, 200, { ok: true });
    }
    if (d.deleted) {
      if (!role) throw new HttpError(404, 'Not found');
      throw new HttpError(410, 'This design was deleted. Restore it from Shared designs › Recently deleted.');
    }
    need(role, 'viewer');
    if (sub === '/access') {
      if (m === 'GET')
        return send(res, 200, {
          perms: PERMS(),
          owner: d.created_by,
          general: d.general,
          members: q.members.all(id),
          canManage: role === 'owner',
          admins: role === 'owner' ? [...ADMINS] : [],
          users: role === 'owner' ? tokens.map((t) => t.user).filter(Boolean) : [],
        });
      if (m === 'PUT') {
        need(role, 'owner');
        if (!PERMS()) throw new HttpError(400, 'Per-design access needs named users');
        const b = await json(req, 20000);
        if (!['edit', 'view', 'none'].includes(b.general) || !Array.isArray(b.members) || b.members.length > 200)
          throw new HttpError(400, 'Bad access settings');
        const ms = b.members
          .map((x) => ({
            user: typeof x?.user === 'string' && x.user.trim().length <= LIMITS.name ? x.user.trim() : '',
            role: x?.role === 'viewer' ? 'viewer' : x?.role === 'editor' ? 'editor' : '',
          }))
          .filter((x) => x.user && x.role && x.user !== d.created_by);
        tx(() => {
          q.setGeneral.run(b.general, id);
          q.clearMembers.run(id);
          for (const x of new Map(ms.map((x) => [x.user, x])).values()) q.addMember.run(id, x.user, x.role);
        });
        log(`${user || 'someone'} changed who can open design ${id}`);
        recheckRoom(id);
        return send(res, 200, { ok: true });
      }
    }

    if (sub === '' && m === 'GET') {
      const keys = {};
      for (const r of q.keys.iterate(id)) keys[r.k] = { v: JSON.parse(r.v), seq: r.seq };
      return send(res, 200, { id, keys, role });
    }
    if (sub === '' && m === 'DELETE') {
      need(role, 'owner');
      // Deleting moves a design to Recently deleted for DRAFTBOARD_TRASH_DAYS days, so one click can't lose a team's work.
      q.softDelete.run(Date.now(), user, id);
      broadcast(id, 'deleted', {});
      const r = rooms.get(id);
      if (r) {
        for (const c of r.clients.values()) hangUp(c);
        rooms.delete(id);
      }
      log(`${user || 'someone'} moved design ${id} to Recently deleted`);
      return send(res, 200, { ok: true });
    }
    if (sub === '/thumb' && m === 'PUT') {
      need(role, 'editor');
      const b = await json(req, 100000);
      if (typeof b.thumb !== 'string' || b.thumb.length > 40000 || !/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(b.thumb))
        throw new HttpError(400, 'Bad thumbnail');
      q.thumb.run(b.thumb, id);
      return send(res, 200, { ok: true });
    }
    if (sub === '/write' && m === 'POST') {
      need(role, 'editor');
      if (!allow('w:' + rk, 40, 400)) throw new HttpError(429, 'Slow down');
      const b = await json(req, LIMITS.writeBody);
      if (typeof b.client !== 'string' || !CLIENT.test(b.client) || !Array.isArray(b.writes) || !b.writes.length || b.writes.length > 5000)
        throw new HttpError(400, 'Bad write');
      for (const w of b.writes) {
        if (!isObj(w) || typeof w.k !== 'string' || !KEY.test(w.k) || !checkValue(w.k, w.v, user) || (w.v && jsonLen(w.v) > LIMITS.value))
          throw new HttpError(400, `Bad part: ${text(w && w.k, 50, 'unnamed')}`);
      }
      const now = Date.now(),
        out = [];
      const grow = b.writes.reduce((n, w) => n + (w.v ? jsonLen(w.v) : 0), 0);
      if (q.totalBytes.get().n + grow > LIMITS.storage) throw new HttpError(507, 'Storage is full');
      // A version of the design as it was, saved before the first change in each period.
      if (now - (q.snapLast.get(id).t || 0) > LIMITS.snapshotMinutes * 60000) snapshot(id, user, '', true);
      tx(() => {
        let seq = q.design.get(id).seq,
          count = q.keyCount.get(id).n,
          delta = 0;
        for (const w of b.writes) {
          let v = w.v;
          const old = q.key.get(id, w.k);
          if (v && w.patch === true && old) v = { ...JSON.parse(old.v), ...v };
          seq++;
          const str = v === null ? '' : JSON.stringify(v);
          if (Buffer.byteLength(str) > LIMITS.value) throw new HttpError(413, 'One part of this design is too large'); // small changes can add up
          delta += Buffer.byteLength(str) - (old ? Buffer.byteLength(old.v) : 0);
          if (v === null) {
            if (old) count--;
            q.delKey.run(id, w.k);
          } else {
            if (!old && ++count > LIMITS.keysPerDesign) throw new HttpError(507, 'This design has too many parts');
            q.putKey.run(id, w.k, str, seq);
          }
          if (w.k === 'meta' && typeof v.name === 'string') q.rename.run(v.name.slice(0, 120), id);
          out.push({ k: w.k, v, seq });
        }
        if (delta > 0 && q.designBytes.get(id).bytes + delta > LIMITS.design) throw new HttpError(507, 'This design is too large');
        q.bytes.run(delta, id);
        q.touch.run(now, seq, id);
      });
      const from = peerOf(b.client);
      for (const o of out) broadcast(id, 'change', { ...o, from });
      return send(res, 200, { acks: out.map((o) => ({ k: o.k, seq: o.seq })) });
    }
    if (sub === '/presence' && m === 'POST') {
      if (!allow('p:' + rk, 30, 60)) return send(res, 202, { ok: false });
      const b = await json(req, 4096);
      if (typeof b.client !== 'string' || !CLIENT.test(b.client)) throw new HttpError(400, 'Bad presence');
      const r = rooms.get(id),
        pr = { peer: peerOf(b.client) };
      for (const k of ['pg', 'ed']) if (typeof b[k] === 'string') pr[k] = b[k].slice(0, 40);
      for (const k of ['x', 'y'])
        if (typeof b[k] === 'number' && Number.isFinite(b[k])) pr[k] = Math.round(Math.max(-1e5, Math.min(1e5, b[k])));
      if (Array.isArray(b.sel))
        pr.sel = b.sel
          .filter((s) => typeof s === 'string')
          .slice(0, 20)
          .map((s) => s.slice(0, 40));
      if (typeof b.c === 'string' && /^#[0-9a-f]{6}$/i.test(b.c)) pr.c = b.c;
      // A signed-in name is used when we have one; otherwise the name the person typed, which is display only.
      pr.n = user || (typeof b.n === 'string' ? b.n.slice(0, 40) : '') || 'Someone';
      const conn = r && r.clients.get(b.client);
      if (!conn || conn.user !== user) return send(res, 202, { ok: false });
      r.presence.set(b.client, pr);
      broadcast(id, 'presence', pr);
      return send(res, 200, { ok: true });
    }
    if (sub === '/events' && m === 'GET') {
      const client = url.searchParams.get('client') || '';
      if (!CLIENT.test(client)) throw new HttpError(400, 'Bad client');
      const open = rooms.get(id);
      if (sseCount >= LIMITS.sseTotal || (open && open.clients.size >= LIMITS.ssePerDesign))
        throw new HttpError(503, 'Too many people connected');
      const r = room(id),
        prev = r.clients.get(client);
      if (prev) {
        if (prev.user !== user) throw new HttpError(409, 'Client id in use');
        hangUp(prev);
      }
      if (user && [...r.clients].filter(([c, x]) => x.user === user && c !== client).length >= LIMITS.ssePerPerson)
        throw new HttpError(503, 'You have this design open in too many places');
      res.writeHead(200, { ...BASE_HEADERS, 'content-type': 'text/event-stream; charset=utf-8', 'x-accel-buffering': 'no' });
      res.write(': connected\n\n');
      const me = peerOf(client);
      res.write(`event: hello\ndata: ${JSON.stringify({ peer: me })}\n\n`);
      for (const [c, pr] of r.presence) if (c !== client) res.write(`event: presence\ndata: ${JSON.stringify(pr)}\n\n`);
      res.on('error', () => {});
      const entry = { res, user };
      r.clients.set(client, entry);
      sseCount++;
      req.socket.setTimeout(0);
      res.on('close', () => {
        sseCount--;
        if (r.clients.get(client) === entry) {
          r.clients.delete(client);
          r.presence.delete(client);
          broadcast(id, 'leave', { peer: me });
        }
        if (!r.clients.size && rooms.get(id) === r) rooms.delete(id);
      });
      return;
    }
    throw new HttpError(405, 'Not allowed');
  }

  // ---- team templates and brand kit ----
  const isAdmin = !PERMS() || ADMINS.has(user),
    brandOpen = !ADMINS.size;
  if (p === '/api/templates') {
    if (m === 'GET')
      return send(res, 200, {
        templates: q.tplList
          .all()
          .map((r) => ({ id: r.id, name: r.name, w: r.w, h: r.h, thumb: r.thumb, by: r.by, canDelete: isAdmin || r.by === user })),
      });
    if (m === 'POST') {
      if (!allow('t:' + rk, 0.2, 10)) throw new HttpError(429, 'Slow down');
      const b = await json(req, 4 * MB);
      if (q.tplCount.get().n >= LIMITS.templates) throw new HttpError(507, 'The template library is full');
      if (!isObj(b.page) || !Array.isArray(b.page.els) || b.page.els.length > 5000 || !depthOk(b.page))
        throw new HttpError(400, 'Bad template');
      const dim = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(20000, v) : 1),
        w = Math.round(dim(b.w)),
        h = Math.round(dim(b.h));
      if (!(w >= 16 && w <= 8000 && h >= 16 && h <= 8000)) throw new HttpError(400, 'Bad template size');
      const assets = {};
      for (const [k, v] of Object.entries(isObj(b.assets) ? b.assets : {})) {
        if (!/^[A-Za-z0-9_-]{1,40}$/.test(k) || !isObj(v) || !checkValue('a:' + k, v, user)) throw new HttpError(400, 'Bad template image');
        assets[k] = { blob: v.blob, w: dim(v.w), h: dim(v.h), ...(typeof v.f === 'string' ? { f: v.f.slice(0, 60) } : {}) };
      }
      const thumb =
        typeof b.thumb === 'string' && b.thumb.length <= 40000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(b.thumb) ? b.thumb : '';
      const data = JSON.stringify({ page: b.page, assets }),
        size = Buffer.byteLength(data),
        id = newId();
      if (q.totalBytes.get().n + size > LIMITS.storage) throw new HttpError(507, 'Storage is full');
      q.tplAdd.run(id, text(b.name, 60) || 'Template', Date.now(), user, w, h, thumb, size, data);
      log(`${user || 'someone'} added template ${id}`);
      countUse('template-saved');
      return send(res, 201, { id });
    }
  }
  if ((mm = /^\/api\/templates\/([a-f0-9]{20})$/.exec(p))) {
    const t = q.tplGet.get(mm[1]);
    if (!t) throw new HttpError(404, 'Not found');
    if (m === 'GET') {
      const x = JSON.parse(t.data);
      return send(res, 200, { name: t.name, w: t.w, h: t.h, page: x.page, assets: x.assets });
    }
    if (m === 'DELETE') {
      if (!isAdmin && t.by !== user) throw new HttpError(403, 'Only the person who added it or a server admin can delete it');
      q.tplDel.run(t.id);
      return send(res, 200, { ok: true });
    }
  }
  if (p === '/api/brand') {
    if (m === 'GET') {
      const r = q.brandGet.get();
      return send(res, 200, { brand: r ? JSON.parse(r.data) : null, canEdit: isAdmin || brandOpen });
    }
    if (m === 'PUT') {
      if (!isAdmin && !brandOpen) throw new HttpError(403, 'Only the server admins can change the team brand kit');
      const b = await json(req, 200000);
      if (!isObj(b.ds) || !depthOk(b.ds) || !Array.isArray(b.logos) || b.logos.length > 24) throw new HttpError(400, 'Bad brand kit');
      const logos = b.logos.map((l) => {
        if (!isObj(l) || !checkValue('a:x', { blob: l.blob }, user)) throw new HttpError(400, 'Bad logo');
        const dim = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(20000, v) : 1);
        return { blob: l.blob, w: dim(l.w), h: dim(l.h), name: text(l.name, 60) || 'Logo' };
      });
      const data = JSON.stringify({ ds: b.ds, logos }),
        size = Buffer.byteLength(data);
      if (size > 150000) throw new HttpError(413, 'Brand kit too large');
      const prev = q.brandGet.get(),
        delta = size - (prev ? Buffer.byteLength(prev.data) : 0);
      if (delta > 0 && q.totalBytes.get().n + delta > LIMITS.storage) throw new HttpError(507, 'Storage is full');
      q.brandPut.run(data, Date.now(), user);
      log(`${user || 'someone'} updated the team brand kit`);
      return send(res, 200, { ok: true });
    }
  }

  if (p === '/api/assets' && m === 'POST') {
    if (!allow('a:' + rk, 2, 40)) throw new HttpError(429, 'Slow down');
    const buf = await body(req, LIMITS.asset);
    const type = sniff(buf);
    if (!type) throw new HttpError(415, 'Only PNG, JPEG, GIF, WebP and SVG images, and WOFF2, WOFF, TTF and OTF fonts');
    if (type.startsWith('font/') && buf.length > 5 * MB) throw new HttpError(413, 'Fonts can be up to 5 MB');
    const id = crypto.createHash('sha256').update(buf).digest('hex');
    if (!q.hasAsset.get(id)) {
      if (q.totalBytes.get().n + buf.length > LIMITS.storage) throw new HttpError(507, 'Storage is full');
      q.putAsset.run(id, type, buf.length, buf, Date.now(), user);
    } else q.touchAsset.run(Date.now(), id);
    if (user) q.addAssetUploader.run(id, user);
    return send(res, 201, { id });
  }
  if ((mm = /^\/api\/assets\/([a-f0-9]{64})$/.exec(p)) && m === 'GET') {
    const a = q.asset.get(mm[1]);
    if (!a || !canReadAsset(mm[1], a.uploaded_by, user)) throw new HttpError(404, 'Not found');
    // Served only as data for the app to read: never rendered as a page, and SVG can't run anything.
    return send(res, 200, Buffer.from(a.bytes), {
      'content-type': a.type,
      'content-disposition': 'attachment',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      'cache-control': 'private, max-age=31536000, immutable',
    });
  }

  throw new HttpError(404, 'Not found');
}

const server = http.createServer((req, res) => {
  const t0 = performance.now(),
    id = crypto.randomBytes(6).toString('hex'),
    path0 = req.url.split('?')[0];
  let route = routeOf(req.method, path0);
  if (!KNOWN_ROUTE.test(route)) route = 'other';
  res.setHeader('x-request-id', id);
  res.on('close', () => {
    if (route.endsWith('/events')) return; // stays open for as long as the design does
    const s = (performance.now() - t0) / 1000;
    record(route, res.statusCode, s);
    if (ACCESS_LOG && route !== 'other')
      write('info', 'request', { id, route, status: res.statusCode, ms: Math.round(s * 1000), ...(req.who ? { user: req.who } : {}) });
  });
  handle(req, res).catch((e) => {
    const status = e instanceof HttpError ? e.status : 500;
    if (status === 500) {
      write('error', 'request failed', { id, route, error: String((e && e.stack) || e).slice(0, 2000) });
      tooMany('errors', 5, 5, (n) => `${n} requests failed in 5 minutes. Latest: ${route}: ${String((e && e.message) || e).slice(0, 200)}`);
    }
    const asPage = !path0.startsWith('/api/') && /\btext\/html\b/.test(req.headers.accept || '');
    if (asPage && status === 404)
      return send(res, 404, errorPage(404, 'There is nothing here', 'The address may be mistyped, or the page may have moved.'), {
        'content-type': 'text/html; charset=utf-8',
        'content-security-policy': PAGE_CSP,
      });
    if (asPage && status >= 500)
      return send(
        res,
        status,
        errorPage(
          status,
          'Something went wrong',
          `Try again in a moment. If it keeps happening, tell whoever runs this server, and quote ${id}.`,
        ),
        { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': PAGE_CSP },
      );
    send(res, status, { error: status === 500 ? 'Server error' : e.message, ...(status === 500 ? { id } : {}) });
  });
});
server.headersTimeout = 15000;
server.requestTimeout = 120000;
server.keepAliveTimeout = 5000;
server.maxHeadersCount = 60;
server.listen(PORT, HOST, () => {
  log(`Draftboard on http://${HOST.includes(':') ? `[${HOST}]` : HOST}:${PORT}  data: ${DATA}`);
  if (oldNode(process.versions.node))
    write('warn', `Node.js ${process.versions.node} has known security holes. Update to 22.24, 24.24 or 26.15, or later in those lines.`);
  log(`sign-in: ${USER_HEADER ? `proxy header ${USER_HEADER}` : tokens.length ? `${tokens.length} token(s)` : 'NONE (local trial mode)'}`);
  if (!LOOPBACK)
    log('Listening beyond this computer. Put HTTPS in front of it (see README) so tokens and designs are encrypted in transit.');
});
// Stops taking new requests, lets the ones in progress finish (for up to 5 seconds), then closes the database cleanly.
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  log('stopping');
  for (const r of rooms.values()) for (const c of r.clients.values()) c.res.end();
  const end = () => {
    try {
      db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      db.close();
    } catch (_) {}
    process.exit(code);
  };
  server.close(end);
  server.closeIdleConnections();
  setTimeout(end, 5000).unref();
}
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
// A bug nobody caught leaves the server in an unknown state: say so, then exit so the service manager starts a clean one.
for (const ev of ['uncaughtException', 'unhandledRejection'])
  process.on(ev, async (e) => {
    write('error', 'crashed', { why: String((e && e.stack) || e).slice(0, 2000) });
    await alert('crash', `the server crashed and is restarting: ${String((e && e.message) || e).slice(0, 200)}`);
    stop(1);
  });
