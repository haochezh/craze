// Runs toly's published mainnet program, byte for byte, in a local Solana simulator.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { LiteSVM, FailedTransactionMetadata } from 'litesvm';
import { Keypair, SystemProgram, Transaction, PublicKey } from '@solana/web3.js';
import { createInitializeAccount3Instruction } from '@solana/spl-token';
import * as c from '../src/index.js';
export const P = c.PERCOLATOR_MAINNET;
export const SOL = 1_000_000_000n;
export function lab(elfPath) {
  const elf = readFileSync(elfPath);
  if (createHash('sha256').update(elf).digest('hex') !== c.PERCOLATOR_SHA256) throw new Error('percolator.so does not match the published hash');
  const svm = new LiteSVM();
  svm.withNativeMints?.();
  svm.addProgram(P.toBase58(), elf);
  const wire = (tx) => ({ messageBytes: new Uint8Array(tx.serializeMessage()), signatures: Object.fromEntries(tx.signatures.map((x) => [x.publicKey.toBase58(), new Uint8Array(x.signature)])) });
  const raw = (tx) => {
    const res = svm.sendTransaction(wire(tx)); svm.expireBlockhash();
    if (res instanceof FailedTransactionMetadata) { const logs = res.meta().logs(); throw Object.assign(new Error(`${res.err()} ${logs.slice(-4).join(' | ')}`), { logs }); }
    return res;
  };
  const send = (ixs, ...signers) => {
    const tx = new Transaction().add(...ixs);
    tx.feePayer = signers[0].publicKey; tx.recentBlockhash = svm.latestBlockhash();
    tx.sign(...signers);
    return raw(tx);
  };
  const wallet = (sol = 100n) => { const k = Keypair.generate(); svm.airdrop(k.publicKey.toBase58(), sol * SOL); return k; };
  const make = (payer, size, owner = P) => { const k = Keypair.generate(); return [k, SystemProgram.createAccount({ fromPubkey: payer.publicKey, newAccountPubkey: k.publicKey, space: size, lamports: Number(svm.minimumBalanceForRentExemption(BigInt(size))), programId: owner })]; };
  const wrap = (owner, lamports) => { const k = Keypair.generate(); send([SystemProgram.createAccount({ fromPubkey: owner.publicKey, newAccountPubkey: k.publicKey, space: 165, lamports: Number(svm.minimumBalanceForRentExemption(165n) + lamports), programId: c.TOKEN_PROGRAM }), createInitializeAccount3Instruction(k.publicKey, c.WSOL, owner.publicKey)], owner, k); return k.publicKey; };
  const read = (k) => Buffer.from(svm.getAccount((k instanceof PublicKey ? k : k.publicKey).toBase58()).data);
  const token = (k) => read(k).readBigUInt64LE(64);
  const skip = (n = 2n) => svm.warpToSlot(svm.getClock().slot + BigInt(n));
  return { svm, raw, send, wallet, make, wrap, read, token, skip };
}
