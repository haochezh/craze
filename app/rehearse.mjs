// npm run rehearse            asks Solana mainnet whether it would accept a CRAZE exchange, and works out what one costs.
// Simulation only: no key is needed, nothing is signed, nothing is sent and nothing is spent.
import { createHash } from 'node:crypto';
import { Connection, Keypair, PublicKey, SystemProgram, Transaction } from '@solana/web3.js';
import * as c from 'craze-sdk';
import { GENESIS, plan } from './setup.mjs';
const SOL = 1_000_000_000n, P = c.PERCOLATOR_MAINNET, connection = new Connection(process.env.RPC_URL || 'https://api.mainnet-beta.solana.com', 'confirmed');
const payer = new PublicKey(process.env.PAYER || '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'); // any funded address works, because a simulation is never signed
const show = (x) => `${(Number(x) / 1e9).toFixed(3)} SOL`, ok = (label, good, more = '') => { console.log(`${good ? 'ok  ' : 'FAIL'}  ${label}${more ? `  ${more}` : ''}`); if (!good) process.exitCode = 1; };

ok('this is mainnet', await connection.getGenesisHash() === GENESIS.mainnet);
const info = await connection.getAccountInfo(P), code = await connection.getAccountInfo(new PublicKey(info.data.subarray(4, 36)));
ok('Percolator’s code is exactly the published build', createHash('sha256').update(code.data.subarray(45, 45 + 113664)).digest('hex') === c.PERCOLATOR_SHA256);
ok('nobody can change it (upgrade key burned)', code.data[12] === 0);

const size = async (n) => BigInt(await connection.getMinimumBalanceForRentExemption(n)), rent = { dex: await size(c.SIZE.dex), market: await size(c.SIZE.market), portfolio: await size(c.SIZE.portfolio), token: await size(165) };
const [dex, market, portfolio, cash] = Array.from({ length: 4 }, () => Keypair.generate().publicKey);
const make = (key, space, lamports, programId) => SystemProgram.createAccount({ fromPubkey: payer, newAccountPubkey: key, space, lamports: Number(lamports), programId });
const exchange = [make(dex, c.SIZE.dex, rent.dex, P), c.initDex(P, { dex, payer })];
const simulate = async (label, instructions) => {
  const wire = new Transaction({ feePayer: payer, recentBlockhash: '1'.repeat(32) }).add(...exchange, ...instructions).serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64');
  const { result, error } = await connection._rpcRequest('simulateTransaction', [wire, { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' }]);
  ok(label, result && !result.value.err, error ? error.message : result.value.err ? JSON.stringify(result.value.err) : `${result.value.unitsConsumed} compute units`);
};
await simulate('mainnet would create the exchange', []);
await simulate('mainnet would create a market', [make(market, c.SIZE.market, rent.market, P), c.createMarket(P, { dex, market, oracle: payer, feeRecipient: payer, insuranceAuth: payer, bufferAuth: payer, initPrice: 60_000_000n })]);
await simulate('mainnet would take a 0.1 SOL deposit', [make(portfolio, c.SIZE.portfolio, rent.portfolio, P), c.initPortfolio(P, { dex, portfolio, owner: payer }), make(cash, 165, rent.token + SOL / 10n, c.TOKEN_PROGRAM), c.initToken(cash, payer, c.WSOL),
  c.deposit(P, { dex, account: portfolio, authority: payer, token: cash, amount: SOL / 10n }), c.closeToken(cash, payer)]);

console.log('\nWhat opening would cost (most of it stays yours as the house’s own balance):');
for (const [n, house, buffer, keeper, running] of [[1, 5n, 1n, 2n, 1n], [3, 10n, 1n, 5n, 2n], [12, 20n, 2n, 10n, 5n]]) {
  const p = plan({ metas: Array(n), housePerMarket: house * SOL / 10n, bufferPerMarket: buffer * SOL / 10n, keeperStake: keeper * SOL / 10n, running: running * SOL / 10n, rent });
  console.log(`  ${String(n).padStart(2)} market${n > 1 ? 's' : ' '}  ${show(p.total)}  (house ${show(p.house)}, buffer ${show(p.buffer)}, liquidator ${show(p.keeper)}, price updates ${show(p.running)} ×2, account rent ${show(p.rents)})`);
}
