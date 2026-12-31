# craze-sdk

A small JavaScript client for USDC-margined perps on [Percolator](https://github.com/aeyakovenko/percolator-lean), the Solana engine by Anatoly Yakovenko. It powers [CRAZE](https://github.com/haochezh/craze).

> Experimental. The engine has had no independent audit. Try it on a test network first.

```bash
npm install https://github.com/haochezh/craze/releases/download/v0.4.0/craze-sdk-0.4.0.tgz @solana/web3.js
```

## Deposit USDC

```js
import { Connection, PublicKey, Transaction } from '@solana/web3.js';
import { PERCOLATOR_MAINNET as program, SIZE, depositUsdc, findPortfolio, parsePortfolio } from 'craze-sdk';

const connection = new Connection(process.env.RPC_URL);
const dex = new PublicKey('…');    // the exchange you are using
const owner = new PublicKey('…');  // the wallet, which needs USDC and a little SOL for fees

const read = async (address) => (await connection.getAccountInfo(address))?.data ?? null;
const { key, n, exists } = await findPortfolio(program, dex, owner, read);
const rent = BigInt(await connection.getMinimumBalanceForRentExemption(SIZE.portfolio));

const { instructions, signers } = await depositUsdc(program, { dex, owner, amount: 100_000_000n, exists, n, rent }); // $100
const tx = new Transaction().add(...instructions);
// Sign tx with the wallet, then with `signers` (only a new account has any), and send it. Then:
const { capital, legs } = parsePortfolio(await read(key));
```

`withdrawUsdc(program, { dex, owner, amount, legs, n })` returns the instructions for the way back. Only the wallet signs.

## What's inside

| For | Functions |
|---|---|
| Traders | `depositUsdc`, `withdrawUsdc`, `findPortfolio`, `portfolioKey`, `readTrade` |
| Trading | `trade`, `tradeWithHouse`, `refresh` |
| Liquidating | `takeOver`, `closeBankrupt`, `clearPosition` |
| Tokens | `tokenAccountOf`, `openTokenAccount`, `sendTokens`, `mintTokens`, `tokensIn` |
| Running markets | `initDex`, `createMarket`, `marketProblem`, `updateOracle`, `stepToward`, `claimFees` |
| Safety money | `depositInsurance`, `withdrawInsurance`, `depositBuffer`, `withdrawBuffer` |
| Leaving a stopped market | `startWindDown`, `clearPosition`, `resolveMarket`, `claimResolved` |
| Reading accounts | `parseDex`, `parseMarket`, `parsePortfolio`, `contracts`, `equity`, `unsettled`, `notional` |
| Errors | `explain` turns an engine error code into a sentence |

**Units.** Money is in millionths of a dollar, as USDC counts it, and always a `BigInt`: `1_000_000n` is $1. Prices and sizes have six decimals too, so a score of 66 is `66_000_000n`. `notional = qty × price ÷ 1,000,000`.

**Other money.** Every function that moves money uses USDC unless you pass another `mint`. An issuer can freeze USDC, so `initDex` sets `allowFreeze`, which the engine asks for with a token like that. The engine refuses wrapped SOL.

**Check before you sign.** If a server hands you a trade, `readTrade` tells you exactly what it does, and throws if it does anything else.

## Tests

The test suite runs against the exact program deployed on Solana mainnet at `5wKJyhyfQg7gWXkk6s8pMCCLBAFwzXJgsDNozaDDsGcp`, inside a local simulator. See [`test/`](https://github.com/haochezh/craze/tree/main/sdk/test).

## Licence

Apache 2.0. See [NOTICE](NOTICE) for credits. The Percolator authors are not involved in this package and have not endorsed it.
