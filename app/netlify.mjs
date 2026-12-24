// API=https://… SITE=https://… npm run build:netlify -w app       writes the site to netlify-dist, pointed at that backend
import { cp, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { headers } from './headers.mjs';
const origin = (n) => { const u = new URL(process.env[n] ?? ''); if (u.protocol !== 'https:') throw new Error(`${n} must start with https://`); return u.origin; };
const API = origin('API'), SITE = origin('SITE'), here = (p) => fileURLToPath(new URL(p, import.meta.url)), out = here('../netlify-dist');
await rm(out, { recursive: true, force: true }); await cp(here('./site'), out, { recursive: true }); await cp(here('../brand/social.png'), `${out}/social.png`);
for (const page of ['index', 'trade', 'docs']) {
  const file = `${out}/${page}.html`, html = await readFile(file, 'utf8'), get = (re) => re.exec(html)?.[1] ?? '', title = get(/<title>(.*?)<\/title>/), about = get(/<meta name="description" content="(.*?)">/);
  const tags = `<meta name="craze-api" content="${API}">\n<link rel="preconnect" href="${API}" crossorigin>\n<meta property="og:title" content="${title}">\n<meta property="og:description" content="${about}">\n<meta property="og:image" content="${SITE}/social.png">\n<meta property="og:url" content="${SITE}/${page === 'index' ? '' : page}">\n<meta name="twitter:card" content="summary_large_image">\n`;
  if (!html.includes('</head>')) throw new Error(page); await writeFile(file, html.replace('</head>', `${tags}</head>`));
}
await writeFile(`${out}/_headers`, `/*\n${Object.entries(headers(API)).map(([k, v]) => `  ${k}: ${v}`).join('\n')}\n  cache-control: no-cache\n`);
console.log(`${out} uses ${API}`);
