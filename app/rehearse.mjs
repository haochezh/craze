// npm run rehearse            asks Solana mainnet whether it would accept a CRAZE exchange, and works out what one costs.
// Simulation only: no key is needed, nothing is signed, nothing is sent and nothing is spent.
import { createHash } from 'node:crypto';
import { Connection, Keypair, PublicKey, SystemProgram, Transaction } from '@solana/web3.js';
import * as c from 'craze-sdk';
import { GENESIS, plan } from './setup.mjs';
import { dollars } from './chain.mjs';
const SOL = 1_000_000_000n, USD = 1_000_000n, P = c.PERCOLATOR_MAINNET, connection = new Connection(process.env.RPC_URL || 'https://api.mainnet-beta.solana.com', 'confirmed');
const payer = new PublicKey(process.env.PAYER || '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'); // any funded address works, because a simulation is never signed
const show = (x) => `${(Number(x) / 1e9).toFixed(3)} SOL`, ok = (label, good, more = '') => { console.log(`${good ? 'ok  ' : 'FAIL'}  ${label}${more ? `  ${more}` : ''}`); if (!good) process.exitCode = 1; };

ok('this is mainnet', await connection.getGenesisHash() === GENESIS.mainnet);
const info = await connection.getAccountInfo(P), code = await connection.getAccountInfo(new PublicKey(info.data.subarray(4, 36)));
ok('Percolator’s code is exactly the published build', createHash('sha256').update(code.data.subarray(45, 45 + c.PERCOLATOR_BYTES)).digest('hex') === c.PERCOLATOR_SHA256);
ok('nobody can change it (upgrade key burned)', code.data[12] === 0);

const size = async (n) => BigInt(await connection.getMinimumBalanceForRentExemption(n)), rent = { dex: await size(c.SIZE.dex), market: await size(c.SIZE.market), portfolio: await size(c.SIZE.portfolio), token: await size(165) };
const [dex, market, portfolio] = Array.from({ length: 3 }, () => Keypair.generate().publicKey);
const make = (key, space, lamports, programId) => SystemProgram.createAccount({ fromPubkey: payer, newAccountPubkey: key, space, lamports: Number(lamports), programId });
const exchange = [make(dex, c.SIZE.dex, rent.dex, P), c.initDex(P, { dex, payer })];
const simulate = async (label, instructions) => {
  const wire = new Transaction({ feePayer: payer, recentBlockhash: '1'.repeat(32) }).add(...exchange, ...instructions).serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64');
  const { result, error } = await connection._rpcRequest('simulateTransaction', [wire, { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' }]);
  ok(label, result && !result.value.err, error ? error.message : result.value.err ? JSON.stringify(result.value.err) : `${result.value.unitsConsumed} compute units`);
};
await simulate('mainnet would create the exchange', []);
await simulate('mainnet would create a market', [make(market, c.SIZE.market, rent.market, P), c.createMarket(P, { dex, market, oracle: payer, feeRecipient: payer, insuranceAuth: payer, bufferAuth: payer, rentTo: payer })]);
const purse = c.tokenAccountOf(payer), holds = c.tokensIn((await connection.getAccountInfo(purse))?.data);
if (holds < 10n * USD) ok('the stand-in wallet has USDC to rehearse a deposit with', false, `${dollars(holds)}. Set PAYER to one that does`);
else await simulate('mainnet would take a $10 USDC deposit', [make(portfolio, c.SIZE.portfolio, rent.portfolio, P), c.initPortfolio(P, { dex, portfolio, owner: payer }), c.deposit(P, { dex, account: portfolio, authority: payer, token: purse, amount: 10n * USD })]);

console.log('\nWhat opening would cost (most of it stays yours as the house’s own balance):');
for (const [n, house, buffer, keeper, running] of [[1, 250n, 25n, 100n, 1n], [3, 500n, 50n, 250n, 2n], [12, 1000n, 100n, 500n, 5n]]) {
  const p = plan({ metas: Array(n), housePerMarket: house * USD, bufferPerMarket: buffer * USD, keeperStake: keeper * USD, running: running * SOL / 10n, rent });
  console.log(`  ${String(n).padStart(2)} market${n > 1 ? 's' : ' '}  ${dollars(p.usd)} of USDC (house ${dollars(p.house)}, buffer ${dollars(p.buffer)}, liquidator ${dollars(p.keeper)}) and ${show(p.sol)} (price updates ${show(p.running)}, account rent ${show(p.rents)})`);
}
