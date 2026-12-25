// Checks that a running copy of Draftboard is healthy. Used after each deploy and by the uptime check.
//
//   node scripts/check-live.mjs https://draftboard.screenside.ca/ [--commit <id>] [--wait <seconds>]
//   node scripts/check-live.mjs https://draftboard.example.com/ --server
//
// --commit waits for that version to be live. --server checks a team server instead of the public copy.
import path from 'node:path';
import tls from 'node:tls';
import { fileURLToPath } from 'node:url';

const TIMEOUT = 15000;
const DAY = 864e5;

export async function check(base, { server = false, commit = '' } = {}) {
  const site = new URL(base);
  const problems = [];
  const get = async (p, options) => {
    const t = Date.now();
    try {
      const r = await fetch(new URL(p, site), { signal: AbortSignal.timeout(TIMEOUT), cache: 'no-store', ...options });
      return { status: r.status, url: r.url, headers: r.headers, text: await r.text(), ms: Date.now() - t };
    } catch (e) {
      problems.push(`${p}: ${e.cause?.code || e.cause?.message || e.message}`);
      return null;
    }
  };
  const expect = (ok, message) => ok || problems.push(message);

  if (server) {
    const live = await get('/healthz');
    if (live) expect(live.status === 200, `/healthz answered ${live.status}`);
    const ready = await get('/readyz');
    if (ready) expect(ready.status === 200, `/readyz answered ${ready.status}: the server is up but can't use its database`);
    const api = await get('/api/designs');
    if (api) expect(api.status === 401, `/api/designs answered ${api.status} without a sign-in; it must be 401`);
  }
  const home = await get(server ? '/' : '/editor/');
  if (home) {
    expect(home.status === 200, `the editor answered ${home.status}`);
    expect(home.ms < 8000, `the editor took ${home.ms} ms`);
    expect(/<title>Draftboard/.test(home.text) && home.text.trimEnd().endsWith('</html>'), 'the editor page is not complete');
    const csp = server
      ? home.headers.get('content-security-policy')
      : /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(home.text)?.[1];
    expect(csp && /script-src '?sha256-/.test(csp), 'the editor has lost its security policy');
  }
  if (!server) {
    const front = await get('/');
    if (front) expect(front.status === 200 && /class="mat"/.test(front.text), 'the front page is not complete');
    for (const p of ['/privacy/', '/terms/', '/accessibility/', '/robots.txt', '/sitemap.xml', '/og.png', '/favicon.ico']) {
      const r = await get(p);
      if (r) expect(r.status === 200, `${p} answered ${r.status}`);
    }
    const missing = await get('/no-such-page');
    if (missing)
      expect(
        missing.status === 404 && /There is no page here/.test(missing.text),
        `a missing page answered ${missing.status} without the site's own 404 page`,
      );
    const sec = await get('/.well-known/security.txt');
    const until = Date.parse(/^Expires: (.+)$/m.exec(sec?.text || '')?.[1]);
    if (sec)
      expect(
        until > Date.now() + 30 * DAY,
        'security.txt is missing or expires within 30 days: run the publish workflow again to renew it',
      );
    if (commit) {
      const v = await get('/version.json');
      let now = null;
      try {
        now = JSON.parse(v.text).commit;
      } catch {
        /* reported below */
      }
      expect(now === commit, `the live copy is ${now || 'unknown'}, not ${commit}`);
    }
  }
  if (site.protocol === 'https:') {
    const plain = await get(`http://${site.host}/`);
    if (plain) expect(plain.url.startsWith('https:'), 'the http:// address does not lead to https://');
    const left = await new Promise((resolve) => {
      const s = tls.connect({ host: site.hostname, port: site.port || 443, servername: site.hostname, timeout: TIMEOUT }, () => {
        resolve((Date.parse(s.getPeerCertificate().valid_to) - Date.now()) / DAY);
        s.end();
      });
      s.on('error', () => resolve(NaN));
      s.on('timeout', () => s.destroy(new Error('timeout')));
    });
    expect(left > 14, Number.isNaN(left) ? 'the certificate could not be checked' : `the certificate expires in ${Math.floor(left)} days`);
  }
  return problems;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : '');
  const base = args[0];
  if (!/^https?:\/\//.test(base || '')) {
    console.error('Give the address to check, such as https://draftboard.screenside.ca/');
    process.exit(2);
  }
  const until = Date.now() + (Number(option('--wait')) || 30) * 1000;
  let problems;
  // One slow answer is not an outage, so it tries again before reporting.
  for (;;) {
    problems = await check(base, { server: args.includes('--server'), commit: option('--commit') });
    if (!problems.length || Date.now() > until) break;
    await new Promise((r) => setTimeout(r, 10000));
  }
  for (const p of problems) console.error(`- ${p}`);
  if (problems.length) process.exit(1);
  console.log(`${base} is healthy.`);
}
