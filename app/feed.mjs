// Scores every meta three times a minute from DexScreener's public feed and remembers the last day.
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { RULES, pumpPairs, cappedVolume, topShare, rawScore, step } from './score.mjs';
const DAY = 864e5, MIN = 6e4, API = 'https://api.dexscreener.com/metas';
export async function getJson(url) { const r = await fetch(url, { signal: AbortSignal.timeout(15000) }); if (!r.ok) throw new Error(`${r.status} ${url}`); return r.json(); }
export async function writeJson(file, data) { await mkdir(dirname(file), { recursive: true }); await writeFile(file + '.tmp', JSON.stringify(data)); await rename(file + '.tmp', file); }
/** Missing is fine, unreadable is not: stopping beats overwriting somebody's history. */
export async function readJson(file, empty) { try { return JSON.parse(await readFile(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return empty; throw new Error(`${file} is unreadable: ${e.message}`); } }

export class Feed {
  constructor(file, get = getJson) { this.file = file; this.get = get; }
  async load() { this.db = await readJson(this.file, { since: Date.now(), updated: 0, metas: {} }); return this; }
  async update(keep = []) {
    const now = Date.now(), { db } = this;
    for (const m of await this.get(`${API}/trending/v1`)) (db.metas[m.slug] ||= { slug: m.slug, hist: [] }).seen = now;
    for (const slug of keep) (db.metas[slug] ||= { slug, hist: [] }).seen = now; // a market with money in it is never dropped
    for (const k in db.metas) if (now - db.metas[k].seen > 7 * DAY) delete db.metas[k];
    const all = Object.values(db.metas).sort((a, b) => b.seen - a.seen).slice(0, 50);
    let ok = 0;
    for (let i = 0; i < all.length; i += 5) await Promise.all(all.slice(i, i + 5).map(async (m) => {
      try {
        const d = await this.get(`${API}/meta/v1/${encodeURIComponent(m.slug)}`), coins = pumpPairs(d.pairs);
        const v24 = cappedVolume(coins, 'h24'), v1 = cappedVolume(coins, 'h1'), r = rawScore(v24, v1), score = step(now - (m.at || 0) < 10 * MIN ? m.score : null, r.score, (now - m.at) / MIN);
        Object.assign(m, { name: d.name, about: d.description, at: now, score, base: r.base, heat: r.heat, target: r.score, v24, v1, share: topShare(coins), coins: coins.length,
          top: coins.sort((a, b) => (b.volume?.h24 || 0) - (a.volume?.h24 || 0)).slice(0, 12).map((c) => ({ symbol: c.baseToken.symbol, name: c.baseToken.name, mint: c.baseToken.address, v24: c.volume?.h24 || 0, v1: c.volume?.h1 || 0, cap: c.marketCap ?? null, change: c.priceChange?.h24 ?? null, born: c.pairCreatedAt ?? null })) });
        const point = [now, +score.toFixed(2), +r.base.toFixed(2), +r.heat.toFixed(2)], last = m.hist.at(-1), before = m.hist.at(-2);
        if (last && before && last[0] - before[0] < 0.9 * MIN) m.hist[m.hist.length - 1] = point; else m.hist.push(point); // one point a minute, the newest always current
        m.hist = m.hist.filter((p) => now - p[0] < DAY);
        ok++;
      } catch (e) { console.error(m.slug, e.message); }
    }));
    if (!ok) throw new Error('no meta could be read');
    db.updated = now;
    await writeJson(this.file, db);
  }
  isOpen(m) { return m.coins >= RULES.minCoins && Date.now() - m.at < 5 * MIN; }
  list() { return Object.values(this.db.metas).filter((m) => m.at).sort((a, b) => b.score - a.score); }
}
