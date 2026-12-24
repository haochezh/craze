// CLUSTER=local: a private Solana on this computer running toly's real program, with free test SOL. Forgotten when you stop it.
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { Keypair, PublicKey, Transaction } from '@solana/web3.js';
import * as c from 'craze-sdk';
import { lab, SOL } from '../sdk/test/lab.js';
import { Exchange } from './chain.mjs';
import { setup } from './setup.mjs';
/** The few RPC calls the backend uses, answered by the simulator. */
export function rpc(L, { gift = 0n } = {}) {
  const get = (k) => { const a = L.svm.getAccount(k.toBase58()); return a?.exists === false || !a?.data ? null : { data: Buffer.from(a.data), owner: a.programAddress }; }, seen = new Set(), given = new Set();
  return {
    getSlot: async () => Number(L.svm.getClock().slot), getMinimumBalanceForRentExemption: async (s) => Number(L.svm.minimumBalanceForRentExemption(BigInt(s))),
    getLatestBlockhash: async () => ({ blockhash: L.svm.latestBlockhash(), lastValidBlockHeight: 1e9 }), getMultipleAccountsInfo: async (ks) => ks.map(get),
    getBalance: async (k) => { const a = k.toBase58(); if (gift && given.size < 20_000 && !given.has(a) && !L.svm.getBalance(a)) { given.add(a); L.svm.airdrop(a, gift); } return Number(L.svm.getBalance(a) ?? 0n); },
    getProgramAccounts: async (p, { filters }) => L.svm.getProgramAccounts(p.toBase58()).map((a) => ({ pubkey: new PublicKey(a.address), account: { data: Buffer.from(a.data) } })).filter((x) => x.account.data.length === filters[0].dataSize && new PublicKey(x.account.data.subarray(24, 56)).toBase58() === filters[1].memcmp.bytes),
    sendRawTransaction: async (raw) => { L.raw(Transaction.from(raw)); const s = createHash('sha256').update(raw).digest('hex'); seen.add(s); L.skip(3n); return s; },
    getSignatureStatuses: async ([s]) => ({ value: [seen.has(s) ? { err: null, confirmationStatus: 'confirmed' } : null] }),
  };
}
export async function start({ feed, live }) {
  try { await feed.update(); } catch (e) { if (!feed.list().some((m) => feed.isOpen(m))) throw e; } // open today's markets, not the ones from last time
  const L = lab(fileURLToPath(new URL('../sdk/test/fixtures/percolator.so', import.meta.url))); L.svm.warpToSlot(1000n);
  const keys = { house: L.wallet(5000n), oracle: Keypair.generate(), keeper: Keypair.generate() }, connection = rpc(L, { gift: 25n * SOL }), program = c.PERCOLATOR_MAINNET.toBase58();
  const deployment = await setup({ connection, keys, cluster: 'local', program, file: join(await mkdtemp(join(tmpdir(), 'craze-')), 'local.json'), send: async (ixs, signers) => { L.send(ixs, ...signers); L.skip(2n); },
    metas: feed.list().filter((m) => feed.isOpen(m)).slice(0, 12), housePerMarket: 100n * SOL, bufferPerMarket: 5n * SOL, keeperStake: 50n * SOL, running: 5n * SOL });
  setInterval(() => L.skip(5n), 2000).unref(); // time passes
  return { connection, exchange: new Exchange({ connection, deployment, program, live, ...keys, limits: { maxTrade: 100n * SOL } }) };
}
