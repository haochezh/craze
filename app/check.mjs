// npm run check -- <signature>              recalculates the score behind a fill, a liquidation or a price update
// npm run check -- trending 2027-01-01T12:00:00Z   or one market's score at a time
// The server is only asked for the saved record. Everything it says is worked out again here and compared with Solana.
import { checkScore, checkTransaction } from './proof.mjs';
const net = process.env.NET || 'devnet', api = process.env.API || 'https://craze-api-production.up.railway.app', rpc = process.env.RPC_URL || `https://api.${net === 'mainnet' ? 'mainnet-beta' : 'devnet'}.solana.com`, [what, time] = process.argv.slice(2);
if (!what) { console.log('Give a transaction signature, or a market and a time.'); process.exit(1); }
const chain = (await (await fetch(`${api}/api/metas`)).json()).chains[net], t = time ? null : await checkTransaction({ api, rpc, net, chain, signature: what }), s = t?.score ?? await checkScore({ api, rpc, net, chain, slug: what, at: Date.parse(time) });
const ok = (good, text) => console.log(`${good ? 'ok  ' : 'FAIL'}  ${text}`), all = [[s.same, `score worked out from ${s.record.coins.length} coins${s.record.coins[0]?.[4] == null ? '' : ' and their wallet counts'}: ${s.maths.score}, saved: ${s.record.score}`], [s.sealed && s.onChain, `its fingerprint ${s.head} is on Solana in ${s.signature}`]];
if (t) { console.log(`${t.kind} on ${t.slug}, ${new Date(t.time).toISOString()}`); all.push([t.carried, 'the transaction points to this record']); if (t.kind !== 'price') all.push([t.mark != null, `on-chain price ${t.mark}, ${t.markSignature ? `set in ${t.markSignature}` : 'as the trade says; the update that set it was not found'}`]); if (t.kind === 'trade' && t.want != null) all.push([t.fair, `filled at ${t.price}, our rule gives ${t.want}`]); }
all.forEach((x) => ok(...x)); process.exit(all.every((x) => x[0]) ? 0 : 1);
