// Creates the CRAZE exchange on Percolator: one market and one house account per meta. Safe to run again: it carries on where it stopped.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { SystemProgram, PublicKey, Keypair } from '@solana/web3.js';
import * as c from 'craze-sdk';
import { writeJson, readJson } from './feed.mjs';
import { toPrice } from './chain.mjs';
export const GENESIS = { mainnet: '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d', devnet: 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG' };
/** Toly's published core. The devnet copy is the same bytes at a different address, also with its upgrade key burned. */
export const PROGRAM = { mainnet: c.PERCOLATOR_MAINNET.toBase58(), devnet: '7uXTE2skVE2oV2mpjyQ5D5QDivzhAtdXjZYoXpjfGJu9' };

export async function loadKeys(dir, { create = false } = {}) {
  const out = {};
  for (const role of ['house', 'oracle', 'keeper']) {
    const file = `${dir}/${role}.json`;
    try { out[role] = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(file, 'utf8')))); }
    catch (e) {
      if (e.code !== 'ENOENT') throw new Error(`${file} could not be read`);
      if (!create) throw new Error(`${file} is missing. Run setup first.`);
      await mkdir(dir, { recursive: true, mode: 0o700 }); out[role] = Keypair.generate();
      await writeFile(file, JSON.stringify([...out[role].secretKey]), { mode: 0o600, flag: 'wx' });
    }
  }
  return out;
}
/** What setup will spend, in lamports, before it spends anything. */
export function plan({ metas, housePerMarket, bufferPerMarket, keeperStake, rent, running }) {
  const n = BigInt(metas.length), rents = rent.dex + n * (rent.market + rent.portfolio) + rent.portfolio + rent.token * 2n;
  return { rents, house: n * housePerMarket, buffer: n * bufferPerMarket, keeper: keeperStake, running: running * 2n, total: rents + n * (housePerMarket + bufferPerMarket) + keeperStake + running * 2n };
}
export async function setup({ connection, send, keys, cluster, program, file, metas, housePerMarket, bufferPerMarket, keeperStake, running, log = () => {} }) {
  const P = new PublicKey(program), { house, oracle, keeper } = keys;
  const size = async (n) => BigInt(await connection.getMinimumBalanceForRentExemption(n)), rent = { dex: await size(c.SIZE.dex), market: await size(c.SIZE.market), portfolio: await size(c.SIZE.portfolio), token: await size(165) };
  const d = await readJson(file, { cluster, program: P.toBase58(), dex: null, keeperPortfolio: null, keeperToken: null, markets: [] });
  if (d.cluster !== cluster || d.program !== P.toBase58()) throw new Error(`${file} belongs to another exchange`);
  const save = () => writeJson(file, d), make = (from, k, space, lamports, programId) => SystemProgram.createAccount({ fromPubkey: from.publicKey, newAccountPubkey: k.publicKey, space, lamports: Number(lamports), programId });
  if (!d.dex) {
    const k = Keypair.generate();
    await send([make(house, k, c.SIZE.dex, rent.dex, P), c.initDex(P, { dex: k.publicKey, payer: house.publicKey })], [house, k]);
    d.dex = k.publicKey.toBase58(); await save(); log('exchange created', d.dex);
  }
  const dex = new PublicKey(d.dex);
  // A temporary wrapped-SOL account that lives for one transaction.
  const cash = (owner, lamports) => { const k = Keypair.generate(); return { k, open: [make(owner, k, 165, rent.token + lamports, c.TOKEN_PROGRAM), c.initToken(k.publicKey, owner.publicKey, c.WSOL)], close: c.closeToken(k.publicKey, owner.publicKey) }; };
  if (!d.keeperPortfolio) {
    const p = Keypair.generate(), t = Keypair.generate(), m = cash(keeper, keeperStake), money = rent.portfolio + rent.token * 2n + keeperStake + running;
    await send([SystemProgram.transfer({ fromPubkey: house.publicKey, toPubkey: keeper.publicKey, lamports: Number(money) }), SystemProgram.transfer({ fromPubkey: house.publicKey, toPubkey: oracle.publicKey, lamports: Number(running) }),
      make(keeper, p, c.SIZE.portfolio, rent.portfolio, P), c.initPortfolio(P, { dex, portfolio: p.publicKey, owner: keeper.publicKey }), make(keeper, t, 165, rent.token, c.TOKEN_PROGRAM), c.initToken(t.publicKey, keeper.publicKey, c.WSOL)], [house, keeper, p, t]);
    d.keeperPortfolio = p.publicKey.toBase58(); d.keeperToken = t.publicKey.toBase58(); await save();
    await send([...m.open, c.deposit(P, { dex, account: p.publicKey, authority: keeper.publicKey, token: m.k.publicKey, amount: keeperStake }), m.close], [keeper, m.k]); log('liquidator funded');
  }
  for (const meta of metas) {
    let e = d.markets.find((x) => x.slug === meta.slug);
    if (!e) {
      const k = Keypair.generate(), h = Keypair.generate();
      await send([make(house, k, c.SIZE.market, rent.market, P), c.createMarket(P, { dex, market: k.publicKey, oracle: oracle.publicKey, feeRecipient: house.publicKey, insuranceAuth: house.publicKey, bufferAuth: house.publicKey, initPrice: toPrice(meta.score) }),
        make(house, h, c.SIZE.portfolio, rent.portfolio, P), c.initPortfolio(P, { dex, portfolio: h.publicKey, owner: house.publicKey })], [house, k, h]);
      d.markets.push(e = { slug: meta.slug, market: k.publicKey.toBase58(), house: h.publicKey.toBase58(), funded: false }); await save();
    }
    if (!e.funded) {
      const m = cash(house, housePerMarket + bufferPerMarket);
      await send([...m.open, c.deposit(P, { dex, account: new PublicKey(e.house), authority: house.publicKey, token: m.k.publicKey, amount: housePerMarket }),
        ...(bufferPerMarket ? [c.depositBuffer(P, { dex, account: new PublicKey(e.market), authority: house.publicKey, token: m.k.publicKey, amount: bufferPerMarket })] : []), m.close], [house, m.k]);
      e.funded = true; await save(); log('market ready', meta.slug);
    }
  }
  return d;
}
