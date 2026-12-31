// Wallets, guest accounts and signing. Runs only in the browser: a secret key never leaves this file or reaches the server.
import { getWallets } from '@wallet-standard/app';
import { Keypair, PublicKey, Transaction } from '@solana/web3.js';
import bs58 from 'bs58';
import * as c from 'craze-sdk';
const SIGN = 'solana:signTransaction', CONNECT = 'standard:connect', registry = getWallets(), subs = new Set();
const box = { get: (s, k) => { try { return s.getItem(k); } catch { return null; } }, set: (s, k, v) => { try { v == null ? s.removeItem(k) : s.setItem(k, v); } catch { /* private mode */ } } };
export class Problem extends Error {}
let me = null; // { address, kind: 'wallet' | 'guest', name, sign(bytes) }
export const session = () => me && { address: me.address, kind: me.kind, name: me.name };
export const onSession = (f) => (subs.add(f), () => subs.delete(f));
const become = (s) => { me = s; subs.forEach((f) => f(session())); return session(); };
const usable = (w) => w.features[SIGN] && w.features[CONNECT] && w.chains.some((x) => x.startsWith('solana:'));
export const wallets = () => registry.get().filter(usable).map((w) => ({ name: w.name, icon: /^data:image\/(svg\+xml|png|webp|gif|jpeg);base64,/.test(w.icon) ? w.icon : null }));
export const onWallets = (f) => { const a = registry.on('register', f), b = registry.on('unregister', f); return () => { a(); b(); }; };

export async function connect(name, { silent = false } = {}) {
  const w = registry.get().find((x) => usable(x) && x.name === name); if (!w) throw new Problem(`${name} was not found in this browser.`);
  let accounts; try { ({ accounts } = await w.features[CONNECT].connect(silent ? { silent: true } : undefined)); } catch { throw new Problem('The wallet did not connect.'); }
  const account = accounts.find((a) => a.chains.some((x) => x.startsWith('solana:'))); if (!account) { if (silent) return null; throw new Problem('That wallet has no Solana account.'); }
  box.set(localStorage, 'craze-wallet', name); box.set(sessionStorage, 'craze-guest', null);
  w.features['standard:events']?.on('change', (p) => { if (me?.wallet === w && p.accounts && !p.accounts.some((a) => a.address === me.address)) leave(); });
  return become({ address: account.address, kind: 'wallet', name: w.name, wallet: w, sign: async (bytes, net) => {
    try { const [out] = await w.features[SIGN].signTransaction({ account, transaction: bytes, chain: `solana:${net}` }); return out.signedTransaction; } catch { throw new Problem('You cancelled it in your wallet.'); }
  } });
}
const useKey = (k) => { box.set(localStorage, 'craze-wallet', null); box.set(sessionStorage, 'craze-guest', bs58.encode(k.secretKey)); return become({ address: k.publicKey.toBase58(), kind: 'guest', name: 'Guest', secret: k, sign: async (bytes) => { const tx = Transaction.from(bytes); tx.partialSign(k); return tx.serialize({ requireAllSignatures: false }); } }); };
/** A new key. Show it to the person and make sure it is saved before calling `login` with it. */
export const newGuestKey = () => { const k = Keypair.generate(); return { address: k.publicKey.toBase58(), secret: bs58.encode(k.secretKey) }; };
export function login(secret) {
  let k; try { const t = secret.trim(); k = Keypair.fromSecretKey(t.startsWith('[') ? Uint8Array.from(JSON.parse(t)) : bs58.decode(t)); } catch { throw new Problem('That key is not right. Check that you copied all of it.'); }
  return useKey(k);
}
export const guestKey = () => (me?.kind === 'guest' ? bs58.encode(me.secret.secretKey) : null);
export function leave() { box.set(localStorage, 'craze-wallet', null); box.set(sessionStorage, 'craze-guest', null); become(null); }
/** Picks up where this tab left off. A guest key is kept only until the tab closes. */
export async function resume() {
  const g = box.get(sessionStorage, 'craze-guest'); if (g) try { return login(g); } catch { box.set(sessionStorage, 'craze-guest', null); }
  const name = box.get(localStorage, 'craze-wallet'); if (!name) return null;
  for (let i = 0; i < 10 && !wallets().some((w) => w.name === name); i++) await new Promise((r) => setTimeout(r, 150));
  try { return await connect(name, { silent: true }); } catch { return null; }
}

// ------------------------------------------------------------------ money
export async function api(path, body) {
  let r, d; try { r = await fetch(`${document.querySelector('meta[name="craze-api"]')?.content ?? ''}${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' }); d = await r.json(); } catch { throw new Problem('CRAZE’s server did not answer. Check your account before trying again.'); }
  if (!r.ok) throw Object.assign(new Problem(d.error || 'Something went wrong.'), { signature: d.signature }); return d;
}
const need = () => { if (!me) throw new Problem('Connect a wallet first.'); return new PublicKey(me.address); };
const b64 = (u) => { let s = ''; for (const x of u) s += String.fromCharCode(x); return btoa(s); };
/** Toly's program and the money on each network, written here so the server cannot point anybody at a different one. */
const PROGRAM = { devnet: '5rYy8EwXPZjxHpPHusQjEZdxzcWnKzL31UrW7jBHRKpC', mainnet: c.PERCOLATOR_MAINNET.toBase58() }, MINT = { devnet: 'AQFvkPbWB6aUXqJHfzjFpbzBiU4ntN5aJ7qjEo64tqgU', mainnet: c.USDC.toBase58() };
const pinned = (chain) => { const here = /^(localhost|127\.0\.0\.1)$/.test(globalThis.location?.hostname ?? ''); if (!(chain.cluster === chain.net && chain.program === PROGRAM[chain.net] && chain.mint === MINT[chain.net]) && !(chain.cluster === 'local' && here)) throw new Problem(`This is not Percolator on ${chain.net}, so nothing was signed.`); };
export const account = async (net) => { need(); const a = await api(`/api/${net}/account/${me.address}`); for (const k of ['wallet', 'capital', 'equity', 'free', 'maintenance']) a[k] = BigInt(a[k]); a.positions.forEach((p) => { for (const k of ['qty', 'size', 'unsettled']) p[k] = BigInt(p[k]); }); return a; };
/** The wallet signs first and the key of a new account after it, because a wallet may add to a transaction nobody else has signed. */
async function own(chain, build) {
  pinned(chain); const owner = need(), program = new PublicKey(chain.program), dex = new PublicKey(chain.dex), mint = new PublicKey(chain.mint), { blockhash, lastValidBlockHeight } = await api(`/api/${chain.net}/blockhash`);
  const { instructions, signers = [] } = await build(program, { dex, owner, mint, rent: BigInt(chain.rent.portfolio) }), tx = new Transaction({ feePayer: owner, blockhash, lastValidBlockHeight }).add(...instructions);
  let raw = await me.sign(new Uint8Array(tx.serialize({ requireAllSignatures: false })), chain.net); if (signers.length) { const t = Transaction.from(raw); t.partialSign(...signers); raw = t.serialize({ requireAllSignatures: false }); }
  return api(`/api/${chain.net}/relay`, { tx: b64(raw) });
}
export const deposit = (chain, amount, { exists, n }) => own(chain, (program, x) => c.depositUsdc(program, { ...x, amount, exists, n }));
export const withdraw = (chain, amount, { legs, n }) => own(chain, async (program, x) => ({ instructions: await c.withdrawUsdc(program, { ...x, amount, n, legs: legs.map((l) => ({ market: new PublicKey(l.market), marketId: BigInt(l.marketId) })) }) }));
/** Free test dollars. Signs only if the transaction does nothing but put them in this wallet. */
export async function claim(chain) {
  pinned(chain); const owner = need(), { tx: t, amount } = await api(`/api/${chain.net}/claim`, { owner: me.address }), raw = Uint8Array.from(atob(t), (x) => x.charCodeAt(0)), tx = Transaction.from(raw), purse = c.tokenAccountOf(owner, new PublicKey(chain.mint)), [open, make, ...rest] = tx.instructions;
  const right = tx.feePayer?.equals(owner) && !rest.length && open?.programId.equals(c.ATA_PROGRAM) && open.keys[1]?.pubkey.equals(purse) && make?.programId.equals(c.TOKEN_PROGRAM) && make.data[0] === 7 && make.keys[1]?.pubkey.equals(purse);
  if (!right) throw new Problem('That was not a transaction for free test dollars, so it was not signed.');
  return { ...await api(`/api/${chain.net}/relay`, { tx: b64(await me.sign(raw, chain.net)) }), amount: BigInt(amount) };
}
/** Asks for a price, checks that the transaction really is that one trade, then signs it. */
export async function trade(chain, { slug, side, notional = 0n, close = false, qty = 0n, seen, n = 0 }) {
  pinned(chain); const owner = need(), q = await api(`/api/${chain.net}/quote`, { owner: me.address, slug, side, close, notional: String(notional) }), raw = Uint8Array.from(atob(q.tx), (x) => x.charCodeAt(0)), tx = Transaction.from(raw);
  const program = new PublicKey(chain.program), got = c.readTrade(program, tx.instructions, { owner, portfolio: (await c.portfolioKey(program, new PublicKey(chain.dex), owner, n)).publicKey }), price = Number(got.price) / 1e6;
  const paid = c.notional(got.qty, got.price), wrong = !tx.feePayer?.equals(owner) || got.buys !== ((side === 'long') !== close) || got.market.toBase58() !== chain.markets[slug]?.key || (close ? got.qty !== qty : paid > notional + notional / 100n) || Math.abs(price / seen - 1) > 0.05;
  if (wrong) throw new Problem('The trade that came back is not the one you asked for, so it was not signed.');
  const r = await api(`/api/${chain.net}/fill`, { id: q.id, tx: b64(await me.sign(raw, chain.net)) });
  return { ...r, price, qty: got.qty, paid };
}
