<div align="center">

<img src="../brand/avatar.png" width="84" alt="CRAZE logo">

# CRAZE

**Go long or short on pump.fun metas, priced by real trading volume.**<br>
Built on [Percolator](https://github.com/aeyakovenko/percolator-lean), the open-source Solana perps engine by Anatoly Yakovenko (toly).

[![Tests](https://github.com/haochezh/craze/actions/workflows/craze.yml/badge.svg)](https://github.com/haochezh/craze/actions/workflows/craze.yml)
[![Release](https://img.shields.io/github/v/release/haochezh/craze?color=ff6b2c&label=release)](https://github.com/haochezh/craze/releases)
[![Licence](https://img.shields.io/badge/licence-Apache--2.0-96c0ff)](../LICENSE)
[![Engine](https://img.shields.io/badge/engine-Percolator-ff6b2c)](https://github.com/aeyakovenko/percolator-lean)

[Quickstart](#quickstart) · [How it works](#how-it-works) · [SDK](#sdk) · [API](#api) · [Run your own](#run-your-own) · [Safety](#safety) · [Credits](#credits)

<img src="../brand/screens/home.jpg" alt="The CRAZE home page: a dial from 0 to 100 with every meta placed on it" width="100%">

</div>

> [!WARNING]
> **Experimental and unaudited.** CRAZE runs today with paper money and on test chains. It is not live with real SOL. There is no CRAZE coin.

## What it is

A *meta* is a theme that pump.fun coins crowd into, such as AI, Animals or TikTok. CRAZE gives each meta a live score from 0 to 100, based on how hard its coins are trading, and lets you go long or short on that score.

| | |
|---|---|
| **Live scores** | Read every 20 seconds from real pump.fun volume, with a cap on any single coin |
| **Real engine** | On-chain trades settle in toly's own Percolator program, unmodified |
| **Your keys** | Connect a Solana wallet, or make a guest account with a secret key only you hold |
| **Paper mode** | 10 paper SOL and no sign-up, for trying it first |
| **Pump.fun metas** | Every meta, with the coins behind its score |
| **Trends** | Google searches and news, matched to metas and to pump.fun coins with the same name |

<table>
<tr>
<td width="50%"><img src="../brand/screens/app.jpg" alt="The trading app with a live chart and order ticket"></td>
<td width="50%"><img src="../brand/screens/pump.jpg" alt="The list of pump.fun metas"></td>
</tr>
</table>

## Quickstart

You need [Node.js](https://nodejs.org) 22 or newer.

```bash
git clone --depth 1 https://github.com/haochezh/craze.git
cd craze
npm install
npm run dev
```

Open <http://localhost:8101>. This starts a private Solana on your computer, loads the real Percolator program into it, opens the markets and gives every new wallet 25 free test SOL. Nothing touches a public network except reading prices and news.

```bash
npm test
```

The tests run against the same program bytes that are deployed on Solana mainnet.

## How it works

```mermaid
flowchart LR
  P[pump.fun volume<br>via DexScreener] --> S[Craze score<br>0 to 100]
  S --> O[Price updates]
  O --> E[(Percolator<br>on Solana)]
  T[You] -- sign first --> H[CRAZE server]
  H -- check price, sign last --> E
  T -- deposit and withdraw --> E
```

### The score

```text
volume = 18 × log10(24h volume ÷ $100)             0 to 85
heat   = 20 × log10(last hour × 24 ÷ 24h volume)   −15 to +15
score  = volume + heat                             0 to 100
```

One coin counts for at most 40% of its meta, and the score moves at most 3 points a minute. News and searches never change it.

### A trade

```mermaid
sequenceDiagram
  participant You
  participant CRAZE
  participant Percolator
  You->>CRAZE: Long AI, 1 SOL
  CRAZE-->>You: One exact trade at one exact price
  Note over You: The browser checks it,<br>then you sign
  You->>CRAZE: Signed trade
  Note over CRAZE: Checks nothing changed<br>and the price is still fair
  CRAZE->>Percolator: Both signatures
  Percolator-->>You: Position open
```

You trade against the house, an account funded by whoever runs CRAZE. Collateral is SOL, held by the Percolator program. Withdrawing needs only your signature.

**If the prices stop,** anyone can start closing a market after about ten minutes. When that finishes, traders can withdraw what they are owed without CRAZE. [This path is tested](../sdk/test/engine.test.js).

## SDK

[`craze-sdk`](../sdk) is the client library behind the app. It builds every instruction CRAZE needs and reads the engine's accounts.

```js
import { portfolioOf, parsePortfolio, depositSol, PERCOLATOR_MAINNET } from 'craze-sdk';

const account = await portfolioOf(PERCOLATOR_MAINNET, dex, wallet);
const instructions = await depositSol(PERCOLATOR_MAINNET, { dex, owner: wallet, lamports: 1_000_000_000n, exists: false, rent });
```

See the [SDK guide](../sdk/README.md) for the full example.

## API

| Method | Path | What it does |
|---|---|---|
| `GET` | `/api/metas` | Scores, a day of history, top coins and market state |
| `GET` | `/api/stream` | Every new reading as server-sent events |
| `GET` | `/api/trends` | Searches, news and stories per meta |
| `GET` | `/api/account/:wallet` | Balance, positions and liquidation scores |
| `GET` | `/api/blockhash` | A recent blockhash for deposits and withdrawals |
| `POST` | `/api/quote` | Prepares one trade, valid for 25 seconds |
| `POST` | `/api/fill` | Sends a trade you signed |
| `POST` | `/api/relay` | Sends a deposit or withdrawal you signed |

No endpoint ever asks for a secret key.

## Run your own

| Variable | Default | Meaning |
|---|---|---|
| `CLUSTER` | `off` | `off` (paper only), `local`, `devnet` or `mainnet` |
| `PORT` | `8101` | Web server port |
| `RPC_URL` | Solana's public RPC | Your Solana RPC. Keep it private if it has a key in it |
| `KEYS_DIR` | `.keys/<cluster>` | Where the server's keys are |
| `DATA_DIR` | `app/data` | Where score history is saved. Use a disk that survives restarts |
| `MAX_TRADE_SOL` | `1` | Largest single position |
| `TRUST_PROXY` | unset | Set to `1` only behind a proxy you control |

```bash
npm run build                            # bundle the browser code
npm run setup -- --cluster devnet        # show the plan and its cost, send nothing
npm run setup -- --cluster devnet --go   # create the markets
CLUSTER=devnet npm start
```

Setup refuses to continue unless the program on that network is byte-for-byte the published Percolator build. Mainnet also needs `--real-sol`.

<details>
<summary><b>What's in this repository</b></summary>

| Path | What it is | From |
|---|---|---|
| `Percolator/`, `Percolator.lean`, `svm-runner/`, `scripts/` | The engine, its proofs and tools | [percolator-lean](https://github.com/aeyakovenko/percolator-lean) |
| `README.md`, `ARCHITECTURE.md`, `INVARIANTS.md`, `PROOFS.md` | The engine's documentation | [percolator-lean](https://github.com/aeyakovenko/percolator-lean) |
| `sdk/` | Client library, and tests against the deployed program | CRAZE |
| `app/` | Scores, trends, trading server and website | CRAZE |
| `brand/` | Logo and screenshots | CRAZE |

The deployed program is an earlier build than the source in this folder. CRAZE pins the deployed one by its hash.

</details>

## Safety

- **The engine has had no independent audit.** Its rules are checked by mathematical proofs, which is not the same thing.
- **CRAZE posts the prices.** Whoever holds that key can move a market, within the engine's limit on each step.
- **The house can run low.** Winnings come from the house account and a small buffer. In a violent move, winners could be paid less than they are owed.
- **Volume can be faked.** The caps make it cost more. They don't make it impossible.
- **Leveraged trading may be restricted where you live.** Get legal advice before running this for other people.

Found a security problem? Use [private reporting](https://github.com/haochezh/craze/security/advisories/new) and please don't open a public issue.

## Roadmap

- [x] Live scores, paper trading and trends
- [x] On-chain trading on a local chain with the real program
- [x] Wallets and guest accounts
- [ ] Public run on Solana's test network
- [ ] Protected key storage for the server and for guest accounts
- [ ] Outside security review
- [ ] Real SOL, with small limits

## Credits

**[Percolator](https://github.com/aeyakovenko/percolator-lean) is the work of [Anatoly Yakovenko](https://github.com/aeyakovenko) and its contributors.** CRAZE is a public fork that keeps their full history, and none of it would exist without them. The SDK's byte layouts follow [percolator-cli](https://github.com/aeyakovenko/percolator-cli).

He is not involved in CRAZE and has not endorsed it. Neither have pump.fun, DexScreener, Google or the Solana Foundation. Prices come from [DexScreener](https://dexscreener.com), and trends from Google Trends and Google News.

## Licence

[Apache 2.0](../LICENSE), the same as Percolator. See [NOTICE](../NOTICE) for what CRAZE adds. Nothing here is financial advice.
