// Lets anyone recalculate a craze score and see that it was not changed afterwards. Runs in the browser, on the server and in
// `npm run check`. Every reading is saved with each coin's volume. Its fingerprint goes on Solana in the same transaction as
// the price it set, and every fingerprint includes the one before it.
import bs58 from 'bs58';
import { counted, rawScore, step } from './score.mjs';
export const MEMO = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr', FIRST = '0'.repeat(64);
export const sha = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');
/** A reading's fingerprint: the one before it, the time, and the fingerprint of each market's record. */
export const seal = (prev, at, hashes) => sha([prev, at, ...hashes].join('\n'));
/** What goes on Solana. A trade also names the on-chain price the house saw when it quoted, in millionths. */
export const memo = ({ at, head }, mark) => `craze ${at} ${head}${mark == null ? '' : ` ${mark}`}`;
export const readMemo = (s) => { const m = /^craze (\d{13}) ([0-9a-f]{64})(?: (\d+))?$/.exec(s ?? ''); return m && { at: +m[1], head: m[2], mark: m[3] ? Number(m[3]) / 1e6 : null }; };

/** The score, worked out again from the volumes in a record, with every number on the way. */
export function recalculate({ coins, rules, before, last, at }) {
  const list = coins.map(([, , h24, h1, w24, w1]) => ({ volume: { h24, h1 }, wallets: w24 == null ? null : { h24: w24, h1: w1 } })), day = counted(list, 'h24', rules), hour = counted(list, 'h1', rules), sum = (v) => v.reduce((a, b) => a + b, 0), v24 = sum(day), v1 = sum(hour), raw = rawScore(v24, v1, rules);
  return { day, hour, v24, v1, ...raw, target: raw.score, score: step(before, raw.score, before == null ? 1 : (at - last) / 6e4, rules) };
}
/** Checks what the server sent: the maths, then the fingerprints up to the one that is on Solana. `text` is hashed exactly as it came. */
export async function checkRecord({ text, hashes, prev, at, head, links = [] }) {
  const record = JSON.parse(text), maths = recalculate(record), good = await seal(prev, at, hashes);
  const heads = [good]; for (const l of links) heads.push(await seal(heads.at(-1), l.at, l.hashes));
  return { record, maths, same: maths.score === record.score, sealed: record.at === at && hashes.includes(await sha(text)) && good === head, heads, head: heads.at(-1) };
}

// ------------------------------------------------------------------ Solana, read directly and not through CRAZE's server
export async function transaction(rpc, signature) {
  const ask = () => fetch(rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getTransaction', params: [signature, { encoding: 'jsonParsed', commitment: 'confirmed', maxSupportedTransactionVersion: 0 }] }) });
  let r = await ask(); for (let i = 1; r.status === 429 && i < 4; i++) { await new Promise((ok) => setTimeout(ok, 1500 * i)); r = await ask(); }
  const { result, error } = await r.json(); if (error) throw new Error(error.message); return result;
}
const u64 = (d, at) => Number(new DataView(d.buffer, d.byteOffset).getBigUint64(at, true));
/** What a transaction did in Percolator: { kind: 'price' | 'trade' | 'liquidation', … }, and the fingerprint it carries. */
export function readTransaction(tx, program) {
  const out = { slot: tx.slot, time: tx.blockTime * 1e3, failed: !!tx.meta?.err, signers: tx.transaction.message.accountKeys.filter((k) => k.signer).map((k) => k.pubkey), stamp: null, kind: null, prices: {} };
  for (const i of tx.transaction.message.instructions) {
    if (i.programId === MEMO) { out.stamp = readMemo(i.parsed); continue; } if (i.programId !== program || !i.data) continue;
    const d = bs58.decode(i.data), k = i.accounts;
    if (d[0] === 4 && d.length === 9) { out.kind ??= 'price'; out.prices[k[0]] = u64(d, 1) / 1e6; }
    if (d[0] === 11) k.slice(5).forEach((market, j) => { const o = 1 + 18 * j, qty = u64(d, o + 2); if (qty) Object.assign(out, { kind: 'trade', market, qty: qty / 1e6, price: u64(d, o + 10) / 1e6, buyer: k[3], seller: k[4] }); });
    if (d[0] === 15) Object.assign(out, { kind: 'liquidation', accounts: k.slice(4).filter((_, j) => u64(d, 1 + 8 * j)) }); // someone takes the position over
    if (d[0] === 12) Object.assign(out, { kind: 'liquidation', accounts: k.slice(2) }); // everything a bankrupt account had
  }
  return out;
}
/** The house's rule: the worse of the score and the on-chain price for the trader, plus 0.15%. In dollars, like the prices above. */
export const quoted = (score, mark, buys, spreadBps = 15) => { const m = (x) => BigInt(Math.max(1, Math.round(x * 1e6))), a = m(score), b = m(mark), ref = buys === a > b ? a : b, s = (ref * BigInt(spreadBps)) / 10_000n + 1n; return Number(buys ? ref + s : ref - s) / 1e6; };

const get = async (api, path) => { const r = await fetch(api + path, { cache: 'no-store' }), d = await r.json(); if (!r.ok) throw new Error(d.error || 'That could not be read.'); return d; };
/** One market's score at one moment. `at` is in milliseconds. Reads the fingerprint from Solana itself. */
export async function checkScore({ api, rpc, net, chain, slug, at }) {
  const got = await get(api, `/api/${net}/record/${slug}?at=${at}`), c = await checkRecord(got), tx = got.signature ? await transaction(rpc, got.signature).catch(() => null) : null, on = tx && readTransaction(tx, chain.program);
  return { ...c, got, slug, signature: got.signature, onChain: on ? !on.failed && on.stamp?.head === c.head && on.signers.includes(chain.oracle) : null, price: on?.prices[chain.markets[slug]?.key] ?? null };
}
/** A fill, a liquidation or a price update, from its signature alone. */
export async function checkTransaction({ api, rpc, net, chain, signature }) {
  const tx = await transaction(rpc, signature); if (!tx) throw new Error('Solana has no transaction with that signature on this network.');
  const t = readTransaction(tx, chain.program), slugs = Object.fromEntries(Object.entries(chain.markets).map(([s, m]) => [m.key, s])); if (t.failed) throw new Error('That transaction failed, so nothing was traded.');
  if (!t.kind) throw new Error('That is not a CRAZE trade, liquidation or price update.');
  const ours = t.kind === 'price' ? Object.keys(t.prices) : t.kind === 'trade' ? [t.market] : t.accounts, slug = ours.map((k) => slugs[k]).find(Boolean); if (!slug) throw new Error('That transaction is not on a CRAZE market.');
  const key = chain.markets[slug].key, out = { kind: t.kind, slug, time: t.time, signature };
  // The on-chain price in force is the last one posted before this transaction. The server says where it is, Solana says what it was.
  if (t.kind !== 'price') { const { prices } = await get(api, `/api/${net}/prices/${slug}?slot=${t.slot}&at=${t.time}`), p = t.stamp?.mark != null ? prices.find((x) => x.price === t.stamp.mark) : prices[0], u = p && readTransaction(await transaction(rpc, p.signature), chain.program); if (u && !u.failed && u.slot <= t.slot && u.signers.includes(chain.oracle)) Object.assign(out, { mark: u.prices[key], markSignature: p.signature, stamp: u.stamp }); } else Object.assign(out, { mark: t.prices[key], markSignature: signature });
  if (out.mark == null && t.stamp?.mark != null) Object.assign(out, { mark: t.stamp.mark, markSignature: null }); // the trade names the price, but the update that set it was not found
  out.stamp = t.stamp ?? out.stamp; if (!out.stamp) throw new Error('This is from before we started saving scores.');
  out.score = await checkScore({ api, rpc, net, chain, slug, at: out.stamp.at }); out.carried = out.score.heads.includes(out.stamp.head);
  if (out.carried) Object.assign(out.score, { onChain: true, signature: t.stamp ? signature : out.markSignature }); // read from Solana above, so there is no need to wait for a later price update
  if (t.kind === 'trade') { const buys = !!chain.markets[slug] && t.seller === chain.house, want = out.mark == null || !t.price ? null : quoted(out.score.maths.score, out.mark, buys, Number(chain.spreadBps)), near = (a) => Math.abs(a - t.price) < 2e-6;
    // Closing always works, so in a fast move it is filled at the furthest price the engine allows, which is better for the trader.
    const edge = want != null && out.mark * (1 + (buys ? 1 : -1) * Number(chain.markets[slug].maxMoveBps) / 1e4); Object.assign(out, { buys, price: t.price || out.mark, qty: t.qty, want, fair: want == null ? null : near(want) || (near(edge) && (buys ? edge < want : edge > want)) }); }
  return out;
}
