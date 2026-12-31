// The whole trading backend against toly's real program, in a local Solana simulator.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Keypair, PublicKey, SystemProgram, Transaction } from '@solana/web3.js';
import * as c from 'craze-sdk';
import { lab, SOL } from '../sdk/test/lab.js';
import { Exchange, Refused, fillPrice, toPrice } from './chain.mjs';
import { setup, plan } from './setup.mjs';
import { rpc } from './local.mjs';
const ELF = fileURLToPath(new URL('../sdk/test/fixtures/percolator.so', import.meta.url)), P = c.PERCOLATOR_MAINNET;

async function world() {
  const L = lab(ELF); L.svm.warpToSlot(1000n);
  const keys = { house: L.wallet(1000n), oracle: Keypair.generate(), keeper: Keypair.generate() }, scores = { ai: 60, degen: 66 }, connection = rpc(L);
  const send = async (ixs, signers) => { L.send(ixs, ...signers); L.skip(2n); };
  const file = join(await mkdtemp(join(tmpdir(), 'craze-')), 'd.json');
  const opts = { connection, send, keys, cluster: 'devnet', program: P.toBase58(), file, metas: [{ slug: 'ai', score: 60 }, { slug: 'degen', score: 66 }], housePerMarket: 20n * SOL, bufferPerMarket: SOL, keeperStake: 5n * SOL, running: SOL };
  const deployment = await setup(opts);
  const ex = new Exchange({ connection, deployment, program: P.toBase58(), ...keys, live: (s) => (scores[s] == null ? null : { score: scores[s] }), limits: { maxTrade: 40n * SOL } });
  const rent = { token: BigInt(await connection.getMinimumBalanceForRentExemption(165)), portfolio: BigInt(await connection.getMinimumBalanceForRentExemption(976)) };
  const sign = (ixs, k) => { const tx = new Transaction({ feePayer: k.publicKey, recentBlockhash: L.svm.latestBlockhash() }).add(...ixs); tx.sign(k); return tx.serialize(); };
  const trader = async (sol) => { const k = L.wallet(100n); await ex.relay(sign(await c.depositSol(P, { dex: ex.dex, owner: k.publicKey, lamports: sol, exists: false, rent }), k)); return k; };
  const trade = async (k, slug, side, sol, close) => { const q = await ex.quote({ owner: k.publicKey, slug, side, notional: sol, close }); const tx = Transaction.from(Buffer.from(q.tx, 'base64')); const a = await ex.account(k.publicKey); const got = c.readTrade(P, tx.instructions, { owner: k.publicKey, portfolio: a.key }); assert.equal(got.buys, (side === 'long') !== !!close); assert.equal(got.qty, q.qty); tx.partialSign(k); await ex.fill(q.id, tx.serialize({ requireAllSignatures: false })); return q; };
  const settle = async (n = 1) => { for (let i = 0; i < n; i++) { L.skip(3n); await ex.tick(); } };
  const worth = async (k) => c.equity(await ex.account(k.publicKey), ex.marketsByKey());
  const conserved = () => { const d = c.parseDex(L.read(ex.dex)); assert.equal(d.capital + d.insurance + d.residual + d.rewards + d.buffer, d.vaultBalance); };
  await settle(); return { L, ex, keys, scores, opts, deployment, trader, trade, settle, worth, conserved, rent, sign };
}
const refused = (re) => (e) => e instanceof Refused && re.test(e.message);

test('setup can be run twice without creating anything twice', async () => {
  const w = await world(); assert.deepEqual(await setup(w.opts), w.deployment); assert.equal(w.deployment.markets.length, 2);
});
test('two traders on opposite sides of one market, both paid correctly', async () => {
  const w = await world(), a = await w.trader(2n * SOL), b = await w.trader(2n * SOL);
  await w.trade(a, 'degen', 'long', 5n * SOL); await w.trade(b, 'degen', 'short', 8n * SOL); await w.trade(a, 'ai', 'short', 2n * SOL);
  w.scores.degen = 69.3; await w.settle(30);
  await w.trade(a, 'degen', 'long', 0n, true); await w.trade(b, 'degen', 'short', 0n, true); await w.trade(a, 'ai', 'short', 0n, true);
  const [x, y] = [await w.worth(a), await w.worth(b)]; w.conserved();
  assert.ok(x > 2_200_000_000n && x < 2_250_000_000n, `long made ${x}`); assert.ok(y < 1_600_000_000n && y > 1_550_000_000n, `short lost ${y}`);
  const acct = await w.ex.account(a.publicKey); assert.ok(acct.legs.every((l) => l.side === 'flat'));
  const before = w.L.svm.getBalance(a.publicKey.toBase58());
  await w.ex.relay(w.sign(await c.withdrawSol(P, { dex: w.ex.dex, owner: a.publicKey, lamports: acct.capital, legs: [], rent: w.rent }), a));
  assert.ok(w.L.svm.getBalance(a.publicKey.toBase58()) - before > acct.capital - 100_000n, 'SOL is back in the wallet');
});
test('you cannot trade against a price that is still catching up', async () => {
  const m = { maxMoveBps: 40n, imBps: 500n, mmBps: 250n }, mark = toPrice(60);
  assert.ok(fillPrice({ side: 'long', close: false, mark, live: toPrice(61), market: m }) > toPrice(61));
  assert.ok(fillPrice({ side: 'short', close: false, mark, live: toPrice(61), market: m }) < mark);
  assert.throws(() => fillPrice({ side: 'long', close: false, mark, live: toPrice(63), market: m }), refused(/too fast/));
  assert.equal(fillPrice({ side: 'long', close: true, mark, live: toPrice(50), market: m }), mark - (mark * 40n) / 10000n);
});
test('a signed quote cannot be changed, reused, or used after the price moves', async () => {
  const w = await world(), a = await w.trader(2n * SOL), signed = async () => { const q = await w.ex.quote({ owner: a.publicKey, slug: 'ai', side: 'long', notional: SOL }), tx = Transaction.from(Buffer.from(q.tx, 'base64')); return [q, tx]; };
  let [q, tx] = await signed(); tx.instructions.at(-1).data[2] ^= 1; tx.partialSign(a); await assert.rejects(w.ex.fill(q.id, tx.serialize({ requireAllSignatures: false })), refused(/changed/));
  [q, tx] = await signed(); await assert.rejects(w.ex.fill(q.id, tx.serialize({ requireAllSignatures: false })), refused(/signature/));
  [q, tx] = await signed(); tx.partialSign(a); w.scores.ai = 61; await assert.rejects(w.ex.fill(q.id, tx.serialize({ requireAllSignatures: false })), refused(/moved/)); w.scores.ai = 60;
  [q, tx] = await signed(); tx.partialSign(a); const raw = tx.serialize({ requireAllSignatures: false }); await w.ex.fill(q.id, raw); await assert.rejects(w.ex.fill(q.id, raw), refused(/expired/));
});
test('losing traders are liquidated automatically and the house stays square', async () => {
  const w = await world(), a = await w.trader(SOL); await w.trade(a, 'degen', 'long', 15n * SOL);
  w.scores.degen = 62.5; await w.settle(25);
  const acct = await w.ex.account(a.publicKey); assert.ok(acct.legs.every((l) => l.side === 'flat')); assert.ok(acct.capital > 0n, 'the trader keeps what is left');
  assert.ok((await w.ex.account(w.keys.keeper.publicKey)).legs.every((l) => l.side === 'flat')); w.conserved();
});
/** Anyone can add a market of their own to an exchange. Eve holds a crumb in hers, with a price only she sets. */
async function rigged(w, eve, bob, { pump = false } = {}) {
  const { L, ex } = w, k = Keypair.generate(), rent = Number(L.svm.minimumBalanceForRentExemption(BigInt(c.SIZE.market))), me = eve.publicKey, a = { dex: ex.dex, market: k.publicKey };
  L.send([SystemProgram.createAccount({ fromPubkey: me, newAccountPubkey: k.publicKey, space: c.SIZE.market, lamports: rent, programId: P }), c.createMarket(P, { ...a, oracle: me, feeRecipient: me, insuranceAuth: me, bufferAuth: me, initPrice: 1_000_000n, imBps: 10_000n, mmBps: 8000n, liqFeeBps: 0n, tradeFeeBps: 0n, maxMoveBps: 1000n, minMm: 1n })], eve, k);
  const push = (to) => { L.skip(3n); const m = c.parseMarket(L.read(k.publicKey)); L.send([c.updateOracle(P, { market: k.publicKey, oracle: me, price: c.stepToward(m.price, to, m.maxMoveBps, 3n) })], eve); return c.parseMarket(L.read(k.publicKey)).price; };
  push(1_000_000n); const [x, y] = [await ex.account(me), await ex.account(bob.publicKey)], other = x.legs.map((l) => l.market);
  L.send([...other.map((m) => c.refreshLeg(P, { dex: ex.dex, market: m, portfolio: x.key })), c.trade(P, { ...a, long: x.key, longOwner: me, short: y.key, shortOwner: bob.publicKey, mode: c.MODE.net, qty: 1000n, price: 1_000_000n, legMarkets: other })], eve, bob);
  if (pump) while (push(1_000_000_000_000n) < 1_000_000_000_000n);
}
for (const pump of [false, true]) test(`a position in a stranger’s market${pump ? ', with a huge made-up gain,' : ''} does not hide a trader from the liquidator`, async () => {
  const w = await world(), eve = await w.trader(SOL), bob = await w.trader(SOL), held = async () => (await w.ex.account(eve.publicKey)).legs.filter((l) => l.side !== 'flat' && w.ex.markets.some((m) => m.key.equals(l.market)));
  await w.trade(eve, 'degen', 'long', 15n * SOL); await rigged(w, eve, bob, { pump });
  await assert.rejects(w.ex.quote({ owner: eve.publicKey, slug: 'ai', side: 'long', notional: SOL }), refused(/outside CRAZE/));
  w.scores.degen = 62.5; await w.settle(25); assert.equal((await held()).length, 0); w.conserved();
});
test('after a lone trader goes bankrupt, the market opens again by itself', async () => {
  const w = await world(), a = await w.trader(SOL), b = await w.trader(2n * SOL); await w.trade(a, 'degen', 'long', 15n * SOL);
  const liquidateAll = w.ex.liquidateAll; w.ex.liquidateAll = async () => 0; w.scores.degen = 58; await w.settle(40); // the liquidator was away while the score fell
  w.ex.liquidateAll = liquidateAll; await w.settle(2);
  assert.ok((await w.ex.account(a.publicKey)).legs.every((l) => l.side === 'flat')); assert.equal(w.ex.state.get('degen').status, 'active');
  assert.ok(w.ex.state.get('degen').house.legs.every((l) => l.side === 'flat'), 'nothing is left behind'); await w.trade(b, 'degen', 'long', SOL); await w.trade(b, 'degen', 'long', 0n, true); w.conserved();
});
test('prices that fall behind say so until they have caught up', async () => {
  const w = await world(); assert.equal(w.ex.behind, false); w.scores.ai = 63; await w.settle(); assert.equal(w.ex.behind, true);
  await w.settle(20); assert.equal(w.ex.behind, false); await w.ex.refresh(); assert.ok(Math.abs(Number(w.ex.state.get('ai').price) / 1e6 - 63) < 0.04);
});
test('limits: trade size, house exposure, quiet metas and missing scores', async () => {
  const w = await world(), a = await w.trader(20n * SOL), q = (slug, notional, side = 'long') => w.ex.quote({ owner: a.publicKey, slug, side, notional });
  await assert.rejects(q('ai', 1n), refused(/smallest/)); await assert.rejects(q('ai', 50n * SOL), refused(/largest/)); await assert.rejects(q('nope', SOL), refused(/not on-chain/));
  await w.trade(a, 'ai', 'long', 19n * SOL); await assert.rejects(q('ai', 10n * SOL), refused(/full/)); await assert.rejects(q('ai', SOL, 'short'), refused(/Close your long/));
  w.scores.degen = null; await assert.rejects(q('degen', SOL), refused(/paused/)); w.scores.degen = 3; await assert.rejects(q('degen', SOL), refused(/too quiet/));
});
test('the relay only passes on CRAZE transactions signed by their owner', async () => {
  const w = await world(), a = w.L.wallet(5n), ixs = await c.depositSol(P, { dex: w.ex.dex, owner: a.publicKey, lamports: SOL, exists: false, rent: w.rent });
  ixs[0].programId = Keypair.generate().publicKey; await assert.rejects(w.ex.relay(w.sign(ixs, a)), refused(/not a CRAZE/));
});
test('the setup plan adds up', () => {
  const p = plan({ metas: [1, 2, 3], housePerMarket: 10n, bufferPerMarket: 2n, keeperStake: 5n, running: 1n, rent: { dex: 1n, market: 1n, portfolio: 1n, token: 1n } });
  assert.equal(p.rents, 10n); assert.equal(p.total, 10n + 36n + 5n + 2n);
});
