# craze-sdk

A small JavaScript client for SOL-margined perps on [Percolator](https://github.com/aeyakovenko/percolator-lean), the Solana engine by Anatoly Yakovenko. It powers [CRAZE](https://github.com/haochezh/craze).

> Experimental. The engine has had no independent audit. Try it on a test network first.

```bash
npm install https://github.com/haochezh/craze/releases/download/v0.2.0/craze-sdk-0.2.0.tgz @solana/web3.js
```

## Deposit SOL

```js
import { Connection, PublicKey, Transaction } from '@solana/web3.js';
import { PERCOLATOR_MAINNET as program, SIZE, depositSol, parsePortfolio, portfolioOf } from 'craze-sdk';

const connection = new Connection(process.env.RPC_URL);
const dex = new PublicKey('…');    // the exchange you are using
const owner = new PublicKey('…');  // the wallet

const account = await portfolioOf(program, dex, owner); // the same address every time
const exists = Boolean(await connection.getAccountInfo(account));
const rentFor = async (size) => BigInt(await connection.getMinimumBalanceForRentExemption(size));
const rent = { token: await rentFor(165), portfolio: await rentFor(SIZE.portfolio) };

const tx = new Transaction().add(
  ...await depositSol(program, { dex, owner, lamports: 1_000_000_000n, exists, rent }),
);
// Sign tx with the wallet and send it, then:
const { capital, legs } = parsePortfolio((await connection.getAccountInfo(account)).data);
```

## What's inside

| For | Functions |
|---|---|
| Traders | `depositSol`, `withdrawSol`, `portfolioOf`, `readTrade` |
| Trading | `trade`, `tradeWithHouse`, `liquidate`, `refreshLeg`, `MODE` |
| Running markets | `initDex`, `createMarket`, `marketProblem`, `updateOracle`, `stepToward`, `claimFees` |
| Safety money | `depositInsurance`, `withdrawInsurance`, `depositBuffer`, `withdrawBuffer` |
| Leaving a stopped market | `startWindDown`, `closeAtFrozenPrice`, `resolveMarket`, `claimResolved` |
| Reading accounts | `parseDex`, `parseMarket`, `parsePortfolio`, `equity`, `unsettled`, `notional` |
| Errors | `explain` turns an engine error code into a sentence |

**Units.** Money is in lamports, as `BigInt`. Prices and sizes have six decimals, so a score of 66 is `66_000_000n`. `notional = qty × price ÷ 1,000,000`.

**Check before you sign.** If a server hands you a trade, `readTrade` tells you exactly what it does, and throws if it does anything else.

## Tests

The test suite runs against the exact program deployed on Solana mainnet at `Bh8chd8WmkQGomijCPxnya6zzdzSVQYDD2xpNnjpqu65`, inside a local simulator. See [`test/`](https://github.com/haochezh/craze/tree/main/sdk/test).

## Licence

Apache 2.0. See [NOTICE](NOTICE) for credits. The Percolator authors are not involved in this package and have not endorsed it.
