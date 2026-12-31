// npm run fidelity                                   checks that what the site says is what the chain says
// npm run fidelity -- --api https://… --trade        also opens and closes a small trade on devnet through the site's own code
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } from '@solana/web3.js';
import bs58 from 'bs58';
import * as c from 'craze-sdk';
import { GENESIS, PROGRAM, loadKeys, verifyProgram } from './setup.mjs';
import { freshLiq } from './site/trade.js';
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? d : process.argv[i + 1]; }, API = arg('api', 'http://localhost:8101'), wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0; const ok = (label, good, more = '') => { if (!good) bad++; console.log(`${good ? 'ok  ' : 'FAIL'}  ${label}${more === '' ? '' : `  ${more}`}`); }, near = (a, b, by) => Math.abs(Number(a) - Number(b)) <= by;
const get = async (path) => { const r = await fetch(API + path); if (!r.ok) throw new Error(`${path}: ${(await r.json()).error}`); return r.json(); };
globalThis.location = new URL(API); globalThis.document = { querySelector: () => ({ content: API }) }; // wallet.js runs here exactly as it does in the page
const w = await import('./client/wallet.js'), d = await get('/api/metas');
ok('scores are fresh', d.now - d.updated < 6e4, `${Math.round((d.now - d.updated) / 1e3)}s old`);

for (const net of arg('net', 'devnet,mainnet').split(',')) {
  const x = d.chains?.[net]; console.log(`\n${net.toUpperCase()}`);
  if (!x) { ok('open', false, 'no exchange on this network yet'); continue; }
  const local = x.cluster === 'local'; if (local) console.log('      a simulator, so there is no public chain to compare with');
  ok('running, prices up to date', x.healthy, `${Object.keys(x.markets).length} markets`);
  const lag = Object.entries(x.markets).filter(([, m]) => m.status === 'active').map(([s, m]) => { const q = d.metas.find((z) => z.slug === s); return q?.open && q.score >= 1 ? [s, Math.abs(m.price - q.score)] : null; }).filter(Boolean).sort((a, b) => b[1] - a[1]);
  ok('on-chain prices follow the scores', lag.every((l) => l[1] < 3), lag[0] ? `furthest apart: ${lag[0][0]} by ${lag[0][1].toFixed(3)} points` : '');
  let rpc = null;
  if (!local) {
    rpc = new Connection(process.env[`RPC_URL_${net.toUpperCase()}`] || `https://api.${net === 'mainnet' ? 'mainnet-beta' : 'devnet'}.solana.com`, 'confirmed');
    try { await verifyProgram(rpc, net); ok('right chain, toly’s exact program, upgrade key burned', x.program === PROGRAM[net]); } catch (e) { ok('right chain, toly’s exact program, upgrade key burned', false, e.message); }
    const D = c.parseDex((await rpc.getAccountInfo(new PublicKey(x.dex))).data); ok('every lamport in the vault is accounted for', D.capital + D.insurance + D.residual + D.rewards + D.buffer === D.vaultBalance, `${Number(D.vaultBalance) / 1e9} SOL`);
    const list = Object.entries(x.markets), infos = await rpc.getMultipleAccountsInfo(list.map(([, m]) => new PublicKey(m.key)));
    ok('every market belongs to Percolator', infos.every((i) => i?.owner.toBase58() === PROGRAM[net]));
    const off = list.map(([s, m], i) => [s, Math.abs(Number(c.parseMarket(infos[i].data).price) / 1e6 - m.price)]).sort((a, b) => b[1] - a[1])[0]; ok('the site shows the price that is on the chain', off[1] < 1, `largest gap ${off[1].toFixed(4)}`); // read a moment apart, so it may have moved a step
  }
  if (!process.argv.includes('--trade') || (net === 'mainnet' && !local)) { console.log('      no trade was made'); continue; } // this script never spends real SOL

  const k = Keypair.generate(), secret = bs58.encode(k.secretKey), house = local ? null : (await loadKeys(fileURLToPath(new URL(`../.keys/${net}`, import.meta.url)))).house;
  if (house) await sendAndConfirmTransaction(rpc, new Transaction().add(SystemProgram.transfer({ fromPubkey: house.publicKey, toPubkey: k.publicKey, lamports: 60_000_000 })), [house], { commitment: 'confirmed' });
  w.login(secret); const see = () => w.account(net), start = await see(), put = 40_000_000n; ok('a new account starts empty', !start.exists && start.wallet > 0, `${start.wallet / 1e9} SOL in the wallet`);
  await w.deposit(x, put, false); let a = await see(); ok('the deposit arrives in full', a.capital === put && a.free === put);
  for (const side of ['long', 'short']) {
    const now = await get('/api/metas'), m = now.metas.find((q) => q.open && q.score > 10 && now.chains[net].markets[q.slug]?.status === 'active'), before = a.equity, guess = freshLiq(side, m.score, Number(before) / 1e9, 5);
    const t = await w.trade(now.chains[net], { slug: m.slug, side, notional: before * 5n, seen: m.score }), was = now.chains[net].markets[m.slug].price; a = await see(); const p = a.positions[0], fee = (c.notional(t.qty, BigInt(Math.round(was * 1e6))) + 999n) / 1000n, slack = p.price === was ? 5 : 1500; // Percolator charges its fee on the on-chain price, so a price step during the trade shifts it a little
    ok(`${side} opens on ${m.slug}`, a.positions.length === 1 && p.side === side && p.qty === t.qty, `from ${t.price.toFixed(3)}, score ${m.score.toFixed(3)}`);
    const dir = side === 'long' ? 1 : -1, made = (at) => Number(t.qty) * (at - t.price) * dir;
    ok('account value = deposit − 0.10% fee ± the move', near(a.equity, Number(before - fee) + made(p.price), slack), `off by ${Math.abs(Number(a.equity) - Number(before - fee) - made(p.price)).toFixed(0)} lamports`);
    ok('the liquidation score on the ticket is the chain’s', near(guess, p.liquidation, .35), `${guess.toFixed(2)} and ${p.liquidation.toFixed(2)}`);
    await wait(local ? 12_000 : 15_000); const s = (await get('/api/metas')), seen = s.metas.find((q) => q.slug === m.slug).score;
    const z = await w.trade(s.chains[net], { slug: m.slug, side, close: true, qty: t.qty, seen }); a = await see();
    ok(`${side} closes flat`, a.positions.length === 0, `at ${z.price.toFixed(3)}`); ok('the result is exactly quantity × move − fee', near(a.capital, Number(before - fee) + made(z.price), slack), `off by ${Math.abs(Number(a.capital) - Number(before - fee) - made(z.price)).toFixed(0)} lamports, result ${Number(a.capital - before) / 1e9} SOL`);
  }
  await w.withdraw(x, a.free, a.positions); const end = await see(); ok('everything can be withdrawn', end.capital === 0n && end.wallet > start.wallet - 8_000_000, `${end.wallet / 1e9} SOL back in the wallet`);
  if (house) await sendAndConfirmTransaction(rpc, new Transaction({ feePayer: house.publicKey }).add(SystemProgram.transfer({ fromPubkey: k.publicKey, toPubkey: house.publicKey, lamports: end.wallet })), [house, k], { commitment: 'confirmed' });
  w.leave();
}
console.log(bad ? `\n${bad} checks failed` : '\nEverything matches'); process.exit(bad ? 1 : 0);
