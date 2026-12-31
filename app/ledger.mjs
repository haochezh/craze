// Saves every score with the volumes it came from, one file an hour, and remembers which Solana transaction carries which
// fingerprint. Trades and on-chain prices only ever use a score that is already saved here. See proof.mjs for the checking side.
import { appendFile, mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, brotliDecompress, constants as z } from 'node:zlib';
import { FIRST, seal, sha } from './proof.mjs';
export const HOUR = 36e5, KEPT_DAYS = 180, FRESH = 3e5;
const pack = promisify(brotliCompress), unpack = promisify(brotliDecompress), name = (t) => new Date(t).toISOString().slice(0, 13), start = (f) => Date.parse(`${f.slice(0, 13)}:00:00Z`);

export class Ledger {
  constructor(dir) { Object.assign(this, { dir, n: 0, head: FIRST, at: 0, sealed: new Map(), hour: null, lines: [], old: new Map(), last: Promise.resolve() }); }
  async load() {
    await mkdir(this.dir, { recursive: true });
    const files = (await readdir(this.dir)).filter((f) => /^\d{4}-\d\d-\d\dT\d\d\.jsonl(\.br)?$/.test(f)).sort(), last = files.at(-1); if (!last) return this;
    const lines = await this.read(last), tick = lines.findLast((l) => l.records); this.hour = name(start(last));
    if (last.endsWith('.jsonl')) { this.lines = lines; await this.write(join(this.dir, last), lines.map((l) => JSON.stringify(l) + '\n').join('')); } // a line cut off by a crash is dropped
    if (tick) { Object.assign(this, { n: tick.n, head: tick.head, at: tick.at }); for (const r of tick.records) this.sealed.set(r.market, r); } else throw new Error(`${last} has no scores in it`);
    return this;
  }
  async write(file, data) { await writeFile(file + '.tmp', data); await rename(file + '.tmp', file); }
  async read(f) {
    const raw = await readFile(join(this.dir, f)), text = (f.endsWith('.br') ? await unpack(raw) : raw).toString('utf8'), out = [];
    for (const l of text.split('\n')) if (l) try { out.push(JSON.parse(l)); } catch { console.error(`${f}: a line could not be read`); }
    return out;
  }
  /** One thing at a time, in order, so the chain of fingerprints never forks. */
  turn(f) { const p = this.last.then(f); this.last = p.catch(() => {}); return p; }
  async put(line, at) {
    const h = name(at);
    if (this.hour !== h) { const was = this.hour; Object.assign(this, { hour: h, lines: [] }); if (was) this.close(was).catch((e) => console.error('closing', was, e.message)); }
    await appendFile(join(this.dir, `${h}.jsonl`), JSON.stringify(line) + '\n'); this.lines.push(line);
  }
  async close(h) {
    const f = join(this.dir, `${h}.jsonl`); await this.write(`${f}.br`, await pack(await readFile(f), { params: { [z.BROTLI_PARAM_QUALITY]: 5, [z.BROTLI_PARAM_LGWIN]: 24 } })); await unlink(f);
    for (const x of await readdir(this.dir)) if (/^\d{4}-.*\.br$/.test(x) && Date.now() - start(x) > KEPT_DAYS * 24 * HOUR) await unlink(join(this.dir, x));
  }
  /** Saves one reading of every market. Only then may anyone trade on it. */
  add(at, records) {
    return this.turn(async () => {
      if (!records.length) return; const hashes = await Promise.all(records.map((r) => sha(JSON.stringify(r)))), prev = this.head, head = await seal(prev, at, hashes);
      await this.put({ n: this.n + 1, at, prev, head, records }, at); Object.assign(this, { n: this.n + 1, head, at }); for (const r of records) this.sealed.set(r.market, r);
    });
  }
  /** Remembers a transaction that put prices and a fingerprint on Solana. */
  anchor(a) { return this.turn(() => this.put(a, Date.now())); }
  /** The newest saved score of a market that can be traded, or null. */
  live(slug, least) { const r = this.sealed.get(slug); return r && r.coins.length >= least && Date.now() - r.at < FRESH ? { score: r.score, at: this.at, head: this.head, n: this.n } : null; }
  async file(t) { // the lines of the hour that holds `t`
    const h = name(t); if (h === this.hour) return this.lines; if (this.old.has(h)) return this.old.get(h); if (t > this.at) return [];
    let lines = []; for (const f of [`${h}.jsonl.br`, `${h}.jsonl`]) try { lines = await this.read(f); break; } catch (e) { if (e.code !== 'ENOENT') throw e; }
    this.old.set(h, lines); if (this.old.size > 2) this.old.delete(this.old.keys().next().value); return lines;
  }
  async around(t) { const out = []; for (const x of new Map([t - FRESH, t, t + FRESH].map((x) => [name(x), x])).values()) out.push(...await this.file(x)); return out; }
  /** A market's record at a moment, with all it takes to tie it to a transaction on Solana. Null if there is none. */
  async find(net, slug, t) {
    const lines = await this.around(t), ticks = lines.filter((l) => l.records), i = ticks.findLastIndex((x) => x.at <= t && x.records.some((r) => r.market === slug)); if (i < 0 || t - ticks[i].at > FRESH) return null;
    const upTo = ticks.findLast((x) => x.at <= t).n, tx = lines.find((l) => l.signature && l.net === net && l.n >= upTo), tick = ticks[i], hashes = (x) => Promise.all(x.records.map((r) => sha(JSON.stringify(r)))), links = [];
    for (const x of ticks.slice(i + 1)) if (x.n <= (tx?.n ?? upTo)) links.push({ at: x.at, hashes: await hashes(x) });
    return { text: JSON.stringify(tick.records.find((r) => r.market === slug)), hashes: await hashes(tick), prev: tick.prev, at: tick.at, head: tick.head, links, signature: tx?.signature ?? null };
  }
  /** The latest on-chain prices posted for a market before a slot, newest first. `t` is roughly when that was. */
  async prices(net, slug, slot, t) {
    return (await this.around(t)).filter((l) => l.signature && l.net === net && l.slot <= slot && l.prices[slug] != null).slice(-8).reverse().map((l) => ({ signature: l.signature, slot: l.slot, price: l.prices[slug] }));
  }
}
