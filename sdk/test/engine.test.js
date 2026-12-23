import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import * as c from '../src/index.js';
import { lab, P, SOL } from './lab.js';
const ELF = fileURLToPath(new URL('./fixtures/percolator.so', import.meta.url));
const START = 66_000_000n;

/** An exchange with one market, a 200 SOL house and one trader. */
function world({ user = 2n * SOL, params = {} } = {}) {
  const L = lab(ELF);
  L.svm.warpToSlot(1000n);
  const house = L.wallet(1000n), trader = L.wallet(50n), oracle = L.wallet(5n), stranger = L.wallet(5n);
  const [dexKey, dexIx] = L.make(house, c.SIZE.dex), [mktKey, mktIx] = L.make(house, c.SIZE.market);
  const dex = dexKey.publicKey, market = mktKey.publicKey;
  L.send([dexIx, c.initDex(P, { dex, payer: house.publicKey })], house, dexKey);
  L.send([mktIx, c.createMarket(P, { dex, market, oracle: oracle.publicKey, feeRecipient: house.publicKey, insuranceAuth: house.publicKey, bufferAuth: house.publicKey, initPrice: START, ...params })], house, mktKey);
  const open = (o, sol) => {
    const [p, i] = L.make(o, c.SIZE.portfolio), token = L.wrap(o, sol);
    L.send([i, c.initPortfolio(P, { dex, portfolio: p.publicKey, owner: o.publicKey }), c.deposit(P, { dex, account: p.publicKey, authority: o.publicKey, token, amount: sol })], o, p);
    return { key: o, portfolio: p.publicKey, token };
  };
  const spare = L.token(c.parseDex(L.read(dex)).vault); // rent the vault was created with and does not need
  const H = open(house, 200n * SOL), U = open(trader, user);
  const cushion = L.wrap(house, 10n * SOL);
  L.send([c.depositBuffer(P, { dex, account: market, authority: house.publicKey, token: cushion, amount: 5n * SOL }), c.depositInsurance(P, { dex, account: market, authority: house.publicKey, token: cushion, amount: 5n * SOL })], house);
  const mkt = () => c.parseMarket(L.read(market)), pf = (x) => c.parsePortfolio(L.read(x.portfolio)), worth = (x) => c.equity(pf(x), { [market.toBase58()]: mkt() });
  const push = (target) => { L.skip(3n); const m = mkt(); L.send([c.updateOracle(P, { market, oracle: oracle.publicKey, price: c.stepToward(m.price, target, m.maxMoveBps, L.svm.getClock().slot - m.lastUpdate) })], oracle); return mkt().price; };
  const move = (target) => { for (let i = 0; i < 200; i++) if (push(target) === target) return; throw new Error('price never arrived'); };
  const fill = (mode, side, qty, price = mkt().price) => { const [a, b] = side === 'long' ? [U, H] : [H, U]; return L.send([c.trade(P, { dex, market, long: a.portfolio, longOwner: a.key.publicKey, short: b.portfolio, shortOwner: b.key.publicKey, mode, qty, price })], U.key, H.key); };
  const conserved = () => { const d = c.parseDex(L.read(dex)); assert.equal(d.capital + d.insurance + d.residual + d.rewards + d.buffer, d.vaultBalance); assert.equal(L.token(d.vault), d.vaultBalance + spare); };
  push(START);
  return { L, open, dex, market, H, U, oracle, stranger, mkt, pf, worth, push, move, fill, conserved };
}
const code = (n) => (e) => c.explain(e).code === n;
const near = (a, b, tol = 10n) => assert.ok(a - b <= tol && b - a <= tol, `${a} is not close to ${b}`);

test('a winning long is paid in SOL and can be withdrawn', () => {
  const w = world(), qty = c.qtyFor(5n * SOL, START);
  w.fill(c.MODE.open, 'long', qty);
  near(w.worth(w.U), 1_995_000_000n);
  w.move(69_300_000n);
  near(w.worth(w.U), 2_245_000_000n);
  w.fill(c.MODE.close, 'long', qty);
  w.conserved();
  if (w.pf(w.U).legs.length) w.L.send([c.refreshLeg(P, { dex: w.dex, market: w.market, portfolio: w.U.portfolio })], w.stranger);
  const all = w.pf(w.U).capital;
  near(all, 2_245_000_000n); // the fee is charged on opening only
  w.L.send([c.withdraw(P, { dex: w.dex, account: w.U.portfolio, authority: w.U.key.publicKey, token: w.U.token, amount: all })], w.U.key);
  assert.equal(w.L.token(w.U.token), all);
  w.conserved();
});
test('a short earns when the score falls', () => {
  const w = world(), qty = c.qtyFor(5n * SOL, START);
  w.fill(c.MODE.open, 'short', qty); w.move(62_700_000n); w.fill(c.MODE.close, 'short', qty);
  near(w.worth(w.U), 2_000_000_000n + 250_000_000n - 5_000_000n); w.conserved();
});
test('20x is allowed and more is refused', () => {
  const w = world({ user: SOL });
  assert.throws(() => w.fill(c.MODE.open, 'long', c.qtyFor(21n * SOL, START)), code(107));
  w.fill(c.MODE.open, 'long', c.qtyFor(19n * SOL, START)); w.conserved();
});
test('a solvent losing position is taken over by a liquidator, a healthy one is left alone', () => {
  const w = world({ user: SOL }), a = { dex: w.dex, market: w.market };
  w.fill(c.MODE.open, 'long', c.qtyFor(15n * SOL, START));
  const K = w.open(w.L.wallet(20n), 5n * SOL), token = w.L.wrap(K.key, 0n), taker = { portfolio: K.portfolio, owner: K.key.publicKey };
  const hit = () => w.L.send([c.liquidate(P, { ...a, portfolio: w.U.portfolio, token, taker })], K.key);
  assert.throws(hit, code(116));
  w.move(63_100_000n); hit();
  assert.ok(w.L.token(token) > 0n, 'the liquidator is paid'); assert.ok(w.pf(w.U).legs.every((l) => l.side === 'flat')); assert.ok(w.pf(w.U).capital > 0n, 'the trader keeps what is left');
  const leg = w.pf(K).legs[0]; assert.equal(leg.side, 'long');
  w.L.send([c.trade(P, { ...a, long: K.portfolio, longOwner: K.key.publicKey, short: w.H.portfolio, shortOwner: w.H.key.publicKey, mode: c.MODE.close, qty: leg.qty, price: w.mkt().price })], K.key, w.H.key);
  assert.ok(w.pf(K).legs.every((l) => l.side === 'flat')); w.conserved();
});
test('a bankrupt position can be cleared by anyone, and nobody else pays for it', () => {
  const w = world({ user: SOL }); w.fill(c.MODE.open, 'long', c.qtyFor(15n * SOL, START));
  w.move(60_000_000n);
  const other = w.L.wrap(w.stranger, 0n), before = w.mkt().buffer;
  w.L.send([c.liquidate(P, { dex: w.dex, market: w.market, portfolio: w.U.portfolio, token: other })], w.stranger);
  assert.ok(w.pf(w.U).legs.every((l) => l.side === 'flat')); assert.ok(w.mkt().buffer < before, 'the safety buffer covers the shortfall'); w.conserved();
});
test('nobody can trade, withdraw or set prices for someone else', () => {
  const w = world(), s = w.stranger.publicKey;
  assert.throws(() => w.L.send([c.withdraw(P, { dex: w.dex, account: w.U.portfolio, authority: s, token: w.L.wrap(w.stranger, 0n), amount: 1n })], w.stranger));
  assert.throws(() => w.L.send([c.updateOracle(P, { market: w.market, oracle: s, price: START })], w.stranger));
  assert.throws(() => w.L.send([c.claimFees(P, { dex: w.dex, market: w.market, recipient: s, token: w.L.wrap(w.stranger, 0n) })], w.stranger));
  w.conserved();
});
test('the price cannot jump further than one step', () => {
  const w = world(); w.fill(c.MODE.open, 'long', c.qtyFor(SOL, START)); w.L.skip(3n);
  assert.throws(() => w.L.send([c.updateOracle(P, { market: w.market, oracle: w.oracle.publicKey, price: 67_000_000n })], w.oracle), code(104));
});
test('if our server disappears, a trader still gets out with no help from us', () => {
  const w = world(), a = { dex: w.dex, market: w.market };
  w.fill(c.MODE.open, 'long', c.qtyFor(5n * SOL, START)); w.move(67_000_000n);
  assert.throws(() => w.L.send([c.startWindDown(P, a)], w.stranger), code(105));
  w.L.skip(w.mkt().maxStaleness + 1n);
  const before = w.worth(w.U);
  w.L.send([c.startWindDown(P, a)], w.stranger);
  for (const x of [w.H, w.U]) w.L.send([c.closeAtFrozenPrice(P, { ...a, portfolio: x.portfolio })], w.stranger);
  w.L.send([c.resolveMarket(P, a)], w.stranger);
  if (w.pf(w.U).legs.length) w.L.send([c.claimResolved(P, { ...a, portfolio: w.U.portfolio })], w.stranger);
  near(w.pf(w.U).capital, before);
  w.L.send([c.withdraw(P, { dex: w.dex, account: w.U.portfolio, authority: w.U.key.publicKey, token: w.U.token, amount: w.pf(w.U).capital })], w.U.key);
  near(w.L.token(w.U.token), before); w.conserved();
});
test('trading fees can be collected by the fee wallet', () => {
  const w = world(); w.fill(c.MODE.open, 'long', c.qtyFor(5n * SOL, START));
  assert.equal(w.mkt().fees, 10_000_000n);
  const token = w.L.wrap(w.H.key, 0n);
  w.L.send([c.claimFees(P, { dex: w.dex, market: w.market, recipient: w.H.key.publicKey, token })], w.H.key);
  assert.equal(w.L.token(token), 10_000_000n); w.conserved();
});
