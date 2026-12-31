// The whole trading backend against toly's real program, in a local Solana simulator.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Keypair, PublicKey, SystemProgram, Transaction } from '@solana/web3.js';
import * as c from 'craze-sdk';
import { lab, GRAND, SOL } from '../sdk/test/lab.js';
import { CLAIM, Exchange, Refused, fillPrice, toPrice } from './chain.mjs';
import { setup, plan } from './setup.mjs';
import { rpc } from './local.mjs';
const ELF = fileURLToPath(new URL('../sdk/test/fixtures/percolator.so', import.meta.url)), P = c.PERCOLATOR_MAINNET;

async function world() {
  const L = lab(ELF); L.svm.warpToSlot(1000n);
  const keys = { house: L.wallet(1000n), oracle: Keypair.generate(), keeper: Keypair.generate(), bank: L.bank }, scores = { ai: 60, degen: 66 }, connection = rpc(L);
  const send = async (ixs, signers) => { L.send(ixs, ...signers); L.skip(2n); };
  const file = join(await mkdtemp(join(tmpdir(), 'craze-')), 'd.json');
  const opts = { connection, send, keys, cluster: 'devnet', program: P.toBase58(), mint: L.mint, file, metas: [{ slug: 'ai', score: 60 }, { slug: 'degen', score: 66 }], housePerMarket: 20n * GRAND, bufferPerMarket: GRAND, keeperStake: 5n * GRAND, running: SOL };
  const deployment = await setup(opts);
  const ex = new Exchange({ connection, deployment, program: P.toBase58(), ...keys, live: (s) => (scores[s] == null ? null : { score: scores[s] }), limits: { maxTrade: 40n * GRAND } });
  const rent = BigInt(await connection.getMinimumBalanceForRentExemption(c.SIZE.portfolio)), mint = L.mint;
  const sign = (ixs, k, more = []) => { const tx = new Transaction({ feePayer: k.publicKey, recentBlockhash: L.svm.latestBlockhash() }).add(...ixs); tx.sign(k, ...more); return tx.serialize(); };
  const trader = async (usd) => {
    const k = L.wallet(100n), owner = k.publicKey, x = await c.depositUsdc(P, { dex: ex.dex, mint, owner, amount: usd, exists: false, rent });
    L.send([c.openTokenAccount({ payer: owner, mint }), c.mintTokens({ mint, to: c.tokenAccountOf(owner, mint), authority: L.bank.publicKey, amount: usd })], k, L.bank); await ex.relay(sign(x.instructions, k, x.signers)); return k;
  };
  const trade = async (k, slug, side, usd, close) => { const q = await ex.quote({ owner: k.publicKey, slug, side, notional: usd, close }); const tx = Transaction.from(Buffer.from(q.tx, 'base64')); const a = await ex.account(k.publicKey); const got = c.readTrade(P, tx.instructions, { owner: k.publicKey, portfolio: a.key }); assert.equal(got.buys, (side === 'long') !== !!close); assert.equal(got.qty, q.qty); tx.partialSign(k); await ex.fill(q.id, tx.serialize({ requireAllSignatures: false })); return q; };
  const settle = async (n = 1) => { for (let i = 0; i < n; i++) { L.skip(3n); await ex.tick(); } };
  const worth = async (k) => c.equity(await ex.account(k.publicKey), ex.marketsByKey());
  // The vault holds exactly what the books say it owes, over every account and market of the exchange.
  const all = (size, at, parse) => L.svm.getProgramAccounts(P.toBase58()).map((a) => Buffer.from(a.data)).filter((d) => d.length === size && new PublicKey(d.subarray(at, at + 32)).equals(ex.dex)).map(parse);
  const surplus = () => L.token(c.parseDex(L.read(ex.dex)).vault) - c.onTheBooks(all(c.SIZE.portfolio, 8, c.parsePortfolio), all(c.SIZE.market, 16, c.parseMarket)), spare = surplus(), conserved = () => assert.equal(surplus(), spare);
  await settle(); return { L, ex, keys, scores, opts, deployment, trader, trade, settle, worth, conserved, rent, sign };
}
const refused = (re) => (e) => e instanceof Refused && re.test(e.message);

test('setup can be run twice without creating anything twice', async () => {
  const w = await world(); assert.deepEqual(await setup(w.opts), w.deployment); assert.equal(w.deployment.markets.length, 2);
});
test('two traders on opposite sides of one market, both paid correctly', async () => {
  const w = await world(), a = await w.trader(2n * GRAND), b = await w.trader(2n * GRAND);
  await w.trade(a, 'degen', 'long', 5n * GRAND); await w.trade(b, 'degen', 'short', 8n * GRAND); await w.trade(a, 'ai', 'short', 2n * GRAND);
  w.scores.degen = 69.3; await w.settle(30);
  await w.trade(a, 'degen', 'long', 0n, true); await w.trade(b, 'degen', 'short', 0n, true); await w.trade(a, 'ai', 'short', 0n, true);
  const [x, y] = [await w.worth(a), await w.worth(b)]; w.conserved();
  assert.ok(x > 2_200_000_000n && x < 2_250_000_000n, `long made ${x}`); assert.ok(y < 1_600_000_000n && y > 1_550_000_000n, `short lost ${y}`);
  const acct = await w.ex.account(a.publicKey); assert.ok(acct.legs.every((l) => l.side === 'flat'));
  const purse = c.tokenAccountOf(a.publicKey, w.L.mint), before = w.L.token(purse);
  await w.ex.relay(w.sign(await c.withdrawUsdc(P, { dex: w.ex.dex, mint: w.L.mint, owner: a.publicKey, amount: acct.capital, legs: acct.legs }), a));
  assert.equal(w.L.token(purse) - before, acct.capital, 'the dollars are back in the wallet'); assert.equal((await w.ex.account(a.publicKey)).legs.length, 0, 'nothing is left waiting'); w.conserved();
});
test('you cannot trade against a price that is still catching up', async () => {
  const m = { maxMoveBps: 40n, imBps: 500n, mmBps: 250n }, mark = toPrice(60);
  assert.ok(fillPrice({ side: 'long', close: false, mark, live: toPrice(61), market: m }) > toPrice(61));
  assert.ok(fillPrice({ side: 'short', close: false, mark, live: toPrice(61), market: m }) < mark);
  assert.throws(() => fillPrice({ side: 'long', close: false, mark, live: toPrice(63), market: m }), refused(/too fast/));
  assert.equal(fillPrice({ side: 'long', close: true, mark, live: toPrice(50), market: m }), mark - (mark * 40n) / 10000n);
});
test('a signed quote cannot be changed, reused, or used after the price moves', async () => {
  const w = await world(), a = await w.trader(2n * GRAND), signed = async () => { const q = await w.ex.quote({ owner: a.publicKey, slug: 'ai', side: 'long', notional: GRAND }), tx = Transaction.from(Buffer.from(q.tx, 'base64')); return [q, tx]; };
  let [q, tx] = await signed(); tx.instructions.at(-1).data[2] ^= 1; tx.partialSign(a); await assert.rejects(w.ex.fill(q.id, tx.serialize({ requireAllSignatures: false })), refused(/changed/));
  [q, tx] = await signed(); await assert.rejects(w.ex.fill(q.id, tx.serialize({ requireAllSignatures: false })), refused(/signature/));
  [q, tx] = await signed(); tx.partialSign(a); w.scores.ai = 61; await assert.rejects(w.ex.fill(q.id, tx.serialize({ requireAllSignatures: false })), refused(/moved/)); w.scores.ai = 60;
  [q, tx] = await signed(); tx.partialSign(a); const raw = tx.serialize({ requireAllSignatures: false }); await w.ex.fill(q.id, raw); await assert.rejects(w.ex.fill(q.id, raw), refused(/expired/));
});
test('losing traders are liquidated automatically and the house stays square', async () => {
  const w = await world(), a = await w.trader(GRAND); await w.trade(a, 'degen', 'long', 15n * GRAND);
  w.scores.degen = 62.5; await w.settle(25);
  const acct = await w.ex.account(a.publicKey), by = w.ex.marketsByKey(), [leg] = acct.legs, size = c.notional(c.contracts(leg, by[leg.market.toBase58()]), by[leg.market.toBase58()].price);
  assert.ok(size > 0n && size < 15n * GRAND, 'only as much as needed was closed'); assert.ok(await w.worth(a) * 10_000n >= size * 250n, 'what is left has enough margin again');
  assert.ok((await w.ex.account(w.keys.keeper.publicKey)).legs.every((l) => l.side === 'flat')); w.conserved();
});
/** Anyone can add a market of their own to an exchange. Eve holds a crumb in hers, with a price only she sets. */
async function rigged(w, eve, bob, { pump = false } = {}) {
  const { L, ex } = w, k = Keypair.generate(), rent = Number(L.svm.minimumBalanceForRentExemption(BigInt(c.SIZE.market))), me = eve.publicKey, a = { dex: ex.dex, market: k.publicKey }, get = () => c.parseMarket(L.read(k.publicKey));
  L.send([SystemProgram.createAccount({ fromPubkey: me, newAccountPubkey: k.publicKey, space: c.SIZE.market, lamports: rent, programId: P }), c.createMarket(P, { ...a, mint: L.mint, oracle: me, feeRecipient: me, insuranceAuth: me, bufferAuth: me, rentTo: me, imBps: 10_000n, mmBps: 1000n, liqFeeBps: 0n, tradeFeeBps: 0n, maxMoveBps: 150n, minMm: 1n })], eve, k);
  const push = (to) => { L.skip(3n); L.send([c.updateOracle(P, { market: k.publicKey, oracle: me, price: c.stepToward(get().price, to, 150n, 3n) })], eve); return get().price; };
  push(1_000_000n); const [x, y] = [await ex.account(me), await ex.account(bob.publicKey)];
  L.send([...ex.refreshOf(x), ...ex.refreshOf(y), c.trade(P, { ...a, marketId: get().id, buyer: { ...x, owner: me }, seller: { ...y, owner: bob.publicKey }, qty: 500_000n, price: 1_000_000n })], eve, bob);
  if (pump) while (push(1_000_000_000n) < 1_000_000_000n);
  return { market: k.publicKey, get };
}
for (const pump of [false, true]) test(`a position in a stranger’s market${pump ? ', with a huge gain that nobody can pay (percolator-lean#484),' : ''} does not hide a trader from the liquidator`, async () => {
  const w = await world(), eve = await w.trader(GRAND), bob = await w.trader(GRAND / 1000n), margin = async () => {
    await w.ex.refresh(); const s = w.ex.state.get('degen'), p = await w.ex.account(eve.publicKey), mine = p.legs.filter((l) => l.marketId === s.id);
    const size = mine.reduce((n, l) => n + c.notional(c.contracts(l, s), s.price), 0n), worth = mine.reduce((n, l) => n + l.gain + c.unsettled(l, s), p.capital + p.lockedMm); return size ? Number(worth) / Number(size) : 1;
  };
  await w.trade(eve, 'degen', 'long', 14n * GRAND); const r = await rigged(w, eve, bob, { pump });
  if (pump) { w.L.send(w.ex.refreshOf(await w.ex.account(eve.publicKey)), w.L.wallet(1n)); assert.ok((await w.ex.account(eve.publicKey)).legs.some((l) => l.gain > 400_000_000n)); assert.equal(r.get().pool + r.get().buffer, 0n); }
  await assert.rejects(w.ex.quote({ owner: eve.publicKey, slug: 'ai', side: 'long', notional: GRAND }), refused(/outside CRAZE/));
  let lowest = 1; for (let s = 65.9; s > 60; s -= 0.1) { w.scores.degen = s; await w.settle(2); lowest = Math.min(lowest, await margin()); }
  assert.ok(lowest > 0.0245, `the margin fell to ${(lowest * 100).toFixed(2)}% before anyone stepped in`); w.conserved();
});
test('after a lone trader goes bankrupt, the market opens again by itself', async () => {
  const w = await world(), a = await w.trader(GRAND), b = await w.trader(2n * GRAND); await w.trade(a, 'degen', 'long', 15n * GRAND);
  const liquidateAll = w.ex.liquidateAll; w.ex.liquidateAll = async () => 0; w.scores.degen = 58; await w.settle(40); // the liquidator was away while the score fell
  w.ex.liquidateAll = liquidateAll; await w.settle(2);
  assert.ok((await w.ex.account(a.publicKey)).legs.every((l) => l.side === 'flat')); assert.equal(w.ex.state.get('degen').status, 'active');
  assert.ok(w.ex.state.get('degen').house.legs.every((l) => l.side === 'flat'), 'nothing is left behind'); await w.trade(b, 'degen', 'long', GRAND); await w.trade(b, 'degen', 'long', 0n, true); w.conserved();
});
test('prices that fall behind say so until they have caught up', async () => {
  const w = await world(); assert.equal(w.ex.behind, false); w.scores.ai = 63; await w.settle(); assert.equal(w.ex.behind, true);
  await w.settle(20); assert.equal(w.ex.behind, false); await w.ex.refresh(); assert.ok(Math.abs(Number(w.ex.state.get('ai').price) / 1e6 - 63) < 0.04);
});
test('limits: trade size, house exposure, quiet metas and missing scores', async () => {
  const w = await world(), a = await w.trader(20n * GRAND), q = (slug, notional, side = 'long') => w.ex.quote({ owner: a.publicKey, slug, side, notional });
  await assert.rejects(q('ai', 1n), refused(/smallest/)); await assert.rejects(q('ai', 50n * GRAND), refused(/largest/)); await assert.rejects(q('nope', GRAND), refused(/not on-chain/));
  await w.trade(a, 'ai', 'long', 19n * GRAND); await assert.rejects(q('ai', 10n * GRAND), refused(/full/)); await assert.rejects(q('ai', GRAND, 'short'), refused(/Close your long/));
  w.scores.degen = null; await assert.rejects(q('degen', GRAND), refused(/paused/)); w.scores.degen = 3; await assert.rejects(q('degen', GRAND), refused(/too quiet/));
});
test('the relay only passes on CRAZE transactions signed by their owner', async () => {
  const w = await world(), a = w.L.wallet(5n), { instructions: ixs, signers } = await c.depositUsdc(P, { dex: w.ex.dex, mint: w.L.mint, owner: a.publicKey, amount: GRAND, exists: false, rent: w.rent });
  ixs[0].programId = Keypair.generate().publicKey; await assert.rejects(w.ex.relay(w.sign(ixs, a, signers)), refused(/not a CRAZE/));
});
test('free dollars exist only where there is a bank, and only up to the limit', async () => {
  const w = await world(), a = w.L.wallet(5n), claim = async () => { const x = await w.ex.claim(a.publicKey), tx = Transaction.from(Buffer.from(x.tx, 'base64')); tx.partialSign(a); await w.ex.relay(tx.serialize()); };
  await claim(); assert.equal(w.L.token(c.tokenAccountOf(a.publicKey, w.L.mint)), CLAIM); await assert.rejects(claim, refused(/already have/));
  w.ex.bank = null; await assert.rejects(w.ex.claim(w.L.wallet(1n).publicKey), refused(/only for trying/));
});
test('the setup plan adds up', () => {
  const p = plan({ metas: [1, 2, 3], housePerMarket: 10n, bufferPerMarket: 2n, keeperStake: 5n, running: 1n, rent: { dex: 1n, market: 1n, portfolio: 1n, token: 1n } });
  assert.equal(p.rents, 11n); assert.equal(p.sol, 11n + 2n); assert.equal(p.usd, 36n + 5n);
});
