export function initDex(program: any, { dex, payer, mint, decimals }: {
    dex: any;
    payer: any;
    mint?: PublicKey;
    decimals?: number;
}): TransactionInstruction;
export function marketProblem(m: any): "starting price is out of range" | "maintenance margin must be below initial margin" | "liquidation fee or price step is too large" | "price steps can outrun the maintenance margin" | "one price step can outrun the initial margin" | "fee or open interest cap is out of range" | "staleness or minimum margin is out of range";
export function createMarket(program: any, { dex, market, oracle, feeRecipient, insuranceAuth, bufferAuth, mint, ...rest }: {
    [x: string]: any;
    dex: any;
    market: any;
    oracle: any;
    feeRecipient: any;
    insuranceAuth: any;
    bufferAuth: any;
    mint?: PublicKey;
}): TransactionInstruction;
/** The furthest the engine lets the on-chain price move in one update. It is halved when updates land in back-to-back slots. */
export function stepToward(mark: any, target: any, maxMoveBps: any, slotsSince: any): any;
export function claimFees(program: any, { dex, market, recipient, token, amount, mint }: {
    dex: any;
    market: any;
    recipient: any;
    token: any;
    amount?: bigint;
    mint?: PublicKey;
}): TransactionInstruction;
export function trade(program: any, { dex, market, long, longOwner, short, shortOwner, mode, qty, price, legMarkets }: {
    dex: any;
    market: any;
    long: any;
    longOwner: any;
    short: any;
    shortOwner: any;
    mode: any;
    qty: any;
    price: any;
    legMarkets?: any[];
}): TransactionInstruction;
/**
 * Anyone can send this; `token` receives the liquidation fee.
 * A position that is under maintenance margin but still solvent must be taken over: pass `taker` ({ portfolio, owner }),
 * whose own margin then carries it. A bankrupt position needs no taker. `qty` 0 means all of it.
 */
export function liquidate(program: any, { dex, market, portfolio, token, taker, qty, mint, legMarkets }: {
    dex: any;
    market: any;
    portfolio: any;
    token: any;
    taker: any;
    qty?: bigint;
    mint?: PublicKey;
    legMarkets?: any[];
}): TransactionInstruction;
export function parseDex(data: any): {
    decimals: number;
    mint: PublicKey;
    vault: PublicKey;
    nextMarketId: bigint;
    vaultBalance: bigint;
    capital: bigint;
    insurance: bigint;
    residual: bigint;
    rewards: bigint;
    buffer: bigint;
};
export function parseMarket(data: any): {
    status: string;
    id: bigint;
    dex: PublicKey;
    oracle: PublicKey;
    price: bigint;
    lastUpdate: bigint;
    maxStaleness: bigint;
    imBps: bigint;
    mmBps: bigint;
    liqFeeBps: bigint;
    tradeFeeBps: bigint;
    maxMoveBps: bigint;
    maxOi: bigint;
    insurance: bigint;
    oiLong: bigint;
    oiShort: bigint;
    rawLong: bigint;
    rawShort: bigint;
    kLong: bigint;
    kShort: bigint;
    minMm: bigint;
    fees: bigint;
    buffer: bigint;
};
export function parsePortfolio(data: any): {
    dex: PublicKey;
    owner: PublicKey;
    capital: bigint;
    lockedMm: bigint;
    mm: bigint;
    im: bigint;
    legs: {
        side: string;
        marketId: bigint;
        market: PublicKey;
        qty: bigint;
        entryK: bigint;
        gain: bigint;
        mm: bigint;
        im: bigint;
        lockedMm: bigint;
    }[];
};
/** Profit or loss the engine has not yet settled into the portfolio, in lamports. */
export function unsettled(leg: any, market: any): any;
/** What the account would be worth if every position closed at the current on-chain price, before the closing fee. */
export function equity(portfolio: any, marketsByKey: any): any;
/** Plain words for a failed transaction. */
export function explain(error: any): {
    code: number;
    message: any;
};
/** Moves plain SOL from a wallet into its CRAZE account, creating the account the first time. Rents come from the RPC. */
export function depositSol(program: any, { dex, owner, lamports, exists, rent }: {
    dex: any;
    owner: any;
    lamports: any;
    exists: any;
    rent: any;
}): Promise<TransactionInstruction[]>;
/** Only the wallet's own signature is needed: CRAZE cannot block it or do it for you. */
export function withdrawSol(program: any, { dex, owner, lamports, legs, rent }: {
    dex: any;
    owner: any;
    lamports: any;
    legs?: any[];
    rent: any;
}): Promise<TransactionInstruction[]>;
/**
 * One trade between a trader and the house, in the engine's netting mode: the buyer is listed as `long`, and either side's
 * existing position is reduced first. That is what lets one house account face longs and shorts on the same market.
 */
export function tradeWithHouse(program: any, { dex, market, user, house, side, close, qty, price }: {
    dex: any;
    market: any;
    user: any;
    house: any;
    side: any;
    close?: boolean;
    qty: any;
    price: any;
}): any[];
/**
 * Reads a transaction the server prepared, so a wallet or a guest key never signs something it did not ask for.
 * Returns { buys, qty, price, market } or throws. Opening a long and closing a short both buy.
 */
export function readTrade(program: any, instructions: any, { owner, portfolio }: {
    owner: any;
    portfolio: any;
}): {
    buys: any;
    qty: bigint;
    price: bigint;
    market: any;
};
/** Toly's immutable Percolator core on Solana mainnet (upgrade key burned 2026-12-16). */
export const PERCOLATOR_MAINNET: PublicKey;
export const PERCOLATOR_SHA256: "a79323f143268571169ff496118d9e8149e0eb942297a40779e5280d0d947e26";
export const WSOL: PublicKey;
export const TOKEN_PROGRAM: PublicKey;
export const SIZE: Readonly<{
    dex: 136;
    market: 464;
    portfolio: 976;
}>;
export const ONE: 1000000n;
export function vaultOf(program: any, dex: any): [PublicKey, number];
/**
 * Frozen for ever when the market is created. `maxStaleness` is how long prices may stop before anyone can start closing the
 * market for good. 9,000 slots is the most this program allows: about half an hour at the speed Solana ran in December 2026.
 */
export const MARKET_DEFAULTS: Readonly<{
    imBps: 500n;
    mmBps: 250n;
    liqFeeBps: 40n;
    tradeFeeBps: 10n;
    maxMoveBps: 40n;
    maxOi: 1000000000n;
    maxStaleness: 9000n;
    minMm: 1000000n;
}>;
export function updateOracle(program: any, { market, oracle, price }: {
    market: any;
    oracle: any;
    price: any;
}): TransactionInstruction;
export function initPortfolio(program: any, { dex, portfolio, owner }: {
    dex: any;
    portfolio: any;
    owner: any;
}): TransactionInstruction;
export function deposit(program: any, { dex, account, authority, token, amount, mint, legMarkets }: {
    dex: any;
    account: any;
    authority: any;
    token: any;
    amount: any;
    mint?: PublicKey;
    legMarkets?: any[];
}): TransactionInstruction;
export function withdraw(program: any, { dex, account, authority, token, amount, mint, legMarkets }: {
    dex: any;
    account: any;
    authority: any;
    token: any;
    amount: any;
    mint?: PublicKey;
    legMarkets?: any[];
}): TransactionInstruction;
export function depositInsurance(program: any, { dex, account, authority, token, amount, mint, legMarkets }: {
    dex: any;
    account: any;
    authority: any;
    token: any;
    amount: any;
    mint?: PublicKey;
    legMarkets?: any[];
}): TransactionInstruction;
export function withdrawInsurance(program: any, { dex, account, authority, token, amount, mint, legMarkets }: {
    dex: any;
    account: any;
    authority: any;
    token: any;
    amount: any;
    mint?: PublicKey;
    legMarkets?: any[];
}): TransactionInstruction;
export function depositBuffer(program: any, { dex, account, authority, token, amount, mint, legMarkets }: {
    dex: any;
    account: any;
    authority: any;
    token: any;
    amount: any;
    mint?: PublicKey;
    legMarkets?: any[];
}): TransactionInstruction;
export function withdrawBuffer(program: any, { dex, account, authority, token, amount, mint, legMarkets }: {
    dex: any;
    account: any;
    authority: any;
    token: any;
    amount: any;
    mint?: PublicKey;
    legMarkets?: any[];
}): TransactionInstruction;
export function refreshLeg(program: any, { dex, market, portfolio }: {
    dex: any;
    market: any;
    portfolio: any;
}): TransactionInstruction;
export function closePortfolio(program: any, { portfolio, owner }: {
    portfolio: any;
    owner: any;
}): TransactionInstruction;
/**
 * Both sides sign. Opening: `long` buys and `short` sells. Closing: `long` is whoever HOLDS the long now, `short` whoever
 * holds the short, and both shrink by `qty`.
 */
export const MODE: Readonly<{
    open: 0;
    close: 1;
    net: 4;
}>;
export function startWindDown(program: any, { market }: {
    market: any;
}): TransactionInstruction;
export function closeAtFrozenPrice(program: any, { dex, market, portfolio, legMarkets }: {
    dex: any;
    market: any;
    portfolio: any;
    legMarkets?: any[];
}): TransactionInstruction;
export function resolveMarket(program: any, { dex, market }: {
    dex: any;
    market: any;
}): TransactionInstruction;
export function claimResolved(program: any, { dex, market, portfolio }: {
    dex: any;
    market: any;
    portfolio: any;
}): TransactionInstruction;
export const STATUS: string[];
export function notional(qty: any, price: any): bigint;
export function qtyFor(lamports: any, price: any): bigint;
export const ERRORS: Readonly<{
    100: "That account is not a Percolator account.";
    101: "This market is not open for trading.";
    102: "That key is not allowed to do this.";
    103: "The engine rejected those numbers.";
    104: "The price moved too far in one step.";
    105: "Prices are still live, so the market cannot be wound down.";
    106: "Prices are out of date. Try again in a moment.";
    107: "Not enough free SOL for that size.";
    108: "Not enough SOL in the account.";
    109: "The same account was used twice.";
    111: "That account belongs to another wallet.";
    116: "That position is healthy, so it cannot be liquidated.";
    118: "There is still an open position.";
    119: "Empty the account before closing it.";
    121: "That position is on the other side.";
    122: "A position was out of date. Try again.";
    125: "There is no position on that market.";
    126: "The price was already updated in this block. Try again.";
    130: "The price moved past your limit.";
}>;
export function portfolioOf(program: any, dex: any, owner: any): Promise<PublicKey>;
export function initToken(account: any, owner: any, mint: any): TransactionInstruction;
export function closeToken(account: any, owner: any): TransactionInstruction;
import { PublicKey } from '@solana/web3.js';
import { TransactionInstruction } from '@solana/web3.js';
