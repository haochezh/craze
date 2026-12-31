// Scores every meta three times a minute from DexScreener's public feed and remembers the last seven days.
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { RULES, pumpPairs, cappedVolume, topShare, rawScore, step } from './score.mjs';
import { THEMES, belongs } from './themes.mjs';
const DAY = 864e5, MIN = 6e4, API = 'https://api.dexscreener.com/metas';
export async function getJson(url) { const r = await fetch(url, { signal: AbortSignal.timeout(15000) }); if (!r.ok) throw new Error(`${r.status} ${url}`); return r.json(); }
export async function writeJson(file, data) { await mkdir(dirname(file), { recursive: true }); await writeFile(file + '.tmp', JSON.stringify(data)); await rename(file + '.tmp', file); }
/** Missing is fine, unreadable is not: stopping beats overwriting somebody's history. */
export async function readJson(file, empty) { try { return JSON.parse(await readFile(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return empty; throw new Error(`${file} is unreadable: ${e.message}`); } }

/** Coin pictures come only from DexScreener's image host. The size is added by the page. */
export const art = (u) => { try { const x = new URL(u); return x.origin === 'https://cdn.dexscreener.com' && x.pathname.startsWith('/cms/images/') ? x.origin + x.pathname : null; } catch { return null; } };

/** Follows all of pump.fun instead of one theme. GeckoTerminal says what is trending, DexScreener says what it traded. */
const TRENDS = { name: 'Trending Today', about: 'Pump.fun coins trending in the last 24 hours' };
const RETIRED = ['new-runners'];
const TRENDING = ['duration=24h&page=1', 'duration=24h&page=2', 'duration=24h&page=3', 'duration=1h&page=1'].map((q) => `https://api.geckoterminal.com/api/v2/networks/solana/trending_pools?${q}`);
const POOLS = 'https://api.geckoterminal.com/api/v2/networks/solana/pools/multi', TOKENS = 'https://api.dexscreener.com/tokens/v1/solana', SEARCH = 'https://api.dexscreener.com/latest/dex/search?q=', MIN_LIQUIDITY = 10_000;

/** Every minute of the last day, then one point every ten minutes back to a week. */
export const DAYS = 7;
export const remember = (hist, now) => hist.filter((p, i) => now - p[0] < DAY || (now - p[0] < DAYS * DAY && (!i || Math.floor(p[0] / (10 * MIN)) !== Math.floor(hist[i - 1][0] / (10 * MIN)))));

export class Feed {
  /** `ledger` keeps every reading with its volumes, so that anyone can recalculate it. */
  constructor(file, get = getJson, ledger = null) { this.file = file; this.get = get; this.ledger = ledger; }
  async load() { this.db = await readJson(this.file, { since: Date.now(), updated: 0, metas: {} }); for (const k of RETIRED) delete this.db.metas[k]; return this; }
  /** The coins trending now, read again every five minutes. An hour-old list is too old to trade on. */
  async trendingPairs(now) {
    const list = this.db.trending ||= { at: 0, tried: 0, mints: [] };
    if (now - list.tried > 5 * MIN) {
      list.tried = now;
      const pages = await Promise.allSettled(TRENDING.map((u) => this.get(u))), found = pages.flatMap((p) => (p.status === 'fulfilled' ? p.value.data ?? [] : [])).map((x) => x.relationships?.base_token?.data?.id?.split('_')[1]);
      const mints = [...new Set(found)].filter((m) => /^[1-9A-HJ-NP-Za-km-z]{28,40}pump$/.test(m ?? '')).slice(0, 90);
      if (mints.length >= RULES.minCoins) Object.assign(list, { at: now, mints });
    }
    return (await this.pairs(list, now)).filter((p) => (p.liquidity?.usd ?? 0) >= MIN_LIQUIDITY);
  }
  /** The coins of one of our own metas, searched for again every five minutes. Search only returns a few at a time, so known ones are kept. */
  async themePairs(slug, now) {
    const t = THEMES[slug], list = (this.db.themes ||= {})[slug] ||= { at: 0, tried: 0, mints: [] };
    if (now - list.tried > 5 * MIN) {
      list.tried = now;
      const pages = await Promise.allSettled(t.find.map((q) => this.get(SEARCH + encodeURIComponent(q)))), ours = pumpPairs(pages.flatMap((p) => (p.status === 'fulfilled' ? p.value.pairs ?? [] : []))).filter((p) => belongs(t, p, now));
      const found = ours.sort((a, b) => (b.volume?.h24 || 0) - (a.volume?.h24 || 0)).map((p) => p.baseToken.address);
      if (found.length) Object.assign(list, { at: now, mints: [...new Set([...found, ...list.mints])].slice(0, 120) });
    }
    return (await this.pairs(list, now)).filter((p) => belongs(t, p, now));
  }
  async pairs(list, now) {
    if (now - list.at > 60 * MIN) throw new Error('no fresh list of coins');
    const calls = []; for (let i = 0; i < list.mints.length; i += 30) calls.push(this.get(`${TOKENS}/${list.mints.slice(i, i + 30).join(',')}`));
    return (await Promise.all(calls)).flat();
  }
  /** How many different wallets traded each coin, from GeckoTerminal, 30 coins at a time so its limit is never reached. New coins go first. */
  async count(now) {
    const w = this.db.wallets, due = Object.entries(w.pools).filter(([, p]) => now - p.asked > 4 * MIN).sort(([, a], [, b]) => a.asked - b.asked || b.v - a.v).slice(0, 30); if (!due.length) return;
    const { data } = await this.get(`${POOLS}/${due.map(([k]) => k).join(',')}`), got = new Map((data ?? []).map((x) => [x.attributes?.address, x.attributes?.transactions])), n = (x) => (Number.isSafeInteger(x) && x > 0 ? x : 0);
    if (!got.size) throw new Error('no wallet counts came back');
    for (const [k, p] of due) { const t = got.get(k); p.asked = now; if (t) Object.assign(p, { h24: n(t.h24?.unique_traders), h1: n(t.h1?.unique_traders) }); }
    w.at = now; w.ready ||= Object.values(w.pools).every((p) => p.asked);
  }
  /** The wallets behind a coin, 0 if not known yet. Null until every coin was counted once, so that starting up moves no score. */
  wallets(c, now) {
    const w = this.db.wallets, v = c.volume?.h24 || 0, k = c.pairAddress; if (k && v > RULES.perWallet) Object.assign(w.pools[k] ||= { asked: 0, h24: 0, h1: 0 }, { seen: now, v });
    return w.ready ? { h24: w.pools[k]?.h24 ?? 0, h1: w.pools[k]?.h1 ?? 0 } : null;
  }
  async update(keep = []) {
    const now = Date.now(), { db } = this, w = db.wallets ||= { at: now, ready: false, pools: {} };
    for (const k in w.pools) if (now - w.pools[k].seen > DAY) delete w.pools[k];
    this.counting ||= this.count(now).catch((e) => console.error('wallets', e.message)).finally(() => { this.counting = null; }); // used from the next reading on
    for (const m of await this.get(`${API}/trending/v1`)) (db.metas[m.slug] ||= { slug: m.slug, hist: [] }).seen = now;
    for (const slug of ['trending', ...Object.keys(THEMES)]) (db.metas[slug] ||= { slug, hist: [] }).seen = now;
    for (const slug of keep) (db.metas[slug] ||= { slug, hist: [] }).seen = now; // a market with money in it is never dropped
    for (const k in db.metas) if (now - db.metas[k].seen > 7 * DAY) delete db.metas[k];
    const all = Object.values(db.metas).sort((a, b) => b.seen - a.seen).slice(0, 50);
    let ok = 0; const records = [];
    for (let i = 0; i < all.length; i += 5) await Promise.all(all.slice(i, i + 5).map(async (m) => {
      try {
        const t = m.slug === 'trending' ? TRENDS : Object.hasOwn(THEMES, m.slug) && THEMES[m.slug], d = t ? { name: t.name, description: t.about, pairs: await (t === TRENDS ? this.trendingPairs(now) : this.themePairs(m.slug, now)) } : await this.get(`${API}/meta/v1/${encodeURIComponent(m.slug)}`), coins = pumpPairs(d.pairs).map((c) => ({ ...c, wallets: this.wallets(c, now) }));
        if (w.ready && now - w.at > 3 * 60 * MIN) throw new Error('no fresh wallet counts');
        const v24 = cappedVolume(coins, 'h24'), v1 = cappedVolume(coins, 'h1'), r = rawScore(v24, v1), before = now - (m.at || 0) < 10 * MIN ? m.score : null, last = m.at ?? null, score = step(before, r.score, (now - m.at) / MIN);
        if (coins.length >= RULES.minCoins || keep.includes(m.slug)) records.push({ market: m.slug, at: now, score, before, last, rules: RULES, coins: coins.map((c) => [c.baseToken.address, c.pairAddress ?? null, c.volume?.h24 || 0, c.volume?.h1 || 0, ...(c.wallets ? [c.wallets.h24, c.wallets.h1] : [])]) });
        Object.assign(m, { name: d.name, about: d.description, at: now, score, base: r.base, heat: r.heat, target: r.score, v24, v1, share: topShare(coins), coins: coins.length,
          top: coins.sort((a, b) => (b.volume?.h24 || 0) - (a.volume?.h24 || 0)).slice(0, 12).map((c) => ({ symbol: c.baseToken.symbol, name: c.baseToken.name, mint: c.baseToken.address, v24: c.volume?.h24 || 0, v1: c.volume?.h1 || 0, cap: c.marketCap ?? null, change: c.priceChange?.h24 ?? null, born: c.pairCreatedAt ?? null, img: art(c.info?.imageUrl) })) });
        const point = [now, +score.toFixed(2), +r.base.toFixed(2), +r.heat.toFixed(2)], end = m.hist.at(-1), prior = m.hist.at(-2);
        if (end && prior && end[0] - prior[0] < 0.9 * MIN) m.hist[m.hist.length - 1] = point; else m.hist.push(point); // one point a minute, the newest always current
        m.hist = remember(m.hist, now);
        ok++;
      } catch (e) { console.error(m.slug, e.message); }
    }));
    if (!ok) throw new Error('no meta could be read');
    await this.ledger?.add(now, records);
    db.updated = now;
    await writeJson(this.file, db);
  }
  isOpen(m) { return m.coins >= RULES.minCoins && Date.now() - m.at < 5 * MIN; }
  list() { return Object.values(this.db.metas).filter((m) => m.at).sort((a, b) => b.score - a.score); }
}
