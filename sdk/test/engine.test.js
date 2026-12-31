import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { PublicKey } from '@solana/web3.js';
import * as c from '../src/index.js';
import { lab, P, GRAND } from './lab.js';
const ELF = fileURLToPath(new URL('./fixtures/percolator.so', import.meta.url));
const START = 66_000_000n, WRAPPED = new PublicKey('So11111111111111111111111111111111111111112');

/** An exchange with one market, a $200,000 house and one trader. */
function world({ user = 2n * GRAND, houseSol = 200n * GRAND, buffer = 5n * GRAND, params = {} } = {}) {
  const L = lab(ELF);
  L.svm.warpToSlot(1000n);
  const house = L.wallet(1000n), trader = L.wallet(50n), oracle = L.wallet(5n), stranger = L.wallet(5n);
  const [dexKey, dexIx] = L.make(house, c.SIZE.dex), [mktKey, mktIx] = L.make(house, c.SIZE.market);
  const mint = L.mint, dex = dexKey.publicKey, market = mktKey.publicKey, h = house.publicKey;
  L.send([dexIx, c.initDex(P, { dex, payer: h, mint })], house, dexKey);
  L.send([mktIx, c.createMarket(P, { dex, mint, market, oracle: oracle.publicKey, feeRecipient: h, insuranceAuth: h, bufferAuth: h, rentTo: h, ...params })], house, mktKey);
  const all = [], open = (o, sol) => {
    const [p, i] = L.make(o, c.SIZE.portfolio), token = L.cash(o, sol);
    L.send([i, c.initPortfolio(P, { dex, portfolio: p.publicKey, owner: o.publicKey }), c.deposit(P, { dex, mint, account: p.publicKey, authority: o.publicKey, token, amount: sol })], o, p);
    const x = { key: o, portfolio: p.publicKey, token }; all.push(x); return x;
  };
  const vault = c.parseDex(L.read(dex)).vault, spare = L.token(vault); // rent the vault was created with and does not need
  const H = open(house, houseSol), U = open(trader, user), cushion = L.cash(house, 10n * GRAND);
  L.send([c.depositBuffer(P, { dex, mint, account: market, authority: h, token: cushion, amount: buffer }), c.depositInsurance(P, { dex, mint, account: market, authority: h, token: cushion, amount: 5n * GRAND })], house);
  const mkt = () => c.parseMarket(L.read(market)), pf = (x) => c.parsePortfolio(L.read(x.portfolio)), worth = (x) => c.equity(pf(x), { [market.toBase58()]: mkt() });
  const push = (target) => { L.skip(3n); const m = mkt(); L.send([c.updateOracle(P, { market, oracle: oracle.publicKey, price: c.stepToward(m.price, target, m.maxMoveBps, L.svm.getClock().slot - m.lastUpdate) })], oracle); return mkt().price; };
  const move = (target) => { for (let i = 0; i < 400; i++) if (push(target) === target) return; throw new Error('price never arrived'); };
  const side = (x) => ({ key: x.portfolio, owner: x.key.publicKey, legs: pf(x).legs }), held = (x) => { const l = pf(x).legs.find((y) => y.side !== 'flat'); return l ? c.contracts(l, mkt()) : 0n; };
  const fresh = (x) => (pf(x).legs.length ? [c.refresh(P, { dex, portfolio: x.portfolio, legs: pf(x).legs })] : []);
  const swap = (buyer, seller, qty, price = 0n) => L.send([...fresh(buyer), ...fresh(seller), c.trade(P, { dex, market, marketId: mkt().id, buyer: side(buyer), seller: side(seller), qty, price })], buyer.key, seller.key);
  const long = (x, qty) => swap(x, H, qty), short = (x, qty) => swap(H, x, qty), exit = (x) => (pf(x).legs.find((l) => l.side !== 'flat').side === 'long' ? short : long)(x, held(x));
  const clear = (x) => L.send([...fresh(x), c.clearPosition(P, { market, portfolio: x.portfolio })], stranger), bankrupt = (x) => L.send([c.closeBankrupt(P, { dex, portfolio: x.portfolio, legs: pf(x).legs })], stranger);
  const conserved = () => { const books = c.onTheBooks(all.map(pf), [mkt()]); assert.equal(L.token(vault), books + spare); };
  push(START);
  return { L, open, dex, market, H, U, oracle, stranger, mkt, pf, worth, push, move, side, held, fresh, swap, long, short, exit, clear, bankrupt, conserved };
}
const code = (n) => (e) => c.explain(e).code === n;
const near = (a, b, tol = 10n) => assert.ok(a - b <= tol && b - a <= tol, `${a} is not close to ${b}`);

const flat = (p) => p.legs.every((l) => l.side === 'flat');

test('money like USDC has to be allowed by name, and wrapped SOL is refused', () => {
  const L = lab(ELF), h = L.wallet(), start = (mint, allowFreeze) => { const [k, i] = L.make(h, c.SIZE.dex); L.send([i, c.initDex(P, { dex: k.publicKey, payer: h.publicKey, mint, allowFreeze })], h, k); return c.parseDex(L.read(k)); };
  assert.throws(() => start(WRAPPED), /InvalidArgument/); assert.throws(() => start(L.mint, false), /InvalidAccountData/);
  const d = start(L.mint); assert.ok(d.allowFreeze); assert.equal(d.decimals, 6);
});
test('a new market cannot be traded before its first price', () => {
  const w = world(), h = w.H.key, [k, i] = w.L.make(h, c.SIZE.market), market = k.publicKey, keys = { oracle: w.oracle.publicKey, feeRecipient: h.publicKey, insuranceAuth: h.publicKey, bufferAuth: h.publicKey, rentTo: h.publicKey };
  w.L.send([i, c.createMarket(P, { dex: w.dex, mint: w.L.mint, market, ...keys })], h, k); const m = c.parseMarket(w.L.read(market)); assert.equal(m.price, 0n); assert.equal(m.id, 2n);
  assert.throws(() => w.L.send([c.trade(P, { dex: w.dex, market, marketId: m.id, buyer: w.side(w.U), seller: w.side(w.H), qty: 1_000_000n, price: START })], w.U.key, h));
});
test('a winning long is paid in USDC and can be withdrawn', () => {
  const w = world(), qty = c.qtyFor(5n * GRAND, START);
  w.long(w.U, qty); near(w.worth(w.U), 1_995_000_000n);
  w.move(69_300_000n); near(w.worth(w.U), 2_245_000_000n);
  w.exit(w.U); w.conserved();
  if (w.pf(w.U).legs.length) w.L.send(w.fresh(w.U), w.stranger);
  const all = w.pf(w.U).capital; near(all, 2_245_000_000n); // the fee is charged on opening only
  w.L.send([c.withdraw(P, { dex: w.dex, mint: w.L.mint, account: w.U.portfolio, authority: w.U.key.publicKey, token: w.U.token, amount: all })], w.U.key);
  assert.equal(w.L.token(w.U.token), all); w.conserved();
});
test('a short earns when the score falls', () => {
  const w = world(); w.short(w.U, c.qtyFor(5n * GRAND, START)); w.move(62_700_000n); w.exit(w.U);
  near(w.worth(w.U), 2_000_000_000n + 250_000_000n - 5_000_000n); w.conserved();
});
test('20x is allowed and more is refused', () => {
  const w = world({ user: GRAND }); assert.throws(() => w.long(w.U, c.qtyFor(21n * GRAND, START)), code(107));
  w.long(w.U, c.qtyFor(19n * GRAND, START)); w.conserved();
});
test('a solvent losing position is taken over only as far as needed, a healthy one is left alone', () => {
  const w = world({ user: GRAND }), size = c.qtyFor(15n * GRAND, START); w.long(w.U, size);
  const K = w.open(w.L.wallet(20n), 5n * GRAND), hit = () => w.L.send([...w.fresh(w.U), ...w.fresh(K), c.takeOver(P, { dex: w.dex, market: w.market, loser: w.side(w.U), taker: w.side(K) })], K.key);
  assert.throws(hit, code(116));
  w.move(63_100_000n); hit();
  const left = w.held(w.U), took = w.held(K); assert.equal(left + took, size); assert.ok(took > 0n && w.pf(w.U).legs[0].lockedMm === w.pf(w.U).legs[0].mm, 'what is left is safe again');
  assert.ok(w.worth(K) > 5n * GRAND, 'the liquidator is paid'); assert.throws(hit, code(116));
  w.swap(w.H, K, took); assert.ok(flat(w.pf(K))); w.conserved();
});
test('a bankrupt position can be cleared by anyone, and nobody else pays for it', () => {
  const w = world({ user: GRAND }); w.long(w.U, c.qtyFor(15n * GRAND, START)); assert.throws(() => w.bankrupt(w.U), code(116));
  w.move(60_000_000n); const before = w.mkt().buffer; assert.throws(() => w.L.send(w.fresh(w.U), w.stranger), code(107));
  w.bankrupt(w.U); assert.ok(flat(w.pf(w.U))); assert.ok(w.mkt().buffer < before, 'the safety buffer covers the shortfall'); w.conserved();
});
test('nobody can trade, withdraw or set prices for someone else', () => {
  const w = world(), s = w.stranger.publicKey, a = { dex: w.dex, mint: w.L.mint, authority: s, token: w.L.cash(w.stranger, 0n) };
  assert.throws(() => w.L.send([c.withdraw(P, { ...a, account: w.U.portfolio, amount: 1n })], w.stranger));
  assert.throws(() => w.L.send([c.updateOracle(P, { market: w.market, oracle: s, price: START })], w.stranger));
  assert.throws(() => w.L.send([c.claimFees(P, { ...a, account: w.market, amount: 0n })], w.stranger));
  w.conserved();
});
test('the price cannot jump further than one step', () => {
  const w = world(); w.long(w.U, c.qtyFor(GRAND, START)); w.L.skip(3n);
  assert.throws(() => w.L.send([c.updateOracle(P, { market: w.market, oracle: w.oracle.publicKey, price: 67_000_000n })], w.oracle), code(104));
});
test('if our server disappears, a trader still gets out with no help from us', () => {
  const w = world(), a = { market: w.market }; w.long(w.U, c.qtyFor(5n * GRAND, START)); w.move(67_000_000n);
  assert.throws(() => w.L.send([c.startWindDown(P, a)], w.stranger), code(105));
  w.L.skip(w.mkt().maxStaleness + 1n);
  const before = w.worth(w.U);
  w.L.send([c.startWindDown(P, a)], w.stranger); for (const x of [w.H, w.U]) w.clear(x);
  w.L.send([c.resolveMarket(P, a)], w.stranger);
  for (const l of w.pf(w.U).legs) w.L.send([c.claimResolved(P, { ...a, portfolio: w.U.portfolio, place: l.place })], w.stranger);
  near(w.pf(w.U).capital, before);
  w.L.send([c.withdraw(P, { dex: w.dex, mint: w.L.mint, account: w.U.portfolio, authority: w.U.key.publicKey, token: w.U.token, amount: w.pf(w.U).capital })], w.U.key);
  near(w.L.token(w.U.token), before); w.conserved();
});
test('trading fees can be collected by the fee wallet', () => {
  const w = world(); w.long(w.U, c.qtyFor(5n * GRAND, START)); assert.equal(w.mkt().fees, 10_000_000n);
  const token = w.L.cash(w.H.key, 0n); w.L.send([c.claimFees(P, { dex: w.dex, mint: w.L.mint, account: w.market, authority: w.H.key.publicKey, token, amount: 0n })], w.H.key);
  assert.equal(w.L.token(token), 10_000_000n); w.conserved();
});

// Problems other people reported at github.com/aeyakovenko/percolator-lean/issues, tried on CRAZE's own settings.
test('#387: an hour without our server does not let a stranger close the market', () => {
  const w = world(); w.long(w.U, c.qtyFor(GRAND, START)); w.L.skip(16_700n);
  assert.throws(() => w.L.send([c.startWindDown(P, { market: w.market })], w.stranger), code(105));
  w.push(START); w.exit(w.U); assert.equal(w.mkt().status, 'active'); w.conserved();
});
test('a lone trader going bankrupt blocks the market only until the leftover is cleared', () => {
  const w = world({ user: GRAND }); w.long(w.U, c.qtyFor(15n * GRAND, START)); w.move(60_000_000n); w.bankrupt(w.U);
  assert.equal(w.mkt().status, 'active'); const V = w.open(w.L.wallet(20n), 5n * GRAND), qty = c.qtyFor(GRAND, w.mkt().price);
  assert.equal(w.held(w.H), 0n); assert.throws(() => w.long(V, qty)); w.clear(w.H); w.long(V, qty); w.exit(V); w.conserved();
});
test('#481: a big bankrupt long beside a tiny one still closes the market for good, so liquidations must come first', () => {
  const run = (tiny) => { const w = world({ user: GRAND }), T = w.open(w.L.wallet(20n), 2n * GRAND); w.long(w.U, c.qtyFor(15n * GRAND, START)); w.long(T, tiny); w.move(60_000_000n); w.bankrupt(w.U); w.conserved(); return w.mkt().status; };
  assert.equal(run(c.qtyFor(GRAND / 100n, START)), 'winding down'); assert.equal(run(c.qtyFor(GRAND, START)), 'active');
});
