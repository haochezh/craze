// npm run setup -- --cluster devnet            shows the plan and what it costs
// npm run setup -- --cluster devnet --go       does it
import { Connection, Transaction, ComputeBudgetProgram } from '@solana/web3.js';
import bs58 from 'bs58';
import { fileURLToPath } from 'node:url';
import { SIZE } from 'craze-sdk';
import { Feed, readJson } from './feed.mjs';
import { setup, plan, loadKeys, verifyProgram, GENESIS, PROGRAM } from './setup.mjs';
const root = fileURLToPath(new URL('..', import.meta.url)), arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? d : process.argv[i + 1]; }, has = (n) => process.argv.includes(`--${n}`);
const cluster = arg('cluster', 'devnet'), sol = (n, d) => BigInt(Math.round(Number(arg(n, d)) * 1e9)), show = (x) => `${(Number(x) / 1e9).toFixed(4)} SOL`;
if (!GENESIS[cluster]) throw new Error('--cluster must be devnet or mainnet');
const connection = new Connection(process.env.RPC_URL || `https://api.${cluster === 'mainnet' ? 'mainnet-beta' : 'devnet'}.solana.com`, 'confirmed');

// Never put money into a program whose code is not exactly toly's published build.
await verifyProgram(connection, cluster);
console.log(`Percolator ${PROGRAM[cluster]} on ${cluster}: code matches, upgrade key burned`);

const feed = await new Feed(process.env.HISTORY || `${root}app/data/history.json`).load(); await feed.update();
const file = `${root}app/deployments/${cluster}.json`, had = (await readJson(file, { markets: [] })).markets.map((m) => m.slug), want = arg('metas')?.split(',');
const open = feed.list().filter((m) => feed.isOpen(m)), metas = open.filter((m) => (want ? want.includes(m.slug) : had.includes(m.slug) || !had.length)).slice(0, Number(arg('count', 12)));
const keys = await loadKeys(`${root}.keys/${cluster}`, { create: true });
const opts = { metas, housePerMarket: sol('house', cluster === 'devnet' ? 0.15 : 2), bufferPerMarket: sol('buffer', cluster === 'devnet' ? 0.01 : 0.2), keeperStake: sol('keeper', cluster === 'devnet' ? 0.1 : 1), running: sol('running', 0.5) };
const size = async (n) => BigInt(await connection.getMinimumBalanceForRentExemption(n)), cost = plan({ ...opts, rent: { dex: await size(SIZE.dex), market: await size(SIZE.market), portfolio: await size(SIZE.portfolio), token: await size(165) } });
const balance = BigInt(await connection.getBalance(keys.house.publicKey));
console.log(`Markets: ${metas.map((m) => `${m.slug} ${m.score.toFixed(1)}`).join(', ')}`);
console.log(`House pool ${show(cost.house)} · safety buffer ${show(cost.buffer)} · liquidator ${show(cost.keeper)} · price updates ${show(cost.running)} · account rent ${show(cost.rents)}`);
console.log(`Needs ${show(cost.total)} in ${keys.house.publicKey.toBase58()}, which holds ${show(balance)}`);
if (!has('go')) { console.log('Nothing was sent. Add --go to do it.'); process.exit(0); }
if (cluster === 'mainnet' && !has('real-sol')) throw new Error('This spends real SOL. Add --real-sol as well if you mean it.');
const pause = (ms) => new Promise((r) => setTimeout(r, ms)), calm = async (f) => { for (let n = 0; ; n++) try { return await f(); } catch (e) { if (n >= 8 || !/429|fetch failed|timeout/i.test(e.message)) throw e; await pause(4000); } }; // public connections limit how fast we may ask
const send = async (ixs, signers) => {
  for (let tryNo = 1; ; tryNo++) {
    const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 20000 }), ...ixs), latest = await calm(() => connection.getLatestBlockhash('confirmed'));
    tx.feePayer = signers[0].publicKey; tx.recentBlockhash = latest.blockhash; tx.sign(...signers); const raw = tx.serialize();
    const sig = await calm(() => connection.sendRawTransaction(raw, { preflightCommitment: 'confirmed' }).catch((e) => { if (/already been processed/i.test(e.message)) return bs58.encode(tx.signature); throw e; }));
    // Paid again only once Solana can no longer accept the first one, so nothing is ever paid twice.
    for (let gone = false; ; ) {
      await pause(1500); const s = (await calm(() => connection.getSignatureStatuses([sig]))).value[0];
      if (s?.err) throw new Error(JSON.stringify(s.err)); if (s && s.confirmationStatus !== 'processed') { console.log('  ', sig); return; }
      if (gone) break; gone = await calm(() => connection.getBlockHeight('confirmed')) > latest.lastValidBlockHeight;
    }
    if (tryNo >= 3) throw new Error('Solana did not confirm a transaction. Run this again to carry on.');
  }
};
await setup({ connection, send, keys, cluster, program: PROGRAM[cluster], file, log: (...a) => console.log(...a), ...opts });
console.log('Ready. Start the site with npm start.'); process.exit(0);
