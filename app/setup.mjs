// Creates the CRAZE exchange on Percolator: one market and one house account per meta. Safe to run again: it carries on where it stopped.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { SystemProgram, PublicKey, Keypair } from '@solana/web3.js';
import * as c from 'craze-sdk';
import { writeJson, readJson } from './feed.mjs';
import { dollars } from './chain.mjs';
export const GENESIS = { mainnet: '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d', devnet: 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG' };
/** Toly's published core. The devnet copy is the same bytes at a different address, also with its upgrade key burned. */
export const PROGRAM = { mainnet: c.PERCOLATOR_MAINNET.toBase58(), devnet: '5rYy8EwXPZjxHpPHusQjEZdxzcWnKzL31UrW7jBHRKpC' };
/** Real USDC on mainnet. On devnet, a test dollar of our own that is made the same way: Circle hands out too little of its own there. */
export const MINT = { mainnet: c.USDC.toBase58(), devnet: 'AQFvkPbWB6aUXqJHfzjFpbzBiU4ntN5aJ7qjEo64tqgU' };

/** Checks the network and the program before any money is involved: the right chain, toly's exact bytes, and no upgrade key. */
export async function verifyProgram(connection, cluster) {
  if (await connection.getGenesisHash() !== GENESIS[cluster]) throw new Error(`that RPC address is not ${cluster}`);
  const info = await connection.getAccountInfo(new PublicKey(PROGRAM[cluster])), code = info && await connection.getAccountInfo(new PublicKey(info.data.subarray(4, 36)));
  if (!info?.executable || !code) throw new Error(`Percolator is not on ${cluster}`);
  if (createHash('sha256').update(code.data.subarray(45, 45 + c.PERCOLATOR_BYTES)).digest('hex') !== c.PERCOLATOR_SHA256) throw new Error(`the program on ${cluster} does not match the published Percolator build`);
  if (code.data[12] !== 0) throw new Error(`refusing to use a program on ${cluster} that somebody can still change`);
}

const ROLES = ['house', 'oracle', 'keeper'], read = (k) => Keypair.fromSecretKey(Uint8Array.from(k));
/** Keys come from a folder, or on a server from one secret variable holding {"house":[…],"oracle":[…],"keeper":[…]}. `bank` makes test dollars, so only a test network has one. */
export async function loadKeys(dir, { create = false, secret } = {}) {
  const out = {};
  if (secret) { try { const k = JSON.parse(secret); for (const role of ROLES) out[role] = read(k[role]); if (k.bank) out.bank = read(k.bank); return out; } catch { throw new Error('the keys variable could not be read'); } }
  for (const role of [...ROLES, 'bank']) {
    const file = `${dir}/${role}.json`;
    try { out[role] = read(JSON.parse(await readFile(file, 'utf8'))); }
    catch (e) {
      if (e.code !== 'ENOENT') throw new Error(`${file} could not be read`);
      if (role === 'bank') continue;
      if (!create) throw new Error(`${file} is missing. Run setup first.`);
      await mkdir(dir, { recursive: true, mode: 0o700 }); out[role] = Keypair.generate();
      await writeFile(file, JSON.stringify([...out[role].secretKey]), { mode: 0o600, flag: 'wx' });
    }
  }
  return out;
}
/** What setup will spend before it spends anything: SOL for rent and fees, dollars for the house, the buffers and the liquidator. */
export function plan({ metas, housePerMarket, bufferPerMarket, keeperStake, rent, running }) {
  const n = BigInt(metas.length), rents = rent.dex + n * (rent.market + rent.portfolio) + rent.portfolio + rent.token * 3n; // vault, house and liquidator
  return { rents, running: running * 2n, sol: rents + running * 2n, house: n * housePerMarket, buffer: n * bufferPerMarket, keeper: keeperStake, usd: n * (housePerMarket + bufferPerMarket) + keeperStake };
}
export async function setup({ connection, send, keys, cluster, program, mint, file, metas, housePerMarket, bufferPerMarket, keeperStake, running, log = () => {} }) {
  const P = new PublicKey(program), M = new PublicKey(mint), { house, oracle, keeper, bank } = keys;
  const size = async (n) => BigInt(await connection.getMinimumBalanceForRentExemption(n)), rent = { dex: await size(c.SIZE.dex), market: await size(c.SIZE.market), portfolio: await size(c.SIZE.portfolio), token: await size(165) };
  const d = await readJson(file, { cluster, program: P.toBase58(), mint: M.toBase58(), dex: null, keeperPortfolio: null, keeperFunded: false, markets: [] });
  if (d.cluster !== cluster || d.program !== P.toBase58() || d.mint !== M.toBase58()) throw new Error(`${file} belongs to another exchange`);
  const save = () => writeJson(file, d), make = (from, k, space, lamports, programId) => SystemProgram.createAccount({ fromPubkey: from.publicKey, newAccountPubkey: k.publicKey, space, lamports: Number(lamports), programId });
  const purse = c.tokenAccountOf(house.publicKey, M), stake = c.tokenAccountOf(keeper.publicKey, M);
  // Test dollars are made as they are needed. Real ones have to be in the house's wallet already.
  const bring = async (to, amount) => {
    if (bank) return [[c.mintTokens({ mint: M, to, authority: bank.publicKey, amount })], [bank]];
    const has = c.tokensIn((await connection.getMultipleAccountsInfo([purse]))[0]?.data); if (has < amount) throw new Error(`${house.publicKey.toBase58()} needs ${dollars(amount)} of USDC and has ${dollars(has)}`);
    return to.equals(purse) ? [[], []] : [[c.sendTokens({ from: purse, to, owner: house.publicKey, amount })], [house]];
  };
  if (!d.dex) {
    const k = Keypair.generate();
    await send([make(house, k, c.SIZE.dex, rent.dex, P), c.initDex(P, { dex: k.publicKey, payer: house.publicKey, mint: M }), c.openTokenAccount({ payer: house.publicKey, mint: M })], [house, k]);
    d.dex = k.publicKey.toBase58(); await save(); log('exchange created', d.dex);
  }
  const dex = new PublicKey(d.dex);
  if (!d.keeperPortfolio) {
    const p = Keypair.generate(), top = async (k) => { const lack = running - BigInt(await connection.getBalance(k.publicKey)); return lack > 0n ? [SystemProgram.transfer({ fromPubkey: house.publicKey, toPubkey: k.publicKey, lamports: Number(lack) })] : []; };
    await send([...await top(keeper), ...await top(oracle), make(house, p, c.SIZE.portfolio, rent.portfolio, P), c.initPortfolio(P, { dex, portfolio: p.publicKey, owner: keeper.publicKey }), c.openTokenAccount({ payer: house.publicKey, owner: keeper.publicKey, mint: M })], [house, keeper, p]);
    d.keeperPortfolio = p.publicKey.toBase58(); await save();
  }
  if (!d.keeperFunded) {
    const [ixs, signers] = await bring(stake, keeperStake), all = [house, keeper, ...signers.filter((s) => s !== house)];
    await send([...ixs, c.deposit(P, { dex, mint: M, account: new PublicKey(d.keeperPortfolio), authority: keeper.publicKey, token: stake, amount: keeperStake })], all); d.keeperFunded = true; await save(); log('liquidator funded');
  }
  for (const meta of metas) {
    let e = d.markets.find((x) => x.slug === meta.slug);
    if (!e) {
      const k = Keypair.generate(), h = Keypair.generate(), me = house.publicKey;
      await send([make(house, k, c.SIZE.market, rent.market, P), c.createMarket(P, { dex, mint: M, market: k.publicKey, oracle: oracle.publicKey, feeRecipient: me, insuranceAuth: me, bufferAuth: me, rentTo: me }),
        make(house, h, c.SIZE.portfolio, rent.portfolio, P), c.initPortfolio(P, { dex, portfolio: h.publicKey, owner: me })], [house, k, h]);
      d.markets.push(e = { slug: meta.slug, market: k.publicKey.toBase58(), house: h.publicKey.toBase58(), funded: false }); await save();
    }
    if (!e.funded) {
      const [ixs, signers] = await bring(purse, housePerMarket + bufferPerMarket), from = { dex, mint: M, authority: house.publicKey, token: purse };
      await send([...ixs, c.deposit(P, { ...from, account: new PublicKey(e.house), amount: housePerMarket }), ...(bufferPerMarket ? [c.depositBuffer(P, { ...from, account: new PublicKey(e.market), amount: bufferPerMarket })] : [])], [house, ...signers.filter((s) => s !== house)]);
      e.funded = true; await save(); log('market ready', meta.slug); // it opens with the server's first price
    }
  }
  return d;
}
