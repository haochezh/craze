// Anyone must be able to recalculate the score behind a fill or a liquidation, and see it if we changed anything.
import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Keypair, Transaction } from '@solana/web3.js';
import * as c from 'craze-sdk';
import { lab, GRAND, SOL } from '../sdk/test/lab.js';
import { Exchange } from './chain.mjs';
import { Feed } from './feed.mjs';
import { Ledger } from './ledger.mjs';
import { rpc } from './local.mjs';
import { checkRecord, checkScore, checkTransaction, memo, readMemo } from './proof.mjs';
import { RULES } from './score.mjs';
import { setup } from './setup.mjs';
const dir = () => mkdtemp(join(tmpdir(), 'craze-')), coins = (v, n = 6) => Array.from({ length: n }, (_, i) => [`mint${i}pump`, `pool${i}`, v * (i + 1) * 1.1, v * (i + 1) / 20.7, 900 - 100 * i, 40]);
const record = (market, at, v, before = null) => ({ market, at, score: 0, before, last: before == null ? null : at - 2e4, rules: RULES, coins: coins(v) });
const { recalculate } = await import('./proof.mjs'), scored = (r) => ({ ...r, score: recalculate(r).score });

test('a saved score can be recalculated, and any change to it shows', async () => {
  const l = await new Ledger(await dir()).load(), t = Date.now() - 6e4; await l.add(t, [scored(record('ai', t, 1e4)), scored(record('cat', t, 2e3))]); await l.add(t + 2e4, [scored(record('ai', t + 2e4, 3e4, 40))]); await l.anchor({ net: 'devnet', signature: 'S', slot: 5, n: 2, prices: { ai: 41 } });
  const got = await l.find('devnet', 'cat', t + 3e4), good = await checkRecord(got); assert.ok(good.same && good.sealed); assert.equal(good.head, l.head); assert.equal(got.signature, 'S'); assert.equal(got.links.length, 1, 'the fingerprints in between come along');
  const lie = JSON.parse(got.text); lie.coins[0][2] += 1; assert.equal((await checkRecord({ ...got, text: JSON.stringify(lie) })).sealed, false);
  const swapped = { ...lie, score: recalculate(lie).score }, { sha, seal } = await import('./proof.mjs'), hashes = [got.hashes[0], await sha(JSON.stringify(swapped))], redone = await checkRecord({ ...got, text: JSON.stringify(swapped), hashes, head: await seal(got.prev, got.at, hashes) });
  assert.ok(redone.same && redone.sealed); assert.notEqual(redone.head, l.head, 'a record rewritten from top to bottom no longer leads to the fingerprint on Solana');
  assert.equal(await l.find('devnet', 'cat', t - 6e4), null); assert.deepEqual(readMemo(memo({ at: t, head: l.head }, 41_000_000n)), { at: t, head: l.head, mark: 41 });
});
test('the chain of fingerprints survives a restart, a cut-off line and the end of an hour', async () => {
  const d = await dir(), l = await new Ledger(d).load(), H = 36e5, t = Math.floor(Date.now() / H) * H - 1e4; await l.add(t, [scored(record('ai', t, 1e4))]); const [f] = await readdir(d); await appendFile(join(d, f), '{"n":2,"at":17');
  const m = await new Ledger(d).load(); assert.equal(m.head, l.head); await m.add(t + 2e4, [scored(record('ai', t + 2e4, 1e4, 50))]); for (let i = 0; i < 50 && !(await readdir(d)).some((x) => x.endsWith('.br')); i++) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual((await readdir(d)).map((x) => x.slice(13)).sort(), ['.jsonl', '.jsonl.br']); const got = await m.find('devnet', 'ai', t + 5e3); assert.equal(got.at, t); assert.equal((await m.find('devnet', 'ai', t + 2e4)).prev, got.head); assert.ok((await checkRecord(got)).sealed);
});
test('the feed saves exactly what it scored, and nothing is tradable before it is saved', async () => {
  const d = await dir(), l = await new Ledger(join(d, 's')).load(), mint = (i) => 'abcdefgh'[i] + 'A'.repeat(35) + 'pump'; let v = 1e6;
  const get = async (u) => (u.includes('geckoterminal') ? { data: [...Array(7).keys()].map((i) => ({ relationships: { base_token: { data: { id: `solana_${mint(i)}` } } } })) } : u.includes('/tokens/v1/') ? u.split('/').at(-1).split(',').map((a, i) => ({ chainId: 'solana', pairAddress: 'P' + i, baseToken: { address: a, symbol: 'X', name: 'X' }, volume: { h24: v * (i + 1), h1: v / 9 }, liquidity: { usd: 5e4 }, pairCreatedAt: Date.now() })) : []);
  const f = await new Feed(join(d, 'h.json'), get, l).load(); assert.equal(l.live('trending', 5), null); await f.update(); v = 7e5; await f.update();
  const got = await checkRecord(await l.find('devnet', 'trending', Date.now())); assert.ok(got.same && got.sealed); assert.equal(got.record.score, f.db.metas.trending.score); assert.equal(l.live('trending', 5).score, got.record.score); assert.equal(got.record.coins.length, 7);
});

async function world(slugs) {
  const L = lab(fileURLToPath(new URL('../sdk/test/fixtures/percolator.so', import.meta.url))); L.svm.warpToSlot(1000n); const connection = rpc(L), ledger = await new Ledger(await dir()).load(), level = Object.fromEntries(slugs.map((s) => [s, 4e4]));
  const keys = { house: L.wallet(1000n), oracle: Keypair.generate(), keeper: Keypair.generate(), bank: L.bank }, read = async () => { const at = Math.max(Date.now(), ledger.at + 1); await ledger.add(at, slugs.map((s) => scored({ ...record(s, at, level[s], ledger.sealed.get(s)?.score ?? null), last: at - 6e4 }))); }; await read();
  const deployment = await setup({ connection, keys, send: async (i, s) => { L.send(i, ...s); L.skip(2n); }, cluster: 'local', program: c.PERCOLATOR_MAINNET.toBase58(), mint: L.mint, file: join(await dir(), 'd.json'), metas: slugs.map((slug) => ({ slug, score: ledger.sealed.get(slug).score })), housePerMarket: 20n * GRAND, bufferPerMarket: GRAND, keeperStake: 5n * GRAND, running: SOL });
  const ex = new Exchange({ connection, deployment, program: c.PERCOLATOR_MAINNET.toBase58(), ...keys, live: (s) => ledger.live(s, 5), posted: (a) => ledger.anchor({ net: 'devnet', ...a }), limits: { maxTrade: 40n * GRAND } }), settle = async (n) => { for (let i = 0; i < n; i++) { L.skip(3n); await ex.tick(); } }; await settle(1);
  const chain = { program: deployment.program, oracle: keys.oracle.publicKey.toBase58(), house: keys.house.publicKey.toBase58(), spreadBps: '15', markets: Object.fromEntries(ex.markets.map((m) => [m.slug, { key: m.key.toBase58(), maxMoveBps: '40' }])) };
  const answer = async (url, o) => { // the two places the page asks: Solana, and our server
    if (url === 'rpc') return { result: connection.parsed(JSON.parse(o.body).params[0]) }; const u = new URL(url), [, , , kind, slug] = u.pathname.split('/'), n = (k) => Number(u.searchParams.get(k));
    return kind === 'prices' ? { prices: await ledger.prices('devnet', slug, n('slot'), n('at')) } : ledger.find('devnet', slug, n('at'));
  };
  globalThis.fetch = async (u, o) => { const d = await answer(u, o); return { ok: !!d, status: 200, json: async () => d ?? { error: 'none' } }; };
  const k = L.wallet(100n), owner = k.publicKey, rent = BigInt(await connection.getMinimumBalanceForRentExemption(c.SIZE.portfolio)), x = await c.depositUsdc(c.PERCOLATOR_MAINNET, { dex: ex.dex, mint: L.mint, owner, amount: GRAND, exists: false, rent }), sent = [];
  L.send([c.openTokenAccount({ payer: owner, mint: L.mint }), c.mintTokens({ mint: L.mint, to: c.tokenAccountOf(owner, L.mint), authority: L.bank.publicKey, amount: GRAND })], k, L.bank); const tx = new Transaction({ feePayer: owner, recentBlockhash: L.svm.latestBlockhash() }).add(...x.instructions); tx.sign(k, ...x.signers); await ex.relay(tx.serialize());
  const trade = async (slug, side, usd, close) => { const q = await ex.quote({ owner, slug, side, notional: usd, close }), t = Transaction.from(Buffer.from(q.tx, 'base64')), noted = c.readTrade(c.PERCOLATOR_MAINNET, t.instructions, { owner, portfolio: (await ex.account(owner)).key }); assert.equal(noted.price, q.price); t.partialSign(k); return ex.fill(q.id, t.serialize({ requireAllSignatures: false })); };
  const send = ex.send.bind(ex); ex.send = async (i, s, u) => { const g = await send(i, s, u); sent.push([g, i.at(-1).data[0]]); return g; };
  return { ex, L, ledger, level, read, settle, trade, sent, at: { api: 'http://api', rpc: 'rpc', net: 'devnet', chain } };
}
test('a fill, its close, a price update and a liquidation can all be checked from their signature alone', async () => {
  const w = await world(['ai', 'cat']), whole = (r) => assert.ok(r.score.same && r.score.sealed && r.score.onChain && r.carried, JSON.stringify([r.score.same, r.score.sealed, r.score.onChain, r.carried]));
  for (const side of ['long', 'short']) { const open = await w.trade('cat', side, 500_000_000n); w.level.cat *= 1.02; await w.read(); await w.settle(3); const close = await w.trade('cat', side, 0n, true);
    for (const s of [open, close]) { const r = await checkTransaction({ ...w.at, signature: s }); whole(r); assert.equal(r.kind, 'trade'); assert.equal(r.slug, 'cat'); assert.ok(r.fair, `${r.price} is not ${r.want}`); assert.equal(r.buys, (side === 'long') === (s === open)); } }
  const late = await w.trade('cat', 'long', 500_000_000n), kept = w.ledger.prices; w.ledger.prices = async () => []; const l = await checkTransaction({ ...w.at, signature: late }); w.ledger.prices = kept; whole(l); assert.ok(l.fair && l.markSignature === null, 'a fill is still checked when its price update cannot be found'); await w.trade('cat', 'long', 0n, true);
  await w.trade('ai', 'long', 14_000_000_000n); for (let i = 0; i < 6; i++) { w.level.ai *= 0.8; await w.read(); await w.settle(4); }
  const took = w.sent.find(([, op]) => op === 15); assert.ok(took, 'someone was liquidated'); const r = await checkTransaction({ ...w.at, signature: took[0] }); whole(r); assert.equal(r.kind, 'liquidation'); assert.equal(r.slug, 'ai'); assert.ok(r.mark > 0 && r.markSignature !== took[0]);
  const p = await checkTransaction({ ...w.at, signature: r.markSignature }); whole(p); assert.equal(p.kind, 'price'); await assert.rejects(checkTransaction({ ...w.at, signature: 'f'.repeat(64) }), /no transaction/);
  const s = await checkScore({ ...w.at, slug: 'ai', at: Date.now() - 1 }); assert.ok(s.same && s.sealed);
});
test('an account with every position the engine allows can still trade, and those fills can be checked too', async () => {
  const slugs = Array.from({ length: 9 }, (_, i) => `m${i}`), w = await world(slugs); let held = 0;
  for (const s of slugs) { let g; try { g = await w.trade(s, 'long', 20_000_000n); } catch (e) { assert.equal(held, 8, `${s}: ${e.message.slice(0, 80)}`); break; } held++; const r = await checkTransaction({ ...w.at, signature: g }); assert.ok(r.fair && r.score.same && r.score.sealed && r.score.onChain, s); }
  assert.equal(held, 8, 'Percolator holds eight positions an account'); const r = await checkTransaction({ ...w.at, signature: await w.trade('m3', 'long', 0n, true) }); assert.ok(r.fair && r.score.onChain);
});
