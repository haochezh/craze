// npm run fidelity                                   checks that what the site says is what the chain says
// npm run fidelity -- --api https://… --trade        also opens and closes a small trade on devnet through the site's own code
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } from '@solana/web3.js';
import bs58 from 'bs58';
import * as c from 'craze-sdk';
import { MINT, PROGRAM, loadKeys, verifyProgram } from './setup.mjs';
import { freshLiq } from './site/trade.js';
import { checkTransaction } from './proof.mjs';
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
    const P = new PublicKey(PROGRAM[net]), D = c.parseDex((await rpc.getAccountInfo(new PublicKey(x.dex))).data); ok('the money is the right token', D.mint.toBase58() === MINT[net] && x.mint === MINT[net], net === 'mainnet' ? 'USDC' : 'test dollars');
    // Everything is read in one go, so a trade in between cannot make the two sides differ.
    const of = (size, offset) => rpc.getProgramAccounts(P, { commitment: 'confirmed', filters: [{ dataSize: size }, { memcmp: { offset, bytes: x.dex } }], dataSlice: { offset: 0, length: 0 } }), [ps, ms] = [await of(c.SIZE.portfolio, 8), await of(c.SIZE.market, 16)], infos0 = (await rpc.getMultipleAccountsInfo([D.vault, ...ps.map((q) => q.pubkey), ...ms.map((q) => q.pubkey)].slice(0, 100))).filter(Boolean);
    const books = c.onTheBooks(infos0.slice(1).filter((i) => i.data.length === c.SIZE.portfolio).map((i) => c.parsePortfolio(i.data)), infos0.slice(1).filter((i) => i.data.length === c.SIZE.market).map((i) => c.parseMarket(i.data))), vault = c.tokensIn(infos0[0].data);
    ok('the vault holds every dollar on the books', vault >= books && vault - books < 1_000_000n, `$${(Number(vault) / 1e6).toFixed(2)}, $${(Number(vault - books) / 1e6).toFixed(6)} spare`); // spare is dust from rounding, or a gift
    const list = Object.entries(x.markets), infos = await rpc.getMultipleAccountsInfo(list.map(([, m]) => new PublicKey(m.key)));
    ok('every market belongs to Percolator', infos.every((i) => i?.owner.toBase58() === PROGRAM[net]));
    const off = list.map(([s, m], i) => [s, Math.abs(Number(c.parseMarket(infos[i].data).price) / 1e6 - m.price)]).sort((a, b) => b[1] - a[1])[0]; ok('the site shows the price that is on the chain', off[1] < 1, `largest gap ${off[1].toFixed(4)}`); // read a moment apart, so it may have moved a step
  }
  if (!process.argv.includes('--trade') || (net === 'mainnet' && !local)) { console.log('      no trade was made'); continue; } // this script never spends real money

  const k = Keypair.generate(), secret = bs58.encode(k.secretKey), house = local ? null : (await loadKeys(fileURLToPath(new URL(`../.keys/${net}`, import.meta.url)))).keeper;
  if (house) await sendAndConfirmTransaction(rpc, new Transaction().add(SystemProgram.transfer({ fromPubkey: house.publicKey, toPubkey: k.publicKey, lamports: 8_000_000 })), [house], { commitment: 'confirmed' });
  // Everything about a fill is worked out again from its signature: the score, its fingerprint and our price rule.
  const proven = async (what, signature) => { try { const r = await checkTransaction({ api: API, rpc: local ? `${API}/api/${net}/rpc` : rpc.rpcEndpoint, net, chain: x, signature }); ok(`${what} can be recalculated from its signature`, r.carried && r.score.same && r.score.sealed && r.score.onChain && r.fair, `score ${r.score.maths.score.toFixed(6)} from ${r.score.record.coins.length} coins`); } catch (e) { ok(`${what} can be recalculated from its signature`, false, e.message); } };
  w.login(secret); const see = () => w.account(net), start = await see(), put = 400_000_000n; ok('a new account starts empty', !start.exists && start.wallet === 0n && start.sol > 0, `${start.sol / 1e9} SOL for fees`);
  await w.claim(x); let a = await see(); const given = a.wallet; ok('the free test dollars arrive', given === 1_000_000_000n);
  await w.deposit(x, put, a); a = await see(); ok('the deposit arrives in full', a.capital === put && a.free === put && a.wallet === given - put);
  for (const side of ['long', 'short']) {
    const now = await get('/api/metas'), m = now.metas.find((q) => q.open && q.score > 10 && now.chains[net].markets[q.slug]?.status === 'active'), before = a.equity, guess = freshLiq(side, m.score, Number(before) / 1e6, 5);
    const t = await w.trade(now.chains[net], { slug: m.slug, side, notional: before * 5n, seen: m.score }), was = now.chains[net].markets[m.slug].price; a = await see(); const p = a.positions[0], fee = (c.notional(t.qty, BigInt(Math.round(was * 1e6))) + 999n) / 1000n, slack = p.price === was ? 5 : 15_000; // Percolator charges its fee on the on-chain price, so a price step during the trade shifts it a little
    ok(`${side} opens on ${m.slug}`, a.positions.length === 1 && p.side === side && p.qty === t.qty, `from ${t.price.toFixed(3)}, score ${m.score.toFixed(3)}`);
    await proven(`the ${side}`, t.signature); const dir = side === 'long' ? 1 : -1, made = (at) => Number(t.qty) * (at - t.price) * dir;
    ok('account value = deposit − 0.10% fee ± the move', near(a.equity, Number(before - fee) + made(p.price), slack), `off by ${Math.abs(Number(a.equity) - Number(before - fee) - made(p.price)).toFixed(0)} millionths of a dollar`);
    ok('the liquidation score on the ticket is the chain’s', near(guess, p.liquidation, .35), `${guess.toFixed(2)} and ${p.liquidation.toFixed(2)}`);
    await wait(local ? 12_000 : 15_000); const s = (await get('/api/metas')), seen = s.metas.find((q) => q.slug === m.slug).score;
    const z = await w.trade(s.chains[net], { slug: m.slug, side, close: true, qty: t.qty, seen }); a = await see();
    await proven('its close', z.signature); ok(`${side} closes flat`, a.positions.length === 0, `at ${z.price.toFixed(3)}`); ok('the result is exactly quantity × move − fee', near(a.capital, Number(before - fee) + made(z.price), slack), `off by ${Math.abs(Number(a.capital) - Number(before - fee) - made(z.price)).toFixed(0)} millionths of a dollar, result $${(Number(a.capital - before) / 1e6).toFixed(2)}`);
  }
  const left = a.capital; ok('all of it is free again', a.free === left); await w.withdraw(x, a.free, a); const end = await see(); ok('everything can be withdrawn', end.capital === 0n && end.wallet === given - put + left, `$${(Number(end.wallet) / 1e6).toFixed(2)} back in the wallet`);
  if (house) await sendAndConfirmTransaction(rpc, new Transaction({ feePayer: house.publicKey }).add(SystemProgram.transfer({ fromPubkey: k.publicKey, toPubkey: house.publicKey, lamports: end.sol })), [house, k], { commitment: 'confirmed' });
  w.leave();
}
console.log(bad ? `\n${bad} checks failed` : '\nEverything matches'); process.exit(bad ? 1 : 0);
