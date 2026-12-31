// NETWORKS=local: two private simulators of Solana standing in for devnet and mainnet, for building the site. Never use it on a public server.
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { Keypair, PublicKey, Transaction } from '@solana/web3.js';
import bs58 from 'bs58';
import * as c from 'craze-sdk';
import { MEMO } from './proof.mjs';
import { lab, GRAND, SOL } from '../sdk/test/lab.js';
import { Exchange } from './chain.mjs';
import { setup } from './setup.mjs';
/** The few RPC calls the backend uses, answered by the simulator. */
export function rpc(L, { gift = 0n } = {}) {
  const get = (k) => { const a = L.svm.getAccount(k.toBase58()); return a?.exists === false || !a?.data ? null : { data: Buffer.from(a.data), owner: a.programAddress }; }, seen = new Map(), given = new Set();
  return {
    getSlot: async () => Number(L.svm.getClock().slot), getMinimumBalanceForRentExemption: async (s) => Number(L.svm.minimumBalanceForRentExemption(BigInt(s))),
    getLatestBlockhash: async () => ({ blockhash: L.svm.latestBlockhash(), lastValidBlockHeight: 1e9 }), getMultipleAccountsInfo: async (ks) => ks.map(get),
    getBalance: async (k) => { const a = k.toBase58(); if (gift && given.size < 20_000 && !given.has(a) && !L.svm.getBalance(a)) { given.add(a); L.svm.airdrop(a, gift); } return Number(L.svm.getBalance(a) ?? 0n); },
    getProgramAccounts: async (p, { filters }) => L.svm.getProgramAccounts(p.toBase58()).map((a) => ({ pubkey: new PublicKey(a.address), account: { data: Buffer.from(a.data) } })).filter((x) => x.account.data.length === filters[0].dataSize && new PublicKey(x.account.data.subarray(filters[1].memcmp.offset, filters[1].memcmp.offset + 32)).toBase58() === filters[1].memcmp.bytes),
    sendRawTransaction: async (raw) => { const tx = Transaction.from(raw); L.raw(tx); const s = createHash('sha256').update(raw).digest('hex'); seen.set(s, { tx, slot: Number(L.svm.getClock().slot), time: Math.round(Date.now() / 1e3) }); L.skip(3n); return s; },
    /** A transaction in the shape a public node gives it. */
    parsed: (s) => { const x = seen.get(s); return !x ? null : { slot: x.slot, blockTime: x.time, meta: { err: null }, transaction: { message: { accountKeys: x.tx.compileMessage().accountKeys.map((k) => ({ pubkey: k.toBase58(), signer: x.tx.signatures.some((q) => q.publicKey.equals(k)) })),
      instructions: x.tx.instructions.map((i) => ({ programId: i.programId.toBase58(), ...(i.programId.toBase58() === MEMO ? { parsed: i.data.toString() } : { accounts: i.keys.map((k) => k.pubkey.toBase58()), data: bs58.encode(i.data) }) })) } } }; },
    getSignatureStatuses: async ([s]) => ({ value: [seen.has(s) ? { err: null, confirmationStatus: 'confirmed', slot: seen.get(s).slot } : null] }),
  };
}
export async function start({ feed, live, posted }) {
  const L = lab(fileURLToPath(new URL('../sdk/test/fixtures/percolator.so', import.meta.url))); L.svm.warpToSlot(1000n);
  const keys = { house: L.wallet(5000n), oracle: Keypair.generate(), keeper: Keypair.generate(), bank: L.bank }, connection = rpc(L, { gift: SOL }), program = c.PERCOLATOR_MAINNET.toBase58();
  const deployment = await setup({ connection, keys, cluster: 'local', program, mint: L.mint, file: join(await mkdtemp(join(tmpdir(), 'craze-')), 'local.json'), send: async (ixs, signers) => { L.send(ixs, ...signers); L.skip(2n); },
    metas: feed.list().filter((m) => feed.isOpen(m)).slice(0, 24), housePerMarket: 10n * GRAND, bufferPerMarket: GRAND, keeperStake: 10n * GRAND, running: 5n * SOL });
  setInterval(() => L.skip(5n), 2000).unref(); // time passes
  return { connection, exchange: new Exchange({ connection, deployment, program, live, posted, ...keys, limits: { maxTrade: 5n * GRAND } }) };
}
