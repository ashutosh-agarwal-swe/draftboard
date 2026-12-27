// The public copy: search engines, link previews, legal pages, and the scripts that build and check it.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { build } from '../../scripts/build-site.mjs';
import { check } from '../../scripts/check-live.mjs';
import { localise } from '../../scripts/fetch-fonts.mjs';
import { findSecrets } from '../../scripts/scan-secrets.mjs';
import { tempDir } from '../server/helpers.mjs';

const ROOT = path.join(import.meta.dirname, '..', '..');
const out = path.join(tempDir(), 'site');
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'site', 'site.json'), 'utf8'));
let made;
let pages; // [address, html]
before(() => {
  made = build(out);
  pages = fs
    .readdirSync(out, { recursive: true })
    .filter((f) => f.endsWith('.html'))
    .filter((f) => !/^about\b/.test(f)) // only sends people on; tested below
    .map((f) => ['/' + f.replaceAll('\\', '/').replace(/index\.html$/, ''), fs.readFileSync(path.join(out, f), 'utf8')]);
});
after(() => fs.rmSync(path.dirname(out), { recursive: true, force: true }));
const head = (html) => html.slice(0, html.indexOf('</head>'));
const one = (html, re) => {
  const all = [...html.matchAll(re)];
  assert.equal(all.length, 1, `${re} found ${all.length} times`);
  return all[0][1].replace(/&amp;/g, '&');
};
const stripTags = (s) => {
  let prev;
  let text = String(s);
  do {
    prev = text;
    text = text.replace(/<[^>]+>/g, '');
  } while (text !== prev);
  return text.replace(/[<>]/g, '');
};
const inlineScripts = (html) => {
  const outScripts = [];
  for (let pos = 0; ;) {
    const open = html.indexOf('<script>', pos);
    if (open === -1) break;
    const start = open + '<script>'.length;
    const close = html.indexOf('</script>', start);
    if (close === -1) break;
    outScripts.push(html.slice(start, close));
    pos = close + '</script>'.length;
  }
  return outScripts;
};
// `/a/` → a/index.html
const outRoot = path.resolve(out);
const fileFor = (p) => {
  const clean = new URL(p, 'http://localhost').pathname;
  const resolved = path.resolve(outRoot, '.' + (clean.endsWith('/') ? `${clean}index.html` : clean));
  return resolved.startsWith(outRoot + path.sep) ? resolved : null;
};

test('every page has its own title, description and heading, in sensible lengths', () => {
  assert.equal(pages.length, 10);
  const titles = new Set();
  const descriptions = new Set();
  for (const [at, html] of pages) {
    const title = one(head(html), /<title>([^<]+)<\/title>/g);
    const description = one(head(html), /<meta\s+name="description"\s+content="([^"]+)"/g);
    assert.ok(title.length >= 15 && title.length <= 65, `${at}: title has ${title.length} characters`);
    if (at !== '/404.html')
      assert.ok(description.length >= 70 && description.length <= 165, `${at}: description has ${description.length} characters`);
    titles.add(title);
    descriptions.add(description);
    assert.match(html, /<html lang="(en|fr-CA)">/);
    if (at !== '/editor/') assert.equal(html.match(/<h1[ >]/g).length, 1, at);
  }
  assert.equal(titles.size, pages.length);
  assert.equal(descriptions.size, pages.length);
});
test('canonical addresses, the site map and translations agree', () => {
  const map = fs.readFileSync(path.join(out, 'sitemap.xml'), 'utf8');
  const listed = [...map.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  const expected = pages.filter(([at]) => at !== '/404.html').map(([at]) => new URL(at, cfg.url).href);
  assert.deepEqual(listed.sort(), expected.sort());
  for (const [at, html] of pages) {
    if (at === '/404.html') {
      assert.match(head(html), /noindex/);
      continue;
    }
    assert.doesNotMatch(head(html), /noindex/);
    assert.equal(one(head(html), /<link rel="canonical" href="([^"]+)"/g), new URL(at, cfg.url).href);
    for (const [, lang, to] of head(html).matchAll(/hreflang="([^"]+)" href="([^"]+)"/g)) {
      const other = pages.find(([p]) => new URL(p, cfg.url).href === to);
      assert.ok(other, `${at} points to ${to}`);
      assert.match(other[1], new RegExp(`<html lang="${lang}`));
      assert.ok(other[1].includes(`href="${new URL(at, cfg.url).href}"`), `${to} points back to ${at}`);
    }
  }
  assert.match(fs.readFileSync(path.join(out, 'robots.txt'), 'utf8'), /Allow: \/\n\nSitemap: https:/);
});
test('the front page introduces Draftboard and leads to the editor; its old address sends people on', () => {
  const front = pages.find(([p]) => p === '/')[1];
  assert.match(front, /<a class="cta" href="\/editor\/">Open the editor<\/a>/);
  assert.match(fs.readFileSync(path.join(out, 'about', 'index.html'), 'utf8'), /http-equiv="refresh" content="0; url=\/"/);
  const manifest = JSON.parse(fs.readFileSync(path.join(out, 'manifest.webmanifest'), 'utf8'));
  assert.deepEqual([manifest.id, manifest.start_url], ['/', '/editor/']);
});
test('structured data is valid JSON and matches the page', () => {
  const read = (html) => [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
  const app = read(head(pages.find(([p]) => p === '/editor/')[1]))[0]['@graph'].find((x) => x['@type'] === 'WebApplication');
  assert.equal(app.offers.price, '0');
  assert.equal(app.url, `${cfg.url}editor/`);
  assert.equal(app.softwareVersion, made.version);
  const plain = (s) => stripTags(s).replace(/(\s|&nbsp;|\u00a0)+/g, ' ');
  for (const at of ['/', '/fr/']) {
    const front = pages.find(([p]) => p === at)[1];
    const faq = read(front).find((x) => x['@type'] === 'FAQPage');
    assert.ok(faq.mainEntity.length >= 6);
    const text = plain(front.slice(front.indexOf('<main')));
    for (const q of faq.mainEntity) assert.ok(text.includes(plain(q.name)) && text.includes(plain(q.acceptedAnswer.text)), q.name);
  }
});
test('link previews and icons exist, in the sizes they claim', () => {
  const size = (f) => {
    const b = fs.readFileSync(path.join(out, f));
    assert.equal(b.toString('latin1', 1, 4), 'PNG');
    return [b.readUInt32BE(16), b.readUInt32BE(20)];
  };
  assert.deepEqual(size('og.png'), [1200, 630]);
  assert.ok(fs.statSync(path.join(out, 'og.png')).size < 300e3);
  for (const icon of JSON.parse(fs.readFileSync(path.join(out, 'manifest.webmanifest'), 'utf8')).icons)
    assert.equal(size(icon.src).join('x'), icon.sizes);
  for (const [at, html] of pages.filter(([p]) => p !== '/404.html'))
    for (const p of ['og:title', 'og:description', 'og:url', 'og:image', 'og:image:alt'])
      assert.ok(head(html).includes(`property="${p}"`), `${at} ${p}`);
});
test('no internal link is broken', () => {
  for (const [at, html] of pages) {
    const area = at === '/editor/' ? head(html) : html;
    for (const [, to] of area.matchAll(/(?:href|src)="(\/[^"#?]*)/g)) assert.ok(fs.existsSync(fileFor(to)), `${at} links to ${to}`);
    assert.doesNotMatch(html.slice(0, 20000), /\{\{\w+\}\}(?![^<]*<\/(?:script|style))/, `${at} has an unfilled value`);
  }
});
test('each page allows only its own scripts and styles', () => {
  for (const [at, html] of pages) {
    const csp = one(head(html), /http-equiv="Content-Security-Policy" content="([^"]+)"/g);
    assert.match(csp, /^default-src 'none'/);
    const sha = (s) => `'sha256-${crypto.createHash('sha256').update(s).digest('base64')}'`;
    if (at === '/editor/') {
      const scripts = inlineScripts(html);
      assert.ok(scripts.length >= 1);
      for (const s of scripts) assert.ok(csp.includes(sha(s)));
      assert.match(csp, /connect-src 'none'/);
      assert.doesNotMatch(csp, /https?:/);
      assert.doesNotMatch(head(html), /fonts\.(googleapis|gstatic)/);
    } else {
      assert.ok(csp.includes(sha(/<style>([\s\S]*?)<\/style>/.exec(html)[1])));
      const scripts = inlineScripts(html);
      assert.equal(scripts.length, at === '/' || at === '/fr/' ? 1 : 0, 'only the mat on the front pages moves');
      for (const x of scripts) assert.ok(csp.includes(sha(x)));
      assert.doesNotMatch(csp, /https?:/);
    }
  }
});
test('the legal pages exist in both languages and say how to reach us', () => {
  for (const p of ['/privacy/', '/terms/', '/fr/confidentialite/', '/fr/conditions/']) {
    const html = pages.find(([x]) => x === p)[1];
    assert.ok(html.includes(`mailto:${cfg.email}`), p);
    assert.match(html, /2026/);
    assert.match(
      html,
      p.startsWith('/fr/')
        ? /Screenside Signals, nom commercial enregistré au Nouveau-Brunswick \(Canada\) à titre d/
        : /Screenside Signals, a business name registered in New Brunswick/,
    );
  }
});
test('the terms put the notice to Quebec consumers right before each clause it is about', () => {
  for (const [at, notice, clauses] of [
    [
      '/terms/',
      'If you are a consumer in Quebec, ',
      ['The editor is free and provided as it is', 'As far as the law allows', 'These terms are governed by'],
    ],
    [
      '/fr/conditions/',
      'Si vous êtes un consommateur au Québec, ',
      ["L'éditeur est gratuit et fourni tel quel", 'Dans la mesure permise par la loi', 'Les présentes conditions sont régies'],
    ],
  ]) {
    const html = pages.find(([p]) => p === at)[1].replaceAll('&#39;', "'");
    const found = [...html.matchAll(/<p><b>([^<]+)<\/b> ([^<]+)/g)].filter((m) => m[1].startsWith(notice));
    assert.equal(found.length, clauses.length, at);
    clauses.forEach((c, i) => assert.ok(found[i][2].startsWith(c), `${at}: ${c}`));
  }
});
test('every page is in both languages, says the same number of things in each, and links to the other', () => {
  const shape = (html) =>
    [...html.slice(html.indexOf('<main'), html.indexOf('</main>')).matchAll(/<(h1|h2|h3|p|li|dt|dd|img|pre)[ >]/g)].map((m) => m[1]).join();
  for (const [en, fr] of [
    ['/', '/fr/'],
    ['/privacy/', '/fr/confidentialite/'],
    ['/terms/', '/fr/conditions/'],
    ['/accessibility/', '/fr/accessibilite/'],
  ]) {
    const [a, b] = [en, fr].map((p) => pages.find(([x]) => x === p)[1]);
    assert.equal(shape(a), shape(b), `${en} and ${fr}`);
    assert.equal(a.match(new RegExp(`href="${fr}"[^>]*>Français<`, 'g')).length, 2, en);
    assert.equal(b.match(new RegExp(`href="${en}"[^>]*>English<`, 'g')).length, 2, fr);
  }
});
test('the fonts the pages use are served from here, with their licences', () => {
  const css = fs.readFileSync(path.join(out, 'fonts', 'fonts.css'), 'utf8');
  assert.match(css, /font-family: 'Archivo Black'/);
  assert.doesNotMatch(css, /https?:/);
  for (const [, f] of css.matchAll(/url\(\/(fonts\/[^)]+)\)/g))
    assert.equal(fs.readFileSync(path.join(out, f)).toString('latin1', 0, 4), 'wOF2', f);
  assert.ok(fs.readdirSync(path.join(out, 'fonts')).filter((f) => /^OFL-/.test(f)).length >= 3);
});
test('every section in a contents list exists', () => {
  for (const [at, html] of pages)
    for (const [, id] of html.matchAll(/href="\/?#([\w-]+)"/g))
      if (at !== '/editor/' && (id !== 'questions' || at === '/')) assert.ok(html.includes(`id="${id}"`), `${at} #${id}`);
});
test('the picture of the editor suits the visitor: light or dark, computer or phone', () => {
  for (const [at, html] of pages.filter(([a]) => a === '/' || a === '/fr/')) {
    const pic = one(html, /<picture>([\s\S]*?)<\/picture>/g),
      files = [...pic.matchAll(/(?:srcset|src)="(\/[^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(files, ['/editor-phone-dark.webp', '/editor-phone.webp', '/editor-dark.webp', '/editor.webp'], at);
    for (const f of files) assert.ok(fs.existsSync(path.join(out, f)), f);
  }
});
test('French pages: plain section addresses, spaces that cannot break, and menu names marked as English', () => {
  for (const at of ['/fr/', '/fr/accessibilite/', '/fr/confidentialite/', '/fr/conditions/']) {
    const html = pages.find(([p]) => p === at)[1];
    for (const [, id] of html.matchAll(/<h2 id="([^"]+)"/g)) assert.match(id, /^[a-z]+(-[a-z]+)*$/, id);
    const words = stripTags(html.slice(html.indexOf('<main'), html.indexOf('</footer>')));
    assert.doesNotMatch(words, / [:?!]/);
    assert.doesNotMatch(one(head(html), /<meta name="description" content="([^"]+)"/g), / [:?!]/);
  }
  const privacy = pages.find(([p]) => p === '/fr/confidentialite/')[1];
  assert.match(privacy, /id="ce-que-consigne-notre-hebergeur"/);
  assert.equal(privacy.match(/<i lang="en">/g).length, 7);
});
test('a staging copy is kept out of search results', () => {
  const dir = path.join(path.dirname(out), 'staging');
  build(dir, { staging: true });
  assert.match(fs.readFileSync(path.join(dir, 'robots.txt'), 'utf8'), /Disallow: \/$/m);
  for (const p of ['index.html', 'editor/index.html']) assert.match(head(fs.readFileSync(path.join(dir, p), 'utf8')), /noindex/);
});
test('the build never empties a folder it did not make', () => {
  const dir = path.join(path.dirname(out), 'mine');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'keep.txt'), 'x');
  for (const to of [dir, ROOT, path.join(ROOT, '..')])
    assert.equal(spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'build-site.mjs'), to]).status, 1);
  assert.ok(fs.existsSync(path.join(dir, 'keep.txt')));
});
test('security.txt is valid for months, but under a year', () => {
  const text = fs.readFileSync(path.join(out, '.well-known', 'security.txt'), 'utf8');
  const days = (Date.parse(/^Expires: (.+)$/m.exec(text)[1]) - Date.now()) / 864e5;
  assert.ok(days > 300 && days < 366);
  assert.match(text, /^Contact: https:/m);
});

test('the live check passes a good copy and names what is wrong with a bad one', async () => {
  let broken = false;
  const s = http.createServer((q, r) => {
    const file = fileFor(q.url);
    const ok = Boolean(file && fs.existsSync(file)) && !(broken && q.url === '/privacy/');
    r.statusCode = ok ? 200 : 404;
    let body = fs.readFileSync(ok ? file : path.join(outRoot, '404.html'));
    if (broken && q.url === '/editor/') body = Buffer.from(body.toString().replace('Content-Security-Policy', 'x'));
    r.end(body);
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${s.address().port}/`;
  assert.deepEqual(await check(base), []);
  broken = true;
  assert.deepEqual(await check(base, { commit: 'abc' }), [
    'the editor has lost its security policy',
    '/privacy/ answered 404',
    'the live copy is unknown, not abc',
  ]);
  await new Promise((r) => s.close(r));
  assert.ok((await check(base)).length > 5, 'a site that is down');
});
test('the live check works on a team server', async () => {
  const { startServer } = await import('../server/helpers.mjs');
  const s = await startServer();
  assert.deepEqual(await check(s.base, { server: true }), []);
  await s.stop();
});
test('the secret scanner finds secrets and leaves ordinary text alone', () => {
  const key = (a, b) => a + b; // built from parts, so this file does not trip the scanner
  for (const s of [
    key('AKIA', 'IOSFODNN7EXAMPLE'),
    key('ghp_', 'a'.repeat(36)),
    key('-----BEGIN RSA ', 'PRIVATE KEY-----'),
    key('DRAFTBOARD_TOKENS="ana:', `${'k3'.repeat(16)}"`),
    key('postgres://app:', 'hunter2hunter2@db.example.com/x'),
    key('api_key = "', `${'z9'.repeat(10)}"`),
  ])
    assert.equal(findSecrets(`a\n${s}`)[0]?.line, 2, s.slice(0, 8));
  assert.deepEqual(findSecrets('DRAFTBOARD_TOKENS="ana:<token>,sam:<token>"\nhttps://example.com/a:b\npassword: string\nsk-button'), []);
});
test('fetched fonts are pointed at this site, in the wanted alphabets only', () => {
  const face = (subset, f) =>
    `/* ${subset} */\n@font-face {\n  font-family: 'IBM Plex Mono';\n  src: url(https://fonts.gstatic.com/s/x/${f}.woff2) format('woff2');\n}\n`;
  const r = localise(face('cyrillic', 'c') + face('latin', 'a') + face('latin', 'a'));
  assert.equal(r.files.size, 1);
  assert.equal(r.css.match(/@font-face/g).length, 2);
  assert.match(r.css, /url\(\/fonts\/ibm-plex-mono-latin-[0-9a-f]{8}\.woff2\)/);
  assert.doesNotMatch(r.css, /gstatic/);
  assert.throws(() => localise('nothing'));
  // Google's other kind of address, with the font named in a query
  const kit = localise(face('latin', 'a').replace(/url\([^)]*\)/, 'url(https://fonts.gstatic.com/l/font?kit=AbC_-9&skey=1f&v=v21)'));
  assert.equal([...kit.files.keys()][0], 'https://fonts.gstatic.com/l/font?kit=AbC_-9&skey=1f&v=v21');
  assert.doesNotMatch(kit.css, /gstatic/);
  assert.throws(() => localise(face('latin', 'a').replace('fonts.gstatic.com', 'example.com')), /can't read[^]*example\.com/);
});
