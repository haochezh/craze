// npm run setup -- --cluster devnet            shows the plan and what it costs
// npm run setup -- --cluster devnet --go       does it
import { Connection, Transaction, ComputeBudgetProgram } from '@solana/web3.js';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { SIZE, PERCOLATOR_SHA256 } from 'craze-sdk';
import { PublicKey } from '@solana/web3.js';
import { Feed, readJson } from './feed.mjs';
import { setup, plan, loadKeys, GENESIS, PROGRAM } from './setup.mjs';
const root = fileURLToPath(new URL('..', import.meta.url)), arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? d : process.argv[i + 1]; }, has = (n) => process.argv.includes(`--${n}`);
const cluster = arg('cluster', 'devnet'), sol = (n, d) => BigInt(Math.round(Number(arg(n, d)) * 1e9)), show = (x) => `${(Number(x) / 1e9).toFixed(4)} SOL`;
if (!GENESIS[cluster]) throw new Error('--cluster must be devnet or mainnet');
const connection = new Connection(process.env.RPC_URL || `https://api.${cluster === 'mainnet' ? 'mainnet-beta' : 'devnet'}.solana.com`, 'confirmed');
if (await connection.getGenesisHash() !== GENESIS[cluster]) throw new Error(`RPC_URL is not ${cluster}`);

// Never put money into a program whose code is not exactly toly's published build.
const info = await connection.getAccountInfo(new PublicKey(PROGRAM[cluster])), code = await connection.getAccountInfo(new PublicKey(info.data.subarray(4, 36))), LEN = 113664;
if (createHash('sha256').update(code.data.subarray(45, 45 + LEN)).digest('hex') !== PERCOLATOR_SHA256) throw new Error('the program on this network does not match the published Percolator build');
console.log(`Percolator ${PROGRAM[cluster]} on ${cluster}: code matches, upgrade key ${code.data[12] === 0 ? 'burned' : 'STILL ACTIVE'}`);
if (cluster === 'mainnet' && code.data[12] !== 0) throw new Error('refusing to use an upgradeable program on mainnet');

const feed = await new Feed(process.env.HISTORY || `${root}app/data/history.json`).load(); await feed.update();
const file = `${root}app/deployments/${cluster}.json`, had = (await readJson(file, { markets: [] })).markets.map((m) => m.slug), want = arg('metas')?.split(',');
const open = feed.list().filter((m) => feed.isOpen(m)), metas = open.filter((m) => (want ? want.includes(m.slug) : had.includes(m.slug) || !had.length)).slice(0, Number(arg('count', 12)));
const keys = await loadKeys(`${root}.keys/${cluster}`, { create: true });
const opts = { metas, housePerMarket: sol('house', cluster === 'devnet' ? 0.15 : 2), bufferPerMarket: sol('buffer', cluster === 'devnet' ? 0.01 : 0.2), keeperStake: sol('keeper', cluster === 'devnet' ? 0.1 : 1), running: sol('running', cluster === 'devnet' ? 0.05 : 0.5) };
const size = async (n) => BigInt(await connection.getMinimumBalanceForRentExemption(n)), cost = plan({ ...opts, rent: { dex: await size(SIZE.dex), market: await size(SIZE.market), portfolio: await size(SIZE.portfolio), token: await size(165) } });
const balance = BigInt(await connection.getBalance(keys.house.publicKey));
console.log(`Markets: ${metas.map((m) => `${m.slug} ${m.score.toFixed(1)}`).join(', ')}`);
console.log(`House pool ${show(cost.house)} · safety buffer ${show(cost.buffer)} · liquidator ${show(cost.keeper)} · price updates ${show(cost.running)} · account rent ${show(cost.rents)}`);
console.log(`Needs ${show(cost.total)} in ${keys.house.publicKey.toBase58()}, which holds ${show(balance)}`);
if (!has('go')) { console.log('Nothing was sent. Add --go to do it.'); process.exit(0); }
if (cluster === 'mainnet' && !has('real-sol')) throw new Error('This spends real SOL. Add --real-sol as well if you mean it.');
const send = async (ixs, signers) => {
  for (let tryNo = 1; ; tryNo++) {
    const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 20000 }), ...ixs), latest = await connection.getLatestBlockhash('confirmed');
    tx.feePayer = signers[0].publicKey; tx.recentBlockhash = latest.blockhash; tx.sign(...signers);
    const sig = await connection.sendRawTransaction(tx.serialize(), { preflightCommitment: 'confirmed' });
    try { const r = await connection.confirmTransaction({ signature: sig, ...latest }, 'confirmed'); if (r.value.err) throw new Error(JSON.stringify(r.value.err)); console.log('  ', sig); return; }
    catch (e) { if (tryNo >= 3 || !/expired|block height/i.test(e.message)) throw e; }
  }
};
await setup({ connection, send, keys, cluster, program: PROGRAM[cluster], file, log: (...a) => console.log(...a), ...opts });
console.log('Ready. Start the site with npm start.'); process.exit(0);
