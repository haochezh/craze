/**
 * craze-sdk: trade CRAZE markets on Percolator, Anatoly Yakovenko's perpetuals engine for Solana.
 *
 * Byte layouts and account orders follow aeyakovenko/percolator-cli (Apache-2.0). See NOTICE.
 * Money is in lamports of wrapped SOL. Sizes ("qty") and prices have six decimals, so a score of 66.0 is 66_000_000
 * and notional (lamports) = qty * price / 1e6.
 */
import { PublicKey, SystemProgram, TransactionInstruction } from '@solana/web3.js';

/** Toly's immutable Percolator core on Solana mainnet (upgrade key burned 2026-12-16). */
export const PERCOLATOR_MAINNET = new PublicKey('Bh8chd8WmkQGomijCPxnya6zzdzSVQYDD2xpNnjpqu65');
export const PERCOLATOR_SHA256 = 'a79323f143268571169ff496118d9e8149e0eb942297a40779e5280d0d947e26';
export const WSOL = new PublicKey('So11111111111111111111111111111111111111112');
export const TOKEN_PROGRAM = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
export const SIZE = Object.freeze({ dex: 136, market: 464, portfolio: 976 });
export const ONE = 1_000_000n;
const VAULT_RENT = 2_039_280n;
const BPS = 10_000n;
const K_SCALE = 10_000n;
const U64 = (1n << 64n) - 1n;

const w = (pubkey, isSigner = false) => ({ pubkey, isSigner, isWritable: true });
const r = (pubkey, isSigner = false) => ({ pubkey, isSigner, isWritable: false });
function u64(name, v) {
  if (typeof v !== 'bigint' || v < 0n || v > U64) throw new RangeError(`${name} must be a whole number that fits in 64 bits`);
  return v;
}
function pack(op, ...parts) {
  const out = Buffer.concat([Buffer.from([op]), ...parts.map((p) => {
    if (typeof p === 'bigint') { const b = Buffer.alloc(8); b.writeBigUInt64LE(p); return b; }
    return Buffer.from(p);
  })]);
  return out;
}
const ix = (programId, keys, data) => new TransactionInstruction({ programId, keys, data });
const ceilDiv = (a, b) => (a + b - 1n) / b;

export const vaultOf = (program, dex) => PublicKey.findProgramAddressSync([Buffer.from('dvlt'), dex.toBuffer()], program);

// ------------------------------------------------------------------ setup
export function initDex(program, { dex, payer, mint = WSOL, decimals = 9 }) {
  const [vault, bump] = vaultOf(program, dex);
  return ix(program, [w(dex), w(payer, true), r(mint), w(vault), r(TOKEN_PROGRAM), r(SystemProgram.programId)],
    pack(0, [bump, decimals, 0], VAULT_RENT));
}

/**
 * Frozen for ever when the market is created. `maxStaleness` is how long prices may stop before anyone can start closing the
 * market for good. 9,000 slots is the most this program allows: about half an hour at the speed Solana ran in December 2026.
 */
export const MARKET_DEFAULTS = Object.freeze({
  imBps: 500n, mmBps: 250n, liqFeeBps: 40n, tradeFeeBps: 10n, maxMoveBps: 40n,
  maxOi: 1_000_000_000n, maxStaleness: 9_000n, minMm: 1_000_000n,
});
export function marketProblem(m) {
  if (m.initPrice <= 0n || m.initPrice > 1_000_000_000_000n) return 'starting price is out of range';
  if (!(m.mmBps > 0n && m.mmBps < m.imBps && m.imBps <= BPS)) return 'maintenance margin must be below initial margin';
  if (m.liqFeeBps > m.mmBps || m.maxMoveBps > 1500n) return 'liquidation fee or price step is too large';
  const k5 = 5n * m.maxMoveBps + ceilDiv(m.maxMoveBps * m.maxMoveBps * 12n, BPS);
  if (k5 + m.liqFeeBps + ceilDiv(m.liqFeeBps * k5, BPS) > m.mmBps) return 'price steps can outrun the maintenance margin';
  if (m.mmBps + m.maxMoveBps > m.imBps) return 'one price step can outrun the initial margin';
  if (m.tradeFeeBps > 1000n || m.maxOi <= 0n || m.maxOi > 10_000_000_000_000n) return 'fee or open interest cap is out of range';
  if (m.maxStaleness < 1n || m.maxStaleness > 9000n || m.minMm <= 0n) return 'staleness or minimum margin is out of range';
  return null;
}
export function createMarket(program, { dex, market, oracle, feeRecipient, insuranceAuth, bufferAuth, mint = WSOL, ...rest }) {
  const m = { ...MARKET_DEFAULTS, ...rest };
  const bad = marketProblem(m);
  if (bad) throw new RangeError(`createMarket: ${bad}`);
  const front = Buffer.alloc(2);
  return ix(program, [w(dex), w(market), r(mint), r(oracle)], pack(2,
    m.initPrice, m.imBps, m.mmBps, m.liqFeeBps, m.tradeFeeBps, m.maxMoveBps, m.maxOi, 0n, m.maxStaleness, m.minMm,
    feeRecipient.toBuffer(), 0n, front, insuranceAuth.toBuffer(), bufferAuth.toBuffer()));
}

// ------------------------------------------------------------------ prices
export const updateOracle = (program, { market, oracle, price }) =>
  ix(program, [w(market), r(oracle, true)], pack(4, u64('price', price), [0], 0n));

/** The furthest the engine lets the on-chain price move in one update. It is halved when updates land in back-to-back slots. */
export function stepToward(mark, target, maxMoveBps, slotsSince) {
  if (slotsSince < 1n) return mark;
  const cap = (mark * (slotsSince === 1n ? maxMoveBps / 2n : maxMoveBps)) / BPS;
  const d = target - mark;
  return mark + (d > cap ? cap : d < -cap ? -cap : d);
}

// ------------------------------------------------------------------ accounts and money
export const initPortfolio = (program, { dex, portfolio, owner }) => ix(program, [w(dex), w(portfolio), r(owner, true)], pack(5));
const cash = (op) => (program, { dex, account, authority, token, amount, mint = WSOL, legMarkets = [] }) => {
  if (u64('amount', amount) === 0n) throw new RangeError('amount must be more than zero');
  return ix(program, [w(dex), w(account), r(authority, true), w(token), r(mint), w(vaultOf(program, dex)[0]), r(TOKEN_PROGRAM), ...legMarkets.map((k) => r(k))], pack(op, amount));
};
export const deposit = cash(6);
/** Refresh every open position in the same transaction first, and pass those markets as `legMarkets`. */
export const withdraw = cash(7);
export const depositInsurance = cash(8);
export const withdrawInsurance = cash(9);
export const depositBuffer = cash(24);
export const withdrawBuffer = cash(25);
export const refreshLeg = (program, { dex, market, portfolio }) => ix(program, [w(dex), w(market), w(portfolio)], pack(10, [0]));
export function claimFees(program, { dex, market, recipient, token, amount = 0n, mint = WSOL }) {
  return ix(program, [w(dex), w(market), r(recipient, true), r(mint), w(vaultOf(program, dex)[0]), w(token), r(TOKEN_PROGRAM)], pack(21, amount));
}
export const closePortfolio = (program, { portfolio, owner }) => ix(program, [w(portfolio), r(owner, true), w(owner)], pack(19));

// ------------------------------------------------------------------ trading
/**
 * Both sides sign. Opening: `long` buys and `short` sells. Closing: `long` is whoever HOLDS the long now, `short` whoever
 * holds the short, and both shrink by `qty`.
 */
export const MODE = Object.freeze({ open: 0, close: 1, net: 4 });
export function trade(program, { dex, market, long, longOwner, short, shortOwner, mode, qty, price, legMarkets = [] }) {
  if (u64('qty', qty) === 0n) throw new RangeError('qty must be more than zero');
  return ix(program, [w(dex), w(market), w(long), r(longOwner, true), w(short), r(shortOwner, true), ...legMarkets.map((k) => r(k))],
    pack(11, [mode], qty, u64('price', price)));
}
/**
 * Anyone can send this; `token` receives the liquidation fee.
 * A position that is under maintenance margin but still solvent must be taken over: pass `taker` ({ portfolio, owner }),
 * whose own margin then carries it. A bankrupt position needs no taker. `qty` 0 means all of it.
 */
export function liquidate(program, { dex, market, portfolio, token, taker, qty = 0n, mint = WSOL, legMarkets = [] }) {
  const keys = [w(dex), w(market), w(portfolio), w(token), r(mint), w(vaultOf(program, dex)[0]), r(TOKEN_PROGRAM)];
  if (taker) keys.push(w(taker.portfolio), r(taker.owner, true));
  return ix(program, [...keys, ...legMarkets.map((k) => r(k))], pack(12, [taker ? 1 : 0], u64('qty', qty)));
}

// ------------------------------------------------------------------ the way out if prices ever stop
export const startWindDown = (program, { market }) => ix(program, [w(market)], pack(14));
export const closeAtFrozenPrice = (program, { dex, market, portfolio, legMarkets = [] }) =>
  ix(program, [w(dex), w(market), w(portfolio), ...legMarkets.map((k) => r(k))], pack(13));
export const resolveMarket = (program, { dex, market }) => ix(program, [w(dex), w(market)], pack(16));
export const claimResolved = (program, { dex, market, portfolio }) => ix(program, [w(dex), w(market), w(portfolio)], pack(17));

// ------------------------------------------------------------------ reading accounts
const at = (b) => { const v = Buffer.from(b); return { n: (o) => v.readBigUInt64LE(o), b: (o) => v[o], k: (o) => new PublicKey(v.subarray(o, o + 32)), magic: v.length >= 4 ? v.toString('latin1', 0, 4) : '', len: v.length }; };
function expect(d, magic, size) { if (d.magic !== magic || d.len !== size) throw new Error(`not a Percolator ${magic} account`); }
export function parseDex(data) {
  const d = at(data); expect(d, 'PDEX', SIZE.dex);
  return { decimals: d.b(6), mint: d.k(8), vault: d.k(40), nextMarketId: d.n(72), vaultBalance: d.n(88), capital: d.n(96), insurance: d.n(104), residual: d.n(112), rewards: d.n(120), buffer: d.n(128) };
}
export const STATUS = ['active', 'winding down', 'resolved', 'closed'];
export function parseMarket(data) {
  const d = at(data); expect(d, 'MKTP', SIZE.market);
  return { status: STATUS[d.b(4)], id: d.n(8), dex: d.k(16), oracle: d.k(48), price: d.n(80), lastUpdate: d.n(88), maxStaleness: d.n(112),
    imBps: d.n(128), mmBps: d.n(136), liqFeeBps: d.n(144), tradeFeeBps: d.n(152), maxMoveBps: d.n(160), maxOi: d.n(168),
    insurance: d.n(184), oiLong: d.n(208), oiShort: d.n(216), rawLong: d.n(224), rawShort: d.n(232), kLong: d.n(256), kShort: d.n(264),
    minMm: d.n(296), fees: d.n(304), buffer: d.n(400) };
}
export function parsePortfolio(data) {
  const d = at(data); expect(d, 'PFLO', SIZE.portfolio);
  const legs = [];
  for (let i = 0; i < 8; i++) {
    const o = 144 + i * 104;
    if (!d.b(o)) continue;
    legs.push({ side: ['flat', 'long', 'short'][d.b(o + 1)], marketId: d.n(o + 8), market: d.k(o + 16), qty: d.n(o + 48), entryK: d.n(o + 56), gain: d.n(o + 64), mm: d.n(o + 72), im: d.n(o + 80), lockedMm: d.n(o + 96) });
  }
  return { dex: d.k(24), owner: d.k(56), capital: d.n(88), lockedMm: d.n(16), mm: d.n(96), im: d.n(104), legs };
}
/** Profit or loss the engine has not yet settled into the portfolio, in lamports. */
export function unsettled(leg, market) {
  if (leg.side === 'flat') return 0n;
  const raw = leg.side === 'long' ? market.rawLong : market.rawShort, k = leg.side === 'long' ? market.kLong : market.kShort;
  if (raw === 0n) return 0n;
  const d = k - leg.entryK, den = ONE * K_SCALE;
  return d >= 0n ? (leg.qty * d) / den : -ceilDiv(leg.qty * -d, den);
}
/** What the account would be worth if every position closed at the current on-chain price, before the closing fee. */
export function equity(portfolio, marketsByKey) {
  return portfolio.legs.reduce((sum, l) => sum + l.gain + unsettled(l, marketsByKey[l.market.toBase58()]), portfolio.capital + portfolio.lockedMm);
}
export const notional = (qty, price) => ceilDiv(qty * price, ONE);
export const qtyFor = (lamports, price) => (lamports * ONE) / price;

export const ERRORS = Object.freeze({
  100: 'That account is not a Percolator account.', 101: 'This market is not open for trading.', 102: 'That key is not allowed to do this.', 103: 'The engine rejected those numbers.',
  104: 'The price moved too far in one step.', 105: 'Prices are still live, so the market cannot be wound down.', 106: 'Prices are out of date. Try again in a moment.',
  107: 'Not enough free SOL for that size.', 108: 'Not enough SOL in the account.', 109: 'The same account was used twice.', 111: 'That account belongs to another wallet.',
  116: 'That position is healthy, so it cannot be liquidated.', 118: 'There is still an open position.', 119: 'Empty the account before closing it.',
  121: 'That position is on the other side.', 122: 'A position was out of date. Try again.', 125: 'There is no position on that market.', 126: 'The price was already updated in this block. Try again.', 130: 'The price moved past your limit.',
});
/** Plain words for a failed transaction. */
export function explain(error) {
  const text = typeof error === 'string' ? error : `${error?.message ?? ''} ${JSON.stringify(error?.transactionError ?? error ?? '')} ${(error?.logs ?? []).join(' ')}`;
  const m = /custom program error: 0x([0-9a-f]+)/i.exec(text) ?? /"Custom":\s*(\d+)/.exec(text);
  const code = m ? parseInt(m[1], m[0].startsWith('"') ? 10 : 16) : null;
  return { code, message: ERRORS[code] ?? (code === null ? 'The transaction did not go through.' : `The engine refused the transaction (code ${code}).`) };
}

// ------------------------------------------------------------------ whole transactions
const SEED = 'craze', CASH = 'craze-cash';
/** Every wallet has one CRAZE account per exchange, at an address anyone can work out from the wallet alone. */
export const portfolioOf = (program, dex, owner) => PublicKey.createWithSeed(owner, SEED + dex.toBase58().slice(0, 16), program);
const cashOf = (dex, owner) => PublicKey.createWithSeed(owner, CASH + dex.toBase58().slice(0, 16), TOKEN_PROGRAM);
export const initToken = (account, owner, mint) => ix(TOKEN_PROGRAM, [w(account), r(mint)], pack(18, owner.toBuffer()));
export const closeToken = (account, owner) => ix(TOKEN_PROGRAM, [w(account), w(owner), r(owner, true)], pack(9));
const tempCash = async (dex, owner, rent, lamports) => {
  const account = await cashOf(dex, owner);
  return { account, open: [SystemProgram.createAccountWithSeed({ fromPubkey: owner, basePubkey: owner, seed: CASH + dex.toBase58().slice(0, 16), newAccountPubkey: account, space: 165, lamports: Number(rent + lamports), programId: TOKEN_PROGRAM }), initToken(account, owner, WSOL)], close: closeToken(account, owner) };
};
/** Moves plain SOL from a wallet into its CRAZE account, creating the account the first time. Rents come from the RPC. */
export async function depositSol(program, { dex, owner, lamports, exists, rent }) {
  const portfolio = await portfolioOf(program, dex, owner), cash = await tempCash(dex, owner, rent.token, u64('lamports', lamports));
  return [
    ...(exists ? [] : [SystemProgram.createAccountWithSeed({ fromPubkey: owner, basePubkey: owner, seed: SEED + dex.toBase58().slice(0, 16), newAccountPubkey: portfolio, space: SIZE.portfolio, lamports: Number(rent.portfolio), programId: program }), initPortfolio(program, { dex, portfolio, owner })]),
    ...cash.open, deposit(program, { dex, account: portfolio, authority: owner, token: cash.account, amount: lamports }), cash.close,
  ];
}
/** Only the wallet's own signature is needed: CRAZE cannot block it or do it for you. */
export async function withdrawSol(program, { dex, owner, lamports, legs = [], rent }) {
  const portfolio = await portfolioOf(program, dex, owner), cash = await tempCash(dex, owner, rent.token, 0n);
  const live = legs.map((l) => l.market);
  return [...cash.open, ...live.map((market) => refreshLeg(program, { dex, market, portfolio })),
    withdraw(program, { dex, account: portfolio, authority: owner, token: cash.account, amount: lamports, legMarkets: live }), cash.close];
}
/**
 * One trade between a trader and the house, in the engine's netting mode: the buyer is listed as `long`, and either side's
 * existing position is reduced first. That is what lets one house account face longs and shorts on the same market.
 */
export function tradeWithHouse(program, { dex, market, user, house, side, close = false, qty, price }) {
  const open = (p) => p.legs.filter((l) => l.side !== 'flat').map((l) => l.market), [buyer, seller] = (side === 'long') !== close ? [user, house] : [house, user];
  const refresh = [user, house].flatMap((p) => open(p).map((m) => refreshLeg(program, { dex, market: m, portfolio: p.key })));
  const extra = [...new Map([user, house].flatMap(open).filter((m) => !m.equals(market)).map((m) => [m.toBase58(), m])).values()];
  return [...refresh, trade(program, { dex, market, long: buyer.key, longOwner: buyer.owner, short: seller.key, shortOwner: seller.owner, mode: MODE.net, qty, price, legMarkets: extra })];
}
const BUDGET = 'ComputeBudget111111111111111111111111111111';
/**
 * Reads a transaction the server prepared, so a wallet or a guest key never signs something it did not ask for.
 * Returns { buys, qty, price, market } or throws. Opening a long and closing a short both buy.
 */
export function readTrade(program, instructions, { owner, portfolio }) {
  let found = null;
  for (const i of instructions) {
    const d = Buffer.from(i.data);
    if (i.programId.toBase58() === BUDGET) { if (d[0] === 3 && d.readBigUInt64LE(1) > 5_000_000n) throw new Error('This transaction pays an unusually high network fee.'); continue; }
    if (!i.programId.equals(program)) throw new Error('This transaction uses a program CRAZE does not need.');
    if (d[0] === 10 && d.length === 2 && d[1] === 0) continue;
    if (d[0] !== 11 || d.length !== 18 || d[1] !== MODE.net || found) throw new Error('This transaction does something other than one trade.');
    const long = i.keys[2].pubkey.equals(portfolio) && i.keys[3].pubkey.equals(owner), short = i.keys[4].pubkey.equals(portfolio) && i.keys[5].pubkey.equals(owner);
    if (long === short) throw new Error('This trade is not for your account.');
    found = { buys: long, qty: d.readBigUInt64LE(2), price: d.readBigUInt64LE(10), market: i.keys[1].pubkey };
  }
  if (!found) throw new Error('There is no trade in this transaction.');
  return found;
}
