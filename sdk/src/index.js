/**
 * craze-sdk: trade CRAZE markets on Percolator, Anatoly Yakovenko's perpetuals engine for Solana.
 *
 * Byte layouts and account orders follow aeyakovenko/percolator-lean and percolator-cli (Apache-2.0). See NOTICE.
 * Money is in USDC's smallest unit, so 1_000_000 is one dollar. Sizes ("qty") and prices have six decimals too: a score
 * of 66.0 is 66_000_000, and notional = qty * price / 1e6.
 */
import { Keypair, PublicKey, SystemProgram, TransactionInstruction } from '@solana/web3.js';

/** Toly's Percolator core on Solana mainnet, "Round 17" (live since 2026-12-25, nobody can change it). */
export const PERCOLATOR_MAINNET = new PublicKey('5wKJyhyfQg7gWXkk6s8pMCCLBAFwzXJgsDNozaDDsGcp');
export const PERCOLATOR_SHA256 = '02ac408ab31285572d2da7a64c628ac7b5432a99470f1c15376c1e3853fc26bf';
/** Length of the program in bytes. */
export const PERCOLATOR_BYTES = 265_912;
/** Circle's USDC on Solana mainnet. This engine refuses wrapped SOL as an exchange's money (percolator-lean#409). */
export const USDC = new PublicKey('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
export const TOKEN_PROGRAM = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
export const ATA_PROGRAM = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
export const SIZE = Object.freeze({ dex: 80, market: 456, portfolio: 904 });
export const ONE = 1_000_000n;
const HEADER = 136, LEG = 96, MAX_LEGS = 8;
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
/** The engine wants the markets of every position, each once, oldest market first. Takes lists of legs or of { market, marketId }. */
export function inOrder(...lists) {
  const all = [...new Map(lists.flat().map((l) => [l.market.toBase58(), { market: l.market, marketId: l.marketId }])).values()];
  if (all.some((m) => typeof m.marketId !== 'bigint')) throw new TypeError('every market needs its marketId');
  return all.sort((a, b) => (a.marketId < b.marketId ? -1 : a.marketId > b.marketId ? 1 : 0));
}

// ------------------------------------------------------------------ setup
/**
 * `dex` signs too: it is a new account. `allowFreeze` accepts money whose issuer can freeze accounts. USDC is like that, so
 * it needs it, and it means Circle could freeze the vault. Without it the engine takes only money that nobody can freeze.
 */
export const initDex = (program, { dex, payer, mint = USDC, allowFreeze = true }) =>
  ix(program, [w(dex, true), w(payer, true), r(mint), w(vaultOf(program, dex)[0]), r(TOKEN_PROGRAM), r(SystemProgram.programId)], pack(0, [allowFreeze ? 1 : 0]));

/**
 * Frozen for ever when the market is created. `maxStaleness` is how long prices may stop before anyone can start closing
 * the market for good: 100,000 slots is about six hours at the speed Solana ran in December 2026.
 */
export const MARKET_DEFAULTS = Object.freeze({
  imBps: 500n, mmBps: 250n, liqFeeBps: 40n, tradeFeeBps: 10n, maxMoveBps: 40n,
  maxOi: 1_000_000_000n, maxStaleness: 100_000n, minMm: 100_000n,
});
const up = (x) => ceilDiv(x, BPS);
export function marketProblem(m) {
  if (!(m.mmBps > 0n && m.mmBps < m.imBps && m.imBps <= BPS)) return 'maintenance margin must be below initial margin';
  if (m.liqFeeBps > m.mmBps || m.maxMoveBps < 1n || m.maxMoveBps > 1500n) return 'liquidation fee or price step is out of range';
  const five = 5n * m.maxMoveBps + up(12n * m.maxMoveBps * m.maxMoveBps);
  if (five + m.liqFeeBps + up(m.liqFeeBps * five) > m.mmBps) return 'price steps can outrun the maintenance margin';
  if (m.mmBps + m.maxMoveBps > m.imBps) return 'one price step can outrun the initial margin';
  if (m.tradeFeeBps > 1000n || m.maxOi <= 0n || m.maxOi > 10_000_000_000_000n) return 'fee or open interest cap is out of range';
  if (m.maxStaleness < 1n || m.maxStaleness > 1_512_000n || m.minMm <= 0n) return 'staleness or minimum margin is out of range';
  return null;
}
/** `market` signs: it is a new account. It has no price, and cannot be traded, until the first `updateOracle` in a later block. */
export function createMarket(program, { dex, market, oracle, feeRecipient, insuranceAuth, bufferAuth, rentTo, mint = USDC, ...rest }) {
  const m = { ...MARKET_DEFAULTS, ...rest };
  const bad = marketProblem(m);
  if (bad) throw new RangeError(`createMarket: ${bad}`);
  // no funding, and no insurance lent out
  return ix(program, [w(dex), w(market, true), r(mint), r(oracle)], pack(2,
    m.imBps, m.mmBps, m.liqFeeBps, m.tradeFeeBps, m.maxMoveBps, m.maxOi, m.maxStaleness, m.minMm, 0n, 0n,
    feeRecipient.toBuffer(), insuranceAuth.toBuffer(), bufferAuth.toBuffer(), rentTo.toBuffer()));
}

// ------------------------------------------------------------------ prices
export const updateOracle = (program, { market, oracle, price }) =>
  ix(program, [w(market), r(oracle, true)], pack(4, u64('price', price)));

/** The furthest the engine lets the on-chain price move in one update. It is halved when updates land in back-to-back slots. */
export function stepToward(mark, target, maxMoveBps, slotsSince) {
  if (slotsSince < 1n) return mark;
  if (mark === 0n) return target; // a new market takes any first price
  const cap = (mark * (slotsSince === 1n ? maxMoveBps / 2n : maxMoveBps)) / BPS;
  const d = target - mark;
  return mark + (d > cap ? cap : d < -cap ? -cap : d);
}

// ------------------------------------------------------------------ accounts and money
/** `portfolio` signs: it is a new account. */
export const initPortfolio = (program, { dex, portfolio, owner }) => ix(program, [r(dex), w(portfolio, true), r(owner, true)], pack(5));
const cash = (op, zeroIsAll = false) => (program, { dex, account, authority, token, amount, mint = USDC, legs = [] }) => {
  if (u64('amount', amount) === 0n && !zeroIsAll) throw new RangeError('amount must be more than zero');
  return ix(program, [r(dex), w(account), r(authority, true), w(token), r(mint), w(vaultOf(program, dex)[0]), r(TOKEN_PROGRAM), ...inOrder(legs).map((m) => r(m.market))], pack(op, amount));
};
export const deposit = cash(6);
/** Refresh the portfolio in the same transaction first, and pass all its legs. */
export const withdraw = cash(7);
export const depositInsurance = cash(8);
export const withdrawInsurance = cash(9);
export const depositBuffer = cash(24);
export const withdrawBuffer = cash(25);
/** `account` is the market and `authority` whoever its fees belong to. Amount 0 takes everything. */
export const claimFees = cash(21, true);
const whole = (op) => (program, { dex, portfolio, legs }) => ix(program, [r(dex), w(portfolio), ...inOrder(legs).map((m) => w(m.market))], pack(op));
/** Brings a whole portfolio up to date. Anyone can send it. The engine refuses it if a position is bankrupt: then use `closeBankrupt`. */
export const refresh = whole(10);
/** Closes every position its owner can no longer pay for. Anyone can send it, and it is refused if there is none. */
export const closeBankrupt = whole(12);
export const closePortfolio = (program, { portfolio, owner }) => ix(program, [w(portfolio), w(owner, true)], pack(19));

// ------------------------------------------------------------------ trading
/**
 * One trade in one market; both owners sign. Each side's opposite position shrinks first, and what is left opens a new one.
 * `buyer` and `seller` are { key, owner, legs, onlyReduces }. The markets of all their positions are passed along, so
 * refresh both portfolios in the same transaction first. Price 0 means the on-chain price.
 */
export function trade(program, { dex, market, marketId, buyer, seller, qty, price }) {
  if (u64('qty', qty) === 0n) throw new RangeError('qty must be more than zero');
  const all = inOrder([{ market, marketId }], buyer.legs, seller.legs), none = [[0, 0], 0n, 0n];
  return ix(program, [r(dex), w(buyer.key), w(seller.key), r(buyer.owner, true), r(seller.owner, true), ...all.map((m) => w(m.market))],
    pack(11, ...all.flatMap((m) => (m.market.equals(market) ? [[buyer.onlyReduces ? 1 : 0, seller.onlyReduces ? 1 : 0], qty, u64('price', price)] : none))));
}
/**
 * Takes over a position that is short of margin, at the on-chain price, and earns the liquidation fee. The engine hands over
 * only as much as the account needs to be safe again, however large `qty` is. Refresh both portfolios in the same transaction first.
 * `loser` and `taker` are { key, legs } and { key, owner, legs }.
 */
export function takeOver(program, { dex, market, loser, taker, qty = U64 }) {
  const all = inOrder(loser.legs, taker.legs);
  if (!all.some((m) => m.market.equals(market))) throw new RangeError('there is no position on that market');
  return ix(program, [r(dex), w(loser.key), w(taker.key), r(taker.owner, true), ...all.map((m) => w(m.market))],
    pack(15, ...all.map((m) => (m.market.equals(market) ? u64('qty', qty) : 0n))));
}
/**
 * Closes one position without a counterparty: any position once the market is winding down, or one whose contracts were
 * all closed from under it. Anyone can send it; refresh the portfolio first.
 */
export const clearPosition = (program, { market, portfolio }) => ix(program, [w(market), w(portfolio)], pack(13));

// ------------------------------------------------------------------ the way out if prices ever stop
export const startWindDown = (program, { market }) => ix(program, [w(market)], pack(14));
export const resolveMarket = (program, { market }) => ix(program, [w(market)], pack(16));
/** `place` is the position's place in the portfolio, as `parsePortfolio` gives it. */
export const claimResolved = (program, { market, portfolio, place }) => ix(program, [w(market), w(portfolio)], pack(17, [place]));

// ------------------------------------------------------------------ reading accounts
const at = (b) => { const v = Buffer.from(b); return { n: (o) => v.readBigUInt64LE(o), b: (o) => v[o], k: (o) => new PublicKey(v.subarray(o, o + 32)), magic: v.length >= 4 ? v.toString('latin1', 0, 4) : '', len: v.length }; };
function expect(d, magic, size) { if (d.magic !== magic || d.len !== size) throw new Error(`not a Percolator ${magic} account`); }
export function parseDex(data) {
  const d = at(data); expect(d, 'PDEX', SIZE.dex);
  return { decimals: d.b(5), allowFreeze: d.b(6) === 1, mint: d.k(8), vault: d.k(40), nextMarketId: d.n(72) };
}
export const STATUS = ['active', 'winding down', 'resolved', 'closed'];
export function parseMarket(data) {
  const d = at(data); expect(d, 'MKTP', SIZE.market);
  return { status: STATUS[d.b(4)], id: d.n(8), dex: d.k(16), oracle: d.k(48), feeRecipient: d.k(80), insuranceAuth: d.k(112), bufferAuth: d.k(144), rentTo: d.k(176),
    imBps: d.n(208), mmBps: d.n(216), liqFeeBps: d.n(224), tradeFeeBps: d.n(232), maxMoveBps: d.n(240), maxOi: d.n(248), minMm: d.n(256), maxStaleness: d.n(264),
    price: d.n(280), lastUpdate: d.n(288), kLong: d.n(304), kShort: d.n(312), oiLong: d.n(320), oiShort: d.n(328), rawLong: d.n(336), rawShort: d.n(344),
    legs: d.n(352), pool: d.n(360), insurance: d.n(368), owed: d.n(376), buffer: d.n(392), fees: d.n(400) };
}
/** `legs` has every place in use. A leg that is `flat` holds only a gain that has not been paid out yet. */
export function parsePortfolio(data) {
  const d = at(data); expect(d, 'PFLO', SIZE.portfolio);
  const legs = [];
  for (let place = 0; place < MAX_LEGS; place++) {
    const o = HEADER + place * LEG;
    if (!d.b(o)) continue;
    legs.push({ place, side: ['flat', 'long', 'short'][d.b(o + 1)], marketId: d.n(o + 8), market: d.k(o + 16), qty: d.n(o + 48), entryK: d.n(o + 56), gain: d.n(o + 64), mm: d.n(o + 72), im: d.n(o + 80), lockedMm: d.n(o + 88) });
  }
  return { dex: d.k(8), owner: d.k(40), capital: d.n(104), lockedMm: d.n(112), mm: d.n(120), im: d.n(128), legs };
}
/** How many contracts a leg stands for. Fewer than its `qty` only after a bankruptcy on the other side cut this one. */
export function contracts(leg, market) {
  if (leg.side === 'flat') return 0n;
  const [all, units] = leg.side === 'long' ? [market.oiLong, market.rawLong] : [market.oiShort, market.rawShort];
  return units <= all ? leg.qty : (leg.qty * all) / units;
}
/** Profit or loss the engine has not yet settled into the portfolio. */
export function unsettled(leg, market) {
  if (leg.side === 'flat') return 0n;
  const d = (leg.side === 'long' ? market.kLong : market.kShort) - leg.entryK, den = ONE * K_SCALE;
  return d >= 0n ? (leg.qty * d) / den : -ceilDiv(leg.qty * -d, den);
}
/** What the account would be worth if every position closed at the current on-chain price. */
export function equity(portfolio, marketsByKey) {
  return portfolio.legs.reduce((sum, l) => sum + l.gain + unsettled(l, marketsByKey[l.market.toBase58()]), portfolio.capital + portfolio.lockedMm);
}
/** Every unit of money the engine has written down as belonging to somebody. The vault can never hold less. */
export const onTheBooks = (portfolios, markets) => portfolios.reduce((n, p) => n + p.capital + p.lockedMm, 0n) + markets.reduce((n, m) => n + m.pool + m.insurance + m.buffer + m.fees, 0n);
export const notional = (qty, price) => ceilDiv(qty * price, ONE);
export const qtyFor = (money, price) => (money * ONE) / price;

export const ERRORS = Object.freeze({
  100: 'That account is not a Percolator account.', 101: 'This market is not open for trading.', 102: 'That key is not allowed to do this.', 103: 'The engine rejected those numbers.',
  104: 'The price moved too far in one step.', 105: 'Prices are still live, so the market cannot be wound down.', 106: 'Prices are out of date. Try again in a moment.',
  107: 'Not enough free USDC for that size.', 108: 'Not enough USDC in the account.', 109: 'The same account was used twice.', 111: 'That account belongs to another wallet.',
  114: 'This market is full.', 116: 'That position is healthy, so it cannot be liquidated.', 118: 'There is still an open position.', 119: 'Empty the account before closing it.',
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
/**
 * The key that opens a wallet's CRAZE account on an exchange. Anyone can work it out from the wallet alone, and that is fine:
 * it signs once, when the account is created, and has no power over the account after that. Only the wallet does.
 * If somebody else took the first address, `n` = 1 is the next one, and so on.
 */
export async function portfolioKey(program, dex, owner, n = 0) {
  const text = Buffer.concat([Buffer.from('craze'), program.toBuffer(), dex.toBuffer(), owner.toBuffer(), Buffer.from([n])]);
  return Keypair.fromSeed(new Uint8Array(await crypto.subtle.digest('SHA-256', text)));
}
/** Finds a wallet's account. `read` takes an address and gives its data, or null. Returns { key, n, exists, data }. */
export async function findPortfolio(program, dex, owner, read) {
  for (let n = 0; n < 256; n++) {
    const key = (await portfolioKey(program, dex, owner, n)).publicKey, data = await read(key);
    if (!data) return { key, n, exists: false, data: null };
    try { const p = parsePortfolio(data); if (p.owner.equals(owner) && p.dex.equals(dex)) return { key, n, exists: true, data }; } catch { /* somebody else's: try the next address */ }
  }
  throw new Error('no free address for this account');
}
/** Plain token instructions: move money you own, or make some if the mint's key is yours, as for test money. */
export const sendTokens = ({ from, to, owner, amount }) => ix(TOKEN_PROGRAM, [w(from), w(to), r(owner, true)], pack(3, u64('amount', amount)));
export const mintTokens = ({ mint, to, authority, amount }) => ix(TOKEN_PROGRAM, [w(mint), w(to), r(authority, true)], pack(7, u64('amount', amount)));
/** What a token account holds. 0 if there is no account. */
export const tokensIn = (data) => (data?.length === 165 ? Buffer.from(data).readBigUInt64LE(64) : 0n);
/** The account that holds a wallet's USDC, at the same address in every Solana app. */
export const tokenAccountOf = (owner, mint = USDC) => PublicKey.findProgramAddressSync([owner.toBuffer(), TOKEN_PROGRAM.toBuffer(), mint.toBuffer()], ATA_PROGRAM)[0];
/** Creates that account if the wallet does not have it yet. */
export const openTokenAccount = ({ payer, owner = payer, mint = USDC }) =>
  ix(ATA_PROGRAM, [w(payer, true), w(tokenAccountOf(owner, mint)), r(owner), r(mint), r(SystemProgram.programId), r(TOKEN_PROGRAM)], pack(1));
/**
 * Moves USDC from a wallet into its CRAZE account, creating that account the first time (`rent` is what the RPC asks for
 * SIZE.portfolio). Returns { instructions, signers }: the wallet signs, and so do the `signers`, who only exist for a new account.
 */
export async function depositUsdc(program, { dex, owner, amount, exists, n = 0, rent, mint = USDC }) {
  const k = await portfolioKey(program, dex, owner, n), portfolio = k.publicKey;
  return { signers: exists ? [] : [k], instructions: [
    ...(exists ? [] : [SystemProgram.createAccount({ fromPubkey: owner, newAccountPubkey: portfolio, space: SIZE.portfolio, lamports: Number(rent), programId: program }), initPortfolio(program, { dex, portfolio, owner })]),
    deposit(program, { dex, account: portfolio, authority: owner, token: tokenAccountOf(owner, mint), amount, mint }),
  ] };
}
/** Only the wallet's own signature is needed: CRAZE cannot block it or do it for you. Pass all legs of the account. */
export async function withdrawUsdc(program, { dex, owner, amount, legs = [], n = 0, mint = USDC }) {
  const portfolio = (await portfolioKey(program, dex, owner, n)).publicKey;
  return [openTokenAccount({ payer: owner, mint }), ...(legs.length ? [refresh(program, { dex, portfolio, legs })] : []),
    withdraw(program, { dex, account: portfolio, authority: owner, token: tokenAccountOf(owner, mint), amount, legs, mint })];
}
/** One trade between a trader and the house. One house account can face longs and shorts on the same market. */
export function tradeWithHouse(program, { dex, market, marketId, user, house, side, close = false, qty, price }) {
  const me = { ...user, onlyReduces: close }, [buyer, seller] = (side === 'long') !== close ? [me, house] : [house, me];
  return [...[user, house].filter((p) => p.legs.length).map((p) => refresh(program, { dex, portfolio: p.key, legs: p.legs })),
    trade(program, { dex, market, marketId, buyer, seller, qty, price })];
}
const BUDGET = 'ComputeBudget111111111111111111111111111111';
const MEMO = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
/**
 * Reads a transaction the server prepared, so a wallet or a guest key never signs something it did not ask for.
 * Returns { buys, qty, price, market, onlyReduces } or throws. Opening a long and closing a short both buy.
 */
export function readTrade(program, instructions, { owner, portfolio }) {
  let found = null;
  for (const i of instructions) {
    const d = Buffer.from(i.data);
    if (i.programId.toBase58() === BUDGET) { if (d[0] === 3 && d.readBigUInt64LE(1) > 5_000_000n) throw new Error('This transaction pays an unusually high network fee.'); continue; }
    if (i.programId.toBase58() === MEMO && !i.keys.length) continue; // a note, which can do nothing
    if (!i.programId.equals(program)) throw new Error('This transaction uses a program CRAZE does not need.');
    if (d[0] === 10 && d.length === 1) continue;
    const markets = i.keys.slice(5), lines = markets.map((m, j) => ({ market: m.pubkey, at: 1 + 18 * j }));
    if (d[0] !== 11 || !markets.length || d.length !== 1 + 18 * markets.length || found) throw new Error('This transaction does something other than one trade.');
    const traded = lines.filter((l) => d.subarray(l.at, l.at + 18).some((x) => x !== 0));
    if (traded.length !== 1 || d.readBigUInt64LE(traded[0].at + 2) === 0n) throw new Error('This transaction does something other than one trade.');
    const mine = (key, wallet) => i.keys[key].pubkey.equals(portfolio) && i.keys[wallet].pubkey.equals(owner), buys = mine(1, 3), sells = mine(2, 4);
    if (buys === sells) throw new Error('This trade is not for your account.');
    const { at: o, market } = traded[0];
    found = { buys, qty: d.readBigUInt64LE(o + 2), price: d.readBigUInt64LE(o + 10), market, onlyReduces: d[o + (buys ? 0 : 1)] === 1 };
  }
  if (!found) throw new Error('There is no trade in this transaction.');
  return found;
}
