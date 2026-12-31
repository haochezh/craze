// What people are searching for and reading about, from Google Trends and Google News public feeds. No keys needed.
import { readJson, writeJson } from './feed.mjs';
import { pumpPairs } from './score.mjs';
const COINS = (q) => `https://api.dexscreener.com/latest/dex/search?q=${encodeURIComponent(q)}`;
const NEWS = (q) => `https://news.google.com/rss/search?q=${encodeURIComponent(q + ' when:1d')}&hl=en-US&gl=US&ceid=US:en`;
const TRENDS = 'https://trends.google.com/trending/rss?geo=US';
// Meta names are short, so each one needs a search that means the coin theme and not the everyday word.
const QUERY = { trending: '"pump.fun"', christmas: 'christmas memecoin', kekius: 'kekius maximus', 'math-balls': '"exponential ball" pump.fun', 'new-year': 'new year memecoin', bagworkers: 'bagworker memecoin', ai: '"AI agent" crypto', degen: 'memecoin trading', x402: 'x402', tiktok: 'tiktok memecoin', slang: 'viral slang meme', chinese: 'chinese memecoin', 'elon-musk': 'elon musk crypto', trump: 'trump memecoin', brainrot: 'brainrot', stonks: 'meme stocks', 'internet-animals': 'viral animal meme', 'knockoff-legends': 'memecoin copycat', cat: 'cat memecoin', dog: 'dog memecoin', nft: 'NFT', celebrity: 'celebrity memecoin', 'meme-hall-of-fame': 'classic internet meme', character: 'mascot memecoin' };
const WORDS = { ai: /\b(ai|openai|chatgpt|claude|gemini|altman|nvidia|grok)\b/i, 'elon-musk': /\b(elon|musk|tesla|spacex|grok)\b/i, trump: /\btrump\b/i, tiktok: /\btiktok\b/i, stonks: /\b(stock|stocks|nasdaq|gamestop|gme)\b/i, dog: /\b(dog|puppy|doge)\b/i, cat: /\b(cat|kitten)\b/i, degen: /\b(bitcoin|crypto|solana|ethereum|memecoin|coinbase)\b/i, chinese: /\b(china|chinese)\b/i, nft: /\bnfts?\b/i };
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const text = (s = '') => s.replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, '$1').replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => { if (e[0] !== '#') return ENT[e.toLowerCase()] ?? m; const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1); return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ''; }).replace(/<[^>]*>/g, '').trim();
const one = (xml, tag) => text(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`).exec(xml)?.[1]);
const items = (xml) => [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => m[1]);
const link = (u) => { try { const x = new URL(u); return x.protocol === 'https:' ? x.href : null; } catch { return null; } };
export function parseTrends(xml) {
  return items(xml).map((i) => { const news = /<ht:news_item>([\s\S]*?)<\/ht:news_item>/.exec(i)?.[1] ?? '', name = one(i, 'title');
    return { name, searches: parseInt(one(i, 'ht:approx_traffic').replace(/\D/g, ''), 10) || 0, at: Date.parse(one(i, 'pubDate')) || null, headline: one(news, 'ht:news_item_title') || null, source: one(news, 'ht:news_item_source') || null, url: link(one(news, 'ht:news_item_url')), metas: Object.keys(WORDS).filter((k) => WORDS[k].test(name)) }; }).filter((t) => t.name).sort((a, b) => b.searches - a.searches);
}
export function parseNews(xml) {
  return items(xml).map((i) => { const source = one(i, 'source'), full = one(i, 'title'); return { title: source && full.endsWith(` - ${source}`) ? full.slice(0, -source.length - 3) : full, source, at: Date.parse(one(i, 'pubDate')) || null, url: link(one(i, 'link')) }; }).filter((n) => n.title && n.url);
}
/** At most two stories from one outlet, and no referral-code spam. */
export const pick = (news) => { const n = {}; return news.filter((x) => !/referral|promo code|price prediction/i.test(x.title) && (n[x.source] = (n[x.source] || 0) + 1) <= 2); };
const getText = async (u) => { const r = await fetch(u, { signal: AbortSignal.timeout(15000) }); if (!r.ok) throw new Error(`${r.status} ${new URL(u).host}`); return r.text(); };
const plain = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
/** The busiest pump.fun coin named after a search, if there is one. The name has to match, not just resemble it. */
export function coinFor(name, pairs) {
  const want = plain(name); if (want.length < 3) return null;
  const c = pumpPairs(pairs).filter((p) => plain(p.baseToken.name) === want || plain(p.baseToken.symbol) === want).sort((a, b) => (b.volume?.h24 || 0) - (a.volume?.h24 || 0))[0];
  return c && c.volume?.h24 >= 100 ? { symbol: c.baseToken.symbol, mint: c.baseToken.address, v24: c.volume.h24, cap: c.marketCap ?? null } : null;
}
export class Trends {
  constructor(file, get = getText) { this.file = file; this.get = get; }
  async load() { this.db = await readJson(this.file, { updated: 0, searches: [], news: [], metas: {} }); return this; }
  async update(slugs) {
    const { db } = this, grab = async (label, url, use) => { try { use(await this.get(url)); return 1; } catch (e) { console.error('trends', label, e.message); return 0; } };
    let ok = await grab('searches', TRENDS, (x) => { db.searches = parseTrends(x).slice(0, 20); });
    for (const t of db.searches.slice(0, 15)) await grab(`coin ${t.name}`, COINS(t.name), (x) => { t.coin = coinFor(t.name, JSON.parse(x).pairs ?? []); });
    ok += await grab('news', NEWS('solana memecoin OR "pump.fun"'), (x) => { db.news = pick(parseNews(x).sort((a, b) => b.at - a.at)).slice(0, 20); });
    for (const s of slugs) ok += await grab(s, NEWS(QUERY[s] ?? `${s.replace(/-/g, ' ')} memecoin`), (x) => { const n = parseNews(x); db.metas[s] = { stories: n.length, top: n.slice(0, 3), at: Date.now() }; });
    if (ok) { db.updated = Date.now(); await writeJson(this.file, db); }
  }
}
