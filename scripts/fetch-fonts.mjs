// Downloads the fonts the editor uses from Google Fonts into fonts/, so the public copy and the team server can
// serve them themselves and visitors never contact Google. Run it once, look at the result, and commit the folder:
//
//   node scripts/fetch-fonts.mjs
//
// All of these families are published under the SIL Open Font License 1.1, which allows this. Each family's licence
// is saved beside the fonts, as the OFL asks.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'fonts');
const SUBSETS = ['latin', 'latin-ext']; // add cyrillic, greek or vietnamese here if you need them
// Google decides what to send from the browser's name. All of these get woff2, but not always at the same kind of address.
const AGENTS = ['X11; Linux x86_64', 'Macintosh; Intel Mac OS X 10_15_7', 'Windows NT 10.0; Win64; x64'].map(
  (os) => `Mozilla/5.0 (${os}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36`,
);

// The style sheet lists each file after a comment naming its subset. Keeps the wanted subsets, and points them at local files.
export function localise(css, subsets = SUBSETS) {
  const faces = [];
  const files = new Map();
  for (const [, subset, face] of css.matchAll(/\/\* ([\w-]+) \*\/\s*(@font-face \{[^}]*\})/g)) {
    if (!subsets.includes(subset)) continue;
    const family = /font-family: ['"]?([^;'"]+)/.exec(face)?.[1];
    const url = /url\(['"]?(https:\/\/fonts\.gstatic\.com\/[^\s'")]+)['"]?\) format\(['"]woff2['"]\)/.exec(face)?.[1];
    if (!family || !url) throw new Error(`Google's style sheet has a font this script can't read:\n${face}`);
    // Variable fonts use one file for every weight, so the file is named after its address.
    if (!files.has(url))
      files.set(url, {
        family,
        name: `${family.toLowerCase().replace(/\W+/g, '-')}-${subset}-${crypto.createHash('sha256').update(url).digest('hex').slice(0, 8)}.woff2`,
      });
    faces.push(face.replace(url, `/fonts/${files.get(url).name}`));
  }
  if (!faces.length) throw new Error('no fonts found in the style sheet');
  return { css: `${faces.join('\n')}\n`, files };
}

const ALLOWED_HOSTS = new Set(['fonts.googleapis.com', 'fonts.gstatic.com', 'raw.githubusercontent.com']);

async function get(url, { text = false, agent = AGENTS[0] } = {}) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || !ALLOWED_HOSTS.has(parsed.hostname)) {
    throw new Error(`Refusing to fetch disallowed URL: ${parsed.origin}`);
  }
  const r = await fetch(parsed, { headers: { 'user-agent': agent }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return text ? r.text() : Buffer.from(await r.arrayBuffer());
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const head = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').split('<script>')[0];
  const sheet = /href="(https:\/\/fonts\.googleapis\.com\/css2\?[^"]+)"/.exec(head)?.[1].replace(/&amp;/g, '&');
  if (!sheet) throw new Error('index.html has no Google Fonts link');
  const wanted = [...sheet.matchAll(/family=([^:&]+)/g)].map((m) => m[1].replace(/\+/g, ' '));
  let found;
  for (const agent of AGENTS) {
    try {
      found = localise(await get(sheet, { text: true, agent }));
      const missing = wanted.filter((f) => ![...found.files.values()].some((x) => x.family === f));
      if (missing.length) throw new Error(`Google's style sheet leaves out ${missing.join(', ')}`);
      break;
    } catch (e) {
      console.error(`As ${/\((.*?)[;)]/.exec(agent)[1]}: ${e.message}`);
      found = null;
    }
  }
  if (!found) throw new Error('nothing was saved');
  const { css, files } = found;
  const got = [];
  for (const [url, { name }] of files) {
    const data = await get(url);
    if (data.toString('latin1', 0, 4) !== 'wOF2') throw new Error(`${url} is not a woff2 font`);
    got.push([name, data]);
  }
  const licences = [];
  for (const family of new Set([...files.values()].map((f) => f.family))) {
    const dir = family.toLowerCase().replace(/ /g, '');
    try {
      licences.push([`OFL-${dir}.txt`, await get(`https://raw.githubusercontent.com/google/fonts/main/ofl/${dir}/OFL.txt`)]);
    } catch (e) {
      console.warn(`${process.env.GITHUB_ACTIONS ? '::warning::' : ''}No licence file for ${family} (${e.message}). Add it by hand.`);
    }
  }
  // Nothing is written until everything has arrived.
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT);
  for (const [name, data] of [...got, ...licences]) fs.writeFileSync(path.join(OUT, name), data);
  fs.writeFileSync(path.join(OUT, 'fonts.css'), css);
  console.log(
    `Saved ${got.length} fonts (${Math.round(got.reduce((n, [, d]) => n + d.length, 0) / 1024)} KB) and ${licences.length} licences in fonts/`,
  );
}
