/** The engine wants the markets of every position, each once, oldest market first. Takes lists of legs or of { market, marketId }. */
export function inOrder(...lists: any[]): {
    market: any;
    marketId: any;
}[];
export function marketProblem(m: any): "maintenance margin must be below initial margin" | "liquidation fee or price step is out of range" | "price steps can outrun the maintenance margin" | "one price step can outrun the initial margin" | "fee or open interest cap is out of range" | "staleness or minimum margin is out of range";
/** `market` signs: it is a new account. It has no price, and cannot be traded, until the first `updateOracle` in a later block. */
export function createMarket(program: any, { dex, market, oracle, feeRecipient, insuranceAuth, bufferAuth, rentTo, mint, ...rest }: {
    [x: string]: any;
    dex: any;
    market: any;
    oracle: any;
    feeRecipient: any;
    insuranceAuth: any;
    bufferAuth: any;
    rentTo: any;
    mint?: PublicKey;
}): TransactionInstruction;
/** The furthest the engine lets the on-chain price move in one update. It is halved when updates land in back-to-back slots. */
export function stepToward(mark: any, target: any, maxMoveBps: any, slotsSince: any): any;
/**
 * One trade in one market; both owners sign. Each side's opposite position shrinks first, and what is left opens a new one.
 * `buyer` and `seller` are { key, owner, legs, onlyReduces }. The markets of all their positions are passed along, so
 * refresh both portfolios in the same transaction first. Price 0 means the on-chain price.
 */
export function trade(program: any, { dex, market, marketId, buyer, seller, qty, price }: {
    dex: any;
    market: any;
    marketId: any;
    buyer: any;
    seller: any;
    qty: any;
    price: any;
}): TransactionInstruction;
/**
 * Takes over a position that is short of margin, at the on-chain price, and earns the liquidation fee. The engine hands over
 * only as much as the account needs to be safe again, however large `qty` is. Refresh both portfolios in the same transaction first.
 * `loser` and `taker` are { key, legs } and { key, owner, legs }.
 */
export function takeOver(program: any, { dex, market, loser, taker, qty }: {
    dex: any;
    market: any;
    loser: any;
    taker: any;
    qty?: bigint;
}): TransactionInstruction;
export function parseDex(data: any): {
    decimals: number;
    allowFreeze: boolean;
    mint: PublicKey;
    vault: PublicKey;
    nextMarketId: bigint;
};
export function parseMarket(data: any): {
    status: string;
    id: bigint;
    dex: PublicKey;
    oracle: PublicKey;
    feeRecipient: PublicKey;
    insuranceAuth: PublicKey;
    bufferAuth: PublicKey;
    rentTo: PublicKey;
    imBps: bigint;
    mmBps: bigint;
    liqFeeBps: bigint;
    tradeFeeBps: bigint;
    maxMoveBps: bigint;
    maxOi: bigint;
    minMm: bigint;
    maxStaleness: bigint;
    price: bigint;
    lastUpdate: bigint;
    kLong: bigint;
    kShort: bigint;
    oiLong: bigint;
    oiShort: bigint;
    rawLong: bigint;
    rawShort: bigint;
    legs: bigint;
    pool: bigint;
    insurance: bigint;
    owed: bigint;
    buffer: bigint;
    fees: bigint;
};
/** `legs` has every place in use. A leg that is `flat` holds only a gain that has not been paid out yet. */
export function parsePortfolio(data: any): {
    dex: PublicKey;
    owner: PublicKey;
    capital: bigint;
    lockedMm: bigint;
    mm: bigint;
    im: bigint;
    legs: {
        place: number;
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
/** How many contracts a leg stands for. Fewer than its `qty` only after a bankruptcy on the other side cut this one. */
export function contracts(leg: any, market: any): any;
/** Profit or loss the engine has not yet settled into the portfolio. */
export function unsettled(leg: any, market: any): any;
/** What the account would be worth if every position closed at the current on-chain price. */
export function equity(portfolio: any, marketsByKey: any): any;
/** Plain words for a failed transaction. */
export function explain(error: any): {
    code: number;
    message: any;
};
/**
 * The key that opens a wallet's CRAZE account on an exchange. Anyone can work it out from the wallet alone, and that is fine:
 * it signs once, when the account is created, and has no power over the account after that. Only the wallet does.
 * If somebody else took the first address, `n` = 1 is the next one, and so on.
 */
export function portfolioKey(program: any, dex: any, owner: any, n?: number): Promise<Keypair>;
/** Finds a wallet's account. `read` takes an address and gives its data, or null. Returns { key, n, exists, data }. */
export function findPortfolio(program: any, dex: any, owner: any, read: any): Promise<{
    key: PublicKey;
    n: number;
    exists: boolean;
    data: any;
}>;
/**
 * Moves USDC from a wallet into its CRAZE account, creating that account the first time (`rent` is what the RPC asks for
 * SIZE.portfolio). Returns { instructions, signers }: the wallet signs, and so do the `signers`, who only exist for a new account.
 */
export function depositUsdc(program: any, { dex, owner, amount, exists, n, rent, mint }: {
    dex: any;
    owner: any;
    amount: any;
    exists: any;
    n?: number;
    rent: any;
    mint?: PublicKey;
}): Promise<{
    signers: Keypair[];
    instructions: TransactionInstruction[];
}>;
/** Only the wallet's own signature is needed: CRAZE cannot block it or do it for you. Pass all legs of the account. */
export function withdrawUsdc(program: any, { dex, owner, amount, legs, n, mint }: {
    dex: any;
    owner: any;
    amount: any;
    legs?: any[];
    n?: number;
    mint?: PublicKey;
}): Promise<TransactionInstruction[]>;
/** One trade between a trader and the house. One house account can face longs and shorts on the same market. */
export function tradeWithHouse(program: any, { dex, market, marketId, user, house, side, close, qty, price }: {
    dex: any;
    market: any;
    marketId: any;
    user: any;
    house: any;
    side: any;
    close?: boolean;
    qty: any;
    price: any;
}): TransactionInstruction[];
/**
 * Reads a transaction the server prepared, so a wallet or a guest key never signs something it did not ask for.
 * Returns { buys, qty, price, market, onlyReduces } or throws. Opening a long and closing a short both buy.
 */
export function readTrade(program: any, instructions: any, { owner, portfolio }: {
    owner: any;
    portfolio: any;
}): {
    buys: any;
    qty: bigint;
    price: bigint;
    market: any;
    onlyReduces: boolean;
};
/** Toly's Percolator core on Solana mainnet, "Round 17" (live since 2026-12-25, nobody can change it). */
export const PERCOLATOR_MAINNET: PublicKey;
export const PERCOLATOR_SHA256: "02ac408ab31285572d2da7a64c628ac7b5432a99470f1c15376c1e3853fc26bf";
/** Length of the program in bytes. */
export const PERCOLATOR_BYTES: 265912;
/** Circle's USDC on Solana mainnet. This engine refuses wrapped SOL as an exchange's money (percolator-lean#409). */
export const USDC: PublicKey;
export const TOKEN_PROGRAM: PublicKey;
export const ATA_PROGRAM: PublicKey;
export const SIZE: Readonly<{
    dex: 80;
    market: 456;
    portfolio: 904;
}>;
export const ONE: 1000000n;
export function vaultOf(program: any, dex: any): [PublicKey, number];
export function initDex(program: any, { dex, payer, mint, allowFreeze }: {
    dex: any;
    payer: any;
    mint?: PublicKey;
    allowFreeze?: boolean;
}): TransactionInstruction;
/**
 * Frozen for ever when the market is created. `maxStaleness` is how long prices may stop before anyone can start closing
 * the market for good: 100,000 slots is about six hours at the speed Solana ran in December 2026.
 */
export const MARKET_DEFAULTS: Readonly<{
    imBps: 500n;
    mmBps: 250n;
    liqFeeBps: 40n;
    tradeFeeBps: 10n;
    maxMoveBps: 40n;
    maxOi: 1000000000n;
    maxStaleness: 100000n;
    minMm: 100000n;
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
export function deposit(program: any, { dex, account, authority, token, amount, mint, legs }: {
    dex: any;
    account: any;
    authority: any;
    token: any;
    amount: any;
    mint?: PublicKey;
    legs?: any[];
}): TransactionInstruction;
export function withdraw(program: any, { dex, account, authority, token, amount, mint, legs }: {
    dex: any;
    account: any;
    authority: any;
    token: any;
    amount: any;
    mint?: PublicKey;
    legs?: any[];
}): TransactionInstruction;
export function depositInsurance(program: any, { dex, account, authority, token, amount, mint, legs }: {
    dex: any;
    account: any;
    authority: any;
    token: any;
    amount: any;
    mint?: PublicKey;
    legs?: any[];
}): TransactionInstruction;
export function withdrawInsurance(program: any, { dex, account, authority, token, amount, mint, legs }: {
    dex: any;
    account: any;
    authority: any;
    token: any;
    amount: any;
    mint?: PublicKey;
    legs?: any[];
}): TransactionInstruction;
export function depositBuffer(program: any, { dex, account, authority, token, amount, mint, legs }: {
    dex: any;
    account: any;
    authority: any;
    token: any;
    amount: any;
    mint?: PublicKey;
    legs?: any[];
}): TransactionInstruction;
export function withdrawBuffer(program: any, { dex, account, authority, token, amount, mint, legs }: {
    dex: any;
    account: any;
    authority: any;
    token: any;
    amount: any;
    mint?: PublicKey;
    legs?: any[];
}): TransactionInstruction;
export function claimFees(program: any, { dex, account, authority, token, amount, mint, legs }: {
    dex: any;
    account: any;
    authority: any;
    token: any;
    amount: any;
    mint?: PublicKey;
    legs?: any[];
}): TransactionInstruction;
export function refresh(program: any, { dex, portfolio, legs }: {
    dex: any;
    portfolio: any;
    legs: any;
}): TransactionInstruction;
export function closeBankrupt(program: any, { dex, portfolio, legs }: {
    dex: any;
    portfolio: any;
    legs: any;
}): TransactionInstruction;
export function closePortfolio(program: any, { portfolio, owner }: {
    portfolio: any;
    owner: any;
}): TransactionInstruction;
export function clearPosition(program: any, { market, portfolio }: {
    market: any;
    portfolio: any;
}): TransactionInstruction;
export function startWindDown(program: any, { market }: {
    market: any;
}): TransactionInstruction;
export function resolveMarket(program: any, { market }: {
    market: any;
}): TransactionInstruction;
export function claimResolved(program: any, { market, portfolio, place }: {
    market: any;
    portfolio: any;
    place: any;
}): TransactionInstruction;
export const STATUS: string[];
export function onTheBooks(portfolios: any, markets: any): any;
export function notional(qty: any, price: any): bigint;
export function qtyFor(money: any, price: any): bigint;
export const ERRORS: Readonly<{
    100: "That account is not a Percolator account.";
    101: "This market is not open for trading.";
    102: "That key is not allowed to do this.";
    103: "The engine rejected those numbers.";
    104: "The price moved too far in one step.";
    105: "Prices are still live, so the market cannot be wound down.";
    106: "Prices are out of date. Try again in a moment.";
    107: "Not enough free USDC for that size.";
    108: "Not enough USDC in the account.";
    109: "The same account was used twice.";
    111: "That account belongs to another wallet.";
    114: "This market is full.";
    116: "That position is healthy, so it cannot be liquidated.";
    118: "There is still an open position.";
    119: "Empty the account before closing it.";
    121: "That position is on the other side.";
    122: "A position was out of date. Try again.";
    125: "There is no position on that market.";
    126: "The price was already updated in this block. Try again.";
    130: "The price moved past your limit.";
}>;
export function sendTokens({ from, to, owner, amount }: {
    from: any;
    to: any;
    owner: any;
    amount: any;
}): TransactionInstruction;
export function mintTokens({ mint, to, authority, amount }: {
    mint: any;
    to: any;
    authority: any;
    amount: any;
}): TransactionInstruction;
export function tokensIn(data: any): bigint;
export function tokenAccountOf(owner: any, mint?: PublicKey): PublicKey;
export function openTokenAccount({ payer, owner, mint }: {
    payer: any;
    owner?: any;
    mint?: PublicKey;
}): TransactionInstruction;
import { PublicKey } from '@solana/web3.js';
import { TransactionInstruction } from '@solana/web3.js';
import { Keypair } from '@solana/web3.js';
