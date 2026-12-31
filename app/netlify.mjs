// API=https://… SITE=https://… npm run build:netlify -w app       writes the site to netlify-dist, pointed at that backend
import { cp, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { headers } from './headers.mjs';
const origin = (n) => { const u = new URL(process.env[n] ?? ''); if (u.protocol !== 'https:') throw new Error(`${n} must start with https://`); return u.origin; };
// Share links: SITE/?v=<name> is the home page opened on one meta, with its own card on X. The picture is brand/cards/<name>.png.
// X remembers the card of a link, so a new picture needs a new name. Each entry is meta, title, description.
const NEW_YEAR = ['new-year', 'New Year on CRAZE: long or short?', 'Go long or short on every New Year coin on pump.fun at once. One live craze score from 0 to 100.'], CARDS = { 'new-year': NEW_YEAR, 2027: NEW_YEAR, nye: NEW_YEAR, up: NEW_YEAR };
const API = origin('API'), SITE = origin('SITE'), here = (p) => fileURLToPath(new URL(p, import.meta.url)), out = here('../netlify-dist');
await rm(out, { recursive: true, force: true }); await cp(here('./site'), out, { recursive: true }); await cp(here('../brand/social.png'), `${out}/social.png`); await cp(here('../brand/cards'), `${out}/cards`, { recursive: true });
const share = async (page, to, { title, about, img = 'social.png', path, meta }) => {
  const html = await readFile(`${out}/${page}.html`, 'utf8'), get = (re) => re.exec(html)?.[1] ?? ''; title ??= get(/<title>(.*?)<\/title>/); about ??= get(/<meta name="description" content="(.*?)">/);
  const tags = `${meta ? `<meta name="craze-meta" content="${meta}">\n` : ''}<meta name="craze-api" content="${API}">\n<link rel="preconnect" href="${API}" crossorigin>\n<meta property="og:title" content="${title}">\n<meta property="og:description" content="${about}">\n<meta property="og:image" content="${SITE}/${img}">\n<meta property="og:url" content="${SITE}/${path}">\n<meta name="twitter:card" content="summary_large_image">\n<meta name="twitter:site" content="@crazepercolator">\n`;
  if (!html.includes('</head>')) throw new Error(page); await writeFile(`${out}/${to}.html`, html.replace('</head>', `${tags}</head>`));
};
for (const [v, [meta, title, about]] of Object.entries(CARDS)) await share('index', `v-${v}`, { meta, title, about, img: `cards/${v}.png`, path: `?v=${v}` }); // before index gets its own tags
for (const page of ['index', 'trade', 'docs', 'check']) await share(page, page, { path: page === 'index' ? '' : page });
await writeFile(`${out}/_redirects`, Object.keys(CARDS).map((v) => `/ v=${v} /v-${v}.html 200!\n`).join(''));
await writeFile(`${out}/_headers`, `/*\n${Object.entries(headers(API)).map(([k, v]) => `  ${k}: ${v}`).join('\n')}\n  cache-control: no-cache\n`);
console.log(`${out} uses ${API}`);
