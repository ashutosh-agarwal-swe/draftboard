// Prepares the public copy of the editor and its pages. No packages are needed.
//
//   node scripts/build-site.mjs [output folder]        default: _site
//   STAGING=1 node scripts/build-site.mjs              a copy search engines are told to leave alone
//
// The host (GitHub Pages) can't send HTTP headers, so every page carries its own security policy in a <meta> tag.
// In the editor:
//   - the Google Fonts links in <head> are removed, so it makes no request to Google;
//   - scripts run only if their SHA-256 hash matches one worked out here;
//   - connect-src 'none': there is no team server here, and the editor makes no network requests at all.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.join(ROOT, 'site');
const EDITOR_TITLE = 'Draftboard: free design editor in your browser';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const jsonLd = (data) => `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
const hash = (text) => `'sha256-${crypto.createHash('sha256').update(text).digest('base64')}'`;
const plain = (html) => {
  let prev;
  let text = String(html);
  do {
    prev = text;
    text = text.replace(/<[^>]+>/g, '');
  } while (text !== prev);
  return text.replace(/[<>]/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
};

const PAGE_CSS = fs.readFileSync(path.join(SITE, 'pages.css'), 'utf8');
// the printed grid, as the About page draws it
const MAT_LINES = /<svg class="lines"[\s\S]*?<\/svg>/.exec(fs.readFileSync(path.join(SITE, 'pages', 'about.html'), 'utf8'))[0];
const MAT_JS = fs.readFileSync(path.join(SITE, 'mat.js'), 'utf8');

// Turns the raw editor file into the hosted copy. `tags` are extra lines for <head>.
export function hostEditor(source, tags, { fonts = false } = {}) {
  const cut = source.indexOf('<script>');
  if (cut < 0) throw new Error('index.html has no <script>');
  // Only <head>: the same words also appear inside the editor's code, for HTML exports.
  let head = source.slice(0, cut).replace(/[ \t]*<link\s[^>]*https:\/\/fonts\.(googleapis|gstatic)\.com[^>]*>\n?/g, '');
  for (const [raw] of head.matchAll(/https?:\/\/[^\s"'<>]+/gi)) {
    const { hostname } = new URL(raw);
    if (hostname === 'fonts.googleapis.com' || hostname === 'fonts.gstatic.com')
      throw new Error('a Google Fonts reference is left in <head>');
  }
  const rest = source.slice(cut);
  const scripts = [];
  for (let pos = 0; ;) {
    const open = rest.indexOf('<script>', pos);
    if (open === -1) break;
    const start = open + '<script>'.length;
    const close = rest.indexOf('</script>', start);
    if (close === -1) break;
    scripts.push(hash(rest.slice(start, close)));
    pos = close + '</script>'.length;
  }
  const csp = [
    "default-src 'none'",
    `script-src ${scripts.join(' ')}`,
    "style-src 'self' 'unsafe-inline'",
    `font-src ${fonts ? "'self' " : ''}data:`,
    "img-src 'self' data: blob:",
    "connect-src 'none'",
    "media-src 'self' blob: data:",
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
    "manifest-src 'self'",
  ].join('; ');
  const charset = /<meta charset="utf-8" ?\/?>\n/;
  if (head.split(charset).length !== 2) throw new Error('expected one <meta charset="utf-8"> line in <head>');
  if (!head.includes('</head>')) throw new Error('index.html has no </head> before its first script');
  head = head
    .replace(
      charset,
      (m) => `${m}<meta http-equiv="Content-Security-Policy" content="${csp}">\n<meta name="draftboard-hosting" content="static">\n`,
    )
    .replace('</head>', () => `${tags.join('\n')}\n</head>`);
  return { html: head + rest, csp, scripts: scripts.length };
}

export function build(out, { staging = false, now = new Date() } = {}) {
  const cfg = JSON.parse(fs.readFileSync(path.join(SITE, 'site.json'), 'utf8'));
  const editor = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const version = /const APP_VERSION = '([\d.]+)'/.exec(editor)?.[1];
  if (!version) throw new Error("index.html has no APP_VERSION = 'x.y.z'");
  if (!/^https:\/\/[^/]+\/$/.test(cfg.url)) throw new Error('site.json: "url" must be https://host/');
  const url = (p) => cfg.url + p;
  const EDITOR = 'editor/'; // the front page is site/pages/about.html
  const write = (file, data) => {
    const to = path.join(out, file);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, data);
  };
  const warnings = [];
  for (const [key, why] of [
    ['about', 'what the business is and where'],
    ['governingLaw', 'the governing law in the terms'],
  ])
    if (!cfg[key]) warnings.push(`site/site.json has no "${key}" (${why}), so the legal pages leave it out`);

  fs.rmSync(out, { recursive: true, force: true });
  const org = {
    '@type': 'Organization',
    '@id': `${cfg.makerUrl}#organization`,
    name: cfg.maker,
    ...(cfg.owner && { legalName: cfg.owner }),
    url: cfg.makerUrl,
    email: cfg.email,
  };
  const robots = '<meta name="robots" content="noindex, nofollow">';
  const common = [
    '<link rel="icon" href="/favicon.ico" sizes="32x32">',
    '<link rel="apple-touch-icon" href="/icon-180.png">',
    '<link rel="manifest" href="/manifest.webmanifest">',
  ];
  const social = ({ title, description, page, lang = 'en' }) => [
    `<link rel="canonical" href="${url(page)}">`,
    '<meta property="og:type" content="website">',
    `<meta property="og:site_name" content="${esc(cfg.name)}">`,
    `<meta property="og:locale" content="${lang === 'en' ? 'en_CA' : 'fr_CA'}">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(description)}">`,
    `<meta property="og:url" content="${url(page)}">`,
    `<meta property="og:image" content="${url('og.png')}">`,
    '<meta property="og:image:width" content="1200">',
    '<meta property="og:image:height" content="630">',
    `<meta property="og:image:alt" content="${lang === 'en' ? 'The Draftboard editor with a poster open on the page' : "L'éditeur Draftboard avec une affiche ouverte"}">`,
    '<meta name="twitter:card" content="summary_large_image">',
  ];

  // ---- the editor ----
  const description = /<meta\s+name="description"\s+content="([^"]+)"/.exec(editor)?.[1];
  if (!description || !editor.includes(`<title>${EDITOR_TITLE}</title>`)) throw new Error('index.html has lost its title or description');
  // fonts/ holds all of the editor's fonts, once scripts/fetch-fonts.mjs has run (pages.yml runs it before each publish).
  // site/fonts holds the three that come with the project, for when it hasn't.
  const fontDir = [path.join(ROOT, 'fonts'), path.join(SITE, 'fonts')].find((d) => fs.existsSync(path.join(d, 'fonts.css')));
  const fontCss = fs.readFileSync(path.join(fontDir, 'fonts.css'), 'utf8');
  const wanted = [
    ...new Set(
      [...(/fonts\.googleapis\.com\/css2\?([^"]+)"/.exec(editor)?.[1] ?? '').matchAll(/family=([^:&]+)/g)].map((m) =>
        m[1].replace(/\+/g, ' '),
      ),
    ),
  ];
  const missing = wanted.filter((f) => !fontCss.includes(`font-family: '${f}'`));
  const app = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebApplication',
        '@id': `${cfg.url}#app`,
        name: cfg.name,
        url: url(EDITOR),
        description,
        applicationCategory: 'DesignApplication',
        operatingSystem: 'Any',
        browserRequirements: 'A current version of Chrome, Edge, Firefox or Safari',
        softwareVersion: version,
        isAccessibleForFree: true,
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'CAD' },
        license: `${cfg.repo}/blob/main/LICENSE`,
        screenshot: url('og.png'),
        inLanguage: 'en',
        featureList: [
          'Social posts, slides, posters and business cards',
          'Flowcharts, org charts and mind maps',
          'Charts and tables',
          'Pen tool and shape operations',
          'PDF, PNG, SVG, PowerPoint, HTML, GIF, video, STL and DXF export',
          'Bulk create from a CSV file',
        ],
        publisher: { '@id': org['@id'] },
      },
      { '@type': 'WebSite', '@id': `${cfg.url}#site`, url: cfg.url, name: cfg.name, inLanguage: 'en', publisher: { '@id': org['@id'] } },
      org,
    ],
  };
  const hosted = hostEditor(
    editor,
    [
      ...(staging ? [robots] : []),
      ...social({ title: EDITOR_TITLE, description, page: EDITOR }),
      ...common,
      '<link rel="stylesheet" id="webfonts" media="print" href="/fonts/fonts.css">',
      jsonLd(app),
    ],
    { fonts: true },
  );
  write(`${EDITOR}index.html`, hosted.html);
  // The front page was here for a short while. Anyone who kept the address is sent on.
  write(
    'about/index.html',
    `<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta http-equiv="refresh" content="0; url=/">\n<link rel="canonical" href="${cfg.url}">\n<title>Moved | ${esc(cfg.name)}</title>\n</head>\n<body><p><a href="/">This page is now the front page.</a></p></body>\n</html>\n`,
  );
  fs.cpSync(fontDir, path.join(out, 'fonts'), { recursive: true });
  if (missing.length)
    warnings.push(
      `${missing.length} of the editor's ${wanted.length} fonts are not in ${path.relative(ROOT, fontDir)}, so visitors see a similar font instead: ${missing.join(', ')}. Run scripts/fetch-fonts.mjs`,
    );

  // ---- the pages ----
  const pages = [];
  for (const file of fs.readdirSync(path.join(SITE, 'pages')).sort()) {
    const text = fs.readFileSync(path.join(SITE, 'pages', file), 'utf8');
    const m = /^<!--(\{.*\})-->\n/.exec(text);
    if (!m) throw new Error(`${file} must start with <!--{…}-->`);
    const page = { file, ...JSON.parse(m[1]), body: text.slice(m[0].length) };
    // French puts a space that can't break before : ? and !
    if (page.lang !== 'en') {
      for (const k of ['title', 'description']) page[k] = page[k].replace(/ ([:?!])/g, '\u00a0$1');
      page.body = page.body.replace(/ ([:?!])/g, '&nbsp;$1');
    }
    pages.push(page);
  }
  const host = new URL(cfg.url).host;
  for (const page of pages) {
    const fr = page.lang !== 'en';
    const date = new Intl.DateTimeFormat(fr ? 'fr-CA' : 'en-CA', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(cfg.updated));
    // "owner" is the person or company behind the business name. It's optional, and published only if site.json gives it.
    const name = cfg.owner ? `${cfg.owner}, ${fr ? 'faisant affaire sous le nom de' : 'doing business as'} ${cfg.maker}` : cfg.maker;
    const who = [name, fr ? cfg.aboutFr : cfg.about].filter(Boolean).join(', ');
    const law = fr ? cfg.governingLawFr : cfg.governingLaw;
    // Quebec's Consumer Protection Act, s. 19.1: a clause that can't apply there comes right after a prominent notice saying so.
    const notice = fr ? cfg.governingLawNoticeFr : cfg.governingLawNotice;
    const values = {
      updated: date,
      host,
      email: cfg.email,
      repo: cfg.repo,
      maker: cfg.maker,
      operator: fr ? `Le site est exploité par ${who}.` : `The site is run by ${who}.`,
      law: law ? `<h2>${fr ? 'Droit applicable' : 'Governing law'}</h2>\n<p>${notice ? `<b>${esc(notice)}</b> ` : ''}${esc(law)}</p>` : '',
    };
    const body = page.body.replace(/\{\{(\w+)\}\}/g, (all, k) => {
      if (!(k in values)) throw new Error(`${page.file}: unknown ${all}`);
      return k === 'law' ? values[k] : esc(values[k]);
    });
    const landing = page.layout === 'landing';
    const sections = [];
    const slug = (t) =>
      plain(t)
        .normalize('NFD')
        .replace(/\p{M}/gu, '') // é is e and an accent mark here; drop the mark
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
    const inner =
      landing || page.noindex
        ? body
        : body.replace(/<h2>(.*?)<\/h2>/g, (_, t) => (sections.push([slug(t), t]), `<h2 id="${slug(t)}">${t}</h2>`));
    const title =
      page.path === '404.html'
        ? `${page.title} | ${cfg.name}`
        : `${page.title} | ${cfg.name}`.length > 65
          ? page.title
          : `${page.title} | ${cfg.name}`;
    const other = page.alt === undefined ? undefined : pages.find((q) => q.path === page.alt);
    if (other === undefined && page.alt !== undefined) throw new Error(`${page.file}: its translation is missing`);
    if (other && other.alt !== page.path) throw new Error(`${page.file}: its translation does not point back`);
    const data = landing ? [jsonLd(app)] : [];
    if (page.path !== '404.html')
      data.push(
        jsonLd({
          '@context': 'https://schema.org',
          '@type': 'WebPage',
          name: page.title,
          description: page.description,
          url: url(page.path),
          inLanguage: page.lang,
          dateModified: cfg.updated,
          isPartOf: { '@id': `${cfg.url}#site` },
          publisher: org,
        }),
      );
    if (page.faq) {
      const qa = [...body.matchAll(/<h3>(.*?)<\/h3>\n<p>(.*?)<\/p>/g)];
      if (!qa.length) throw new Error(`${page.file}: no questions found`);
      data.push(
        jsonLd({
          '@context': 'https://schema.org',
          '@type': 'FAQPage',
          url: url(page.path),
          mainEntity: qa.map((q) => ({ '@type': 'Question', name: plain(q[1]), acceptedAnswer: { '@type': 'Answer', text: plain(q[2]) } })),
        }),
      );
    }
    const link = (to, text, extra = '') => `<a href="/${to}"${to === page.path ? ' aria-current="page"' : ''}${extra}>${text}</a>`;
    const nav = fr
      ? [
          link('fr/', 'À propos'),
          link('fr/confidentialite/', 'Confidentialité'),
          link('fr/conditions/', 'Conditions'),
          link('fr/accessibilite/', 'Accessibilité'),
          `<a href="${cfg.repo}">Code source</a>`,
        ]
      : [
          link('', 'About'),
          link('privacy/', 'Privacy'),
          link('terms/', 'Terms'),
          link('accessibility/', 'Accessibility'),
          `<a href="${cfg.repo}">Source code</a>`,
        ];
    // The same page in the other language, at the top and bottom of every page
    const swap = other
      ? link(other.path, fr ? 'English' : 'Français', fr ? ' lang="en" hreflang="en"' : ' lang="fr-CA" hreflang="fr-CA"')
      : '';
    if (swap) nav.push(swap);
    write(
      !page.path || page.path.endsWith('/') ? `${page.path}index.html` : page.path,
      `<!DOCTYPE html>
<html lang="${page.lang}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; ${landing ? `script-src ${hash(MAT_JS)}; ` : ''}style-src 'self' ${hash(PAGE_CSS)}; font-src 'self'; img-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(page.description)}">
${[
  ...(staging || page.noindex ? [robots] : []),
  ...(page.noindex ? [] : social({ title: page.title, description: page.description, page: page.path, lang: page.lang })),
  ...(other ? [page, other].map((q) => `<link rel="alternate" hreflang="${q.lang}" href="${url(q.path)}">`) : []),
  ...common,
  ...data,
].join('\n')}
<link rel="stylesheet" href="/fonts/fonts.css">
<style>${PAGE_CSS}</style>
</head>
<body>
<a class="skip" href="#main">${fr ? 'Aller au contenu' : 'Skip to content'}</a>
<header class="bar"><a class="b" href="${fr ? '/fr/' : '/'}"><svg width="24" height="24" viewBox="0 0 32 32" aria-hidden="true"><path fill="#c8371e" d="M7 2h9a14 14 0 0 1 14 14v9a5 5 0 0 1-5 5H7a5 5 0 0 1-5-5V7a5 5 0 0 1 5-5z"/></svg>Draftboard</a><a class="src" href="${fr ? '/fr/' : '/'}#questions">Questions</a><a class="src" href="${cfg.repo}">${fr ? 'Code source' : 'Source code'}</a>${swap}<a class="open" href="/${EDITOR}">${fr ? "Ouvrir l'éditeur" : 'Open the editor'}</a></header>
<main id="main">
${
  landing
    ? inner.trim()
    : page.noindex
      ? `<section class="mat">\n${MAT_LINES}\n<div class="wrap lost">\n${inner.trim()}\n</div>\n</section>`
      : `<div class="wrap doc">\n<article>\n${inner.trim()}\n</article>\n<nav class="toc" aria-label="${fr ? 'Sur cette page' : 'On this page'}"><b>${fr ? 'Sur cette page' : 'On this page'}</b><ul>${sections.map(([id, t]) => `<li><a href="#${id}">${t}</a></li>`).join('')}</ul></nav>\n</div>`
}
</main>
<footer class="end"><div class="last"><h2>${fr ? 'La page est blanche. À vous de jouer.' : 'The page is blank. Go on.'}</h2><a class="cta" href="/${EDITOR}">${fr ? "Ouvrir l'éditeur" : 'Open the editor'}</a></div><nav aria-label="${fr ? 'Pied de page' : 'Footer'}">${nav.join('')}</nav><small>© 2026 ${esc(cfg.maker)}. ${fr ? 'Logiciel libre sous licence AGPL-3.0.' : 'Open source under the AGPL-3.0 licence.'}</small></footer>
${landing ? `<script>${MAT_JS}</script>\n` : ''}</body>
</html>
`,
    );
  }

  // ---- files for browsers, search engines and answer engines ----
  const listed = [...pages.filter((q) => !q.noindex), { path: EDITOR, lang: 'en' }];
  const day = now.toISOString().slice(0, 10);
  write(
    'sitemap.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${listed
  .map((q) => {
    const alt =
      q.alt !== undefined
        ? [q, listed.find((x) => x.path === q.alt)]
            .map((x) => `<xhtml:link rel="alternate" hreflang="${x.lang}" href="${url(x.path)}"/>`)
            .join('')
        : '';
    return `<url><loc>${url(q.path)}</loc><lastmod>${q.path === EDITOR ? day : cfg.updated}</lastmod>${alt}</url>`;
  })
  .join('\n')}
</urlset>
`,
  );
  write(
    'robots.txt',
    staging
      ? 'User-agent: *\nDisallow: /\n'
      : `# Search engines and answer engines are welcome.\nUser-agent: *\nAllow: /\n\nSitemap: ${url('sitemap.xml')}\n`,
  );
  const about = pages.find((q) => q.faq && q.lang === 'en');
  write(
    'llms.txt',
    `# ${cfg.name}

> ${description}

Made by ${cfg.maker}. Open source (AGPL-3.0). The editor at ${url(EDITOR)} runs entirely in the browser, has no account, and sends nothing to a server.

## Pages

- [The editor](${url(EDITOR)}): the app itself
${pages
  .filter((q) => !q.noindex && q.lang === 'en')
  .map((q) => `- [${q.title}](${url(q.path)}): ${q.description}`)
  .join('\n')}
- [Source code and documentation](${cfg.repo})

## Questions

${[...about.body.matchAll(/<h3>(.*?)<\/h3>\n<p>(.*?)<\/p>/g)].map((q) => `**${plain(q[1])}** ${plain(q[2])}`).join('\n\n')}
`,
  );
  write(
    'manifest.webmanifest',
    JSON.stringify(
      {
        name: EDITOR_TITLE,
        short_name: cfg.name,
        description,
        id: '/', // unchanged from when the editor was at /, so an installed copy updates instead of becoming a second app
        start_url: `/${EDITOR}`,
        scope: '/',
        display: 'standalone',
        background_color: '#e7e4df',
        theme_color: '#ffffff',
        lang: 'en',
        categories: ['graphics', 'design', 'productivity'],
        icons: [192, 512]
          .map((n) => ({ src: `/icon-${n}.png`, sizes: `${n}x${n}`, type: 'image/png', purpose: 'any' }))
          .concat({ src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }),
      },
      null,
      2,
    ),
  );
  // RFC 9116 asks for an expiry under a year away. The uptime check warns before it passes.
  write(
    '.well-known/security.txt',
    `Contact: ${cfg.repo}/security/advisories/new\nContact: mailto:${cfg.email}\nExpires: ${new Date(now.getTime() + 350 * 864e5).toISOString().slice(0, 19)}Z\nPreferred-Languages: en, fr\nCanonical: ${url('.well-known/security.txt')}\nPolicy: ${cfg.repo}/blob/main/SECURITY.md\n`,
  );
  write('version.json', `${JSON.stringify({ version, commit: process.env.SITE_COMMIT || null, built: now.toISOString() })}\n`);
  write('.nojekyll', '');
  for (const file of fs.readdirSync(path.join(SITE, 'static'))) fs.copyFileSync(path.join(SITE, 'static', file), path.join(out, file));
  return {
    version,
    scripts: hosted.scripts,
    csp: hosted.csp,
    pages: listed.map((q) => q.path),
    warnings,
    bytes: Buffer.byteLength(hosted.html),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = path.resolve(process.argv[2] || '_site');
  // The folder is emptied first, so it must never be the project itself or a folder that holds it.
  if (ROOT.startsWith(out) || (fs.existsSync(out) && !fs.existsSync(path.join(out, '.nojekyll')) && fs.readdirSync(out).length)) {
    console.error(`${out} is not empty and is not an earlier build. Choose another folder.`);
    process.exit(1);
  }
  const r = build(out, { staging: process.env.STAGING === '1' });
  for (const w of r.warnings) console.warn(process.env.GITHUB_ACTIONS ? `::warning::${w}` : `Note: ${w}`);
  console.log(`Built ${r.pages.length} pages in ${out}: version ${r.version}, editor ${r.bytes} bytes, ${r.scripts} script hashes`);
}
