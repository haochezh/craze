// Runs toly's published mainnet program, byte for byte, in a local Solana simulator.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { LiteSVM, FailedTransactionMetadata } from 'litesvm';
import { Keypair, SystemProgram, Transaction, PublicKey } from '@solana/web3.js';
import { createInitializeAccount3Instruction, createInitializeMint2Instruction, createMintToInstruction } from '@solana/spl-token';
import * as c from '../src/index.js';
export const P = c.PERCOLATOR_MAINNET;
export const SOL = 1_000_000_000n; // lamports in one SOL, for network fees
export const GRAND = 1_000_000_000n; // a thousand dollars of USDC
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
  // Test money made like USDC: six decimals, and an issuer who can freeze it.
  const bank = wallet(1000n), [mintKey, mintIx] = make(bank, 82, c.TOKEN_PROGRAM), mint = mintKey.publicKey;
  send([mintIx, createInitializeMint2Instruction(mint, 6, bank.publicKey, bank.publicKey)], bank, mintKey);
  const cash = (owner, amount) => { const [k, i] = make(owner, 165, c.TOKEN_PROGRAM); send([i, createInitializeAccount3Instruction(k.publicKey, mint, owner.publicKey), ...(amount ? [createMintToInstruction(mint, k.publicKey, bank.publicKey, amount)] : [])], owner, k, ...(amount ? [bank] : [])); return k.publicKey; };
  const read = (k) => Buffer.from(svm.getAccount((k instanceof PublicKey ? k : k.publicKey).toBase58()).data);
  const token = (k) => read(k).readBigUInt64LE(64);
  const skip = (n = 2n) => svm.warpToSlot(svm.getClock().slot + BigInt(n));
  return { svm, raw, send, wallet, make, mint, bank, cash, read, token, skip };
}
