<div align="center">

<img src="../brand/banner.png" alt="CRAZE" width="100%">

**Right meta, wrong coin. Go long or short on whole pump.fun metas instead.**<br>
Built on [Percolator](https://github.com/aeyakovenko/percolator-lean), the open-source Solana perps engine by **Solana co-founder Anatoly Yakovenko** (toly).

[![Tests](https://github.com/haochezh/craze/actions/workflows/craze.yml/badge.svg)](https://github.com/haochezh/craze/actions/workflows/craze.yml)
[![Rattle proofs](https://github.com/haochezh/craze/actions/workflows/rattle.yml/badge.svg)](https://github.com/haochezh/craze/actions/workflows/rattle.yml)
[![Release](https://img.shields.io/github/v/release/haochezh/craze?include_prereleases&color=ff6b2c&label=release)](https://github.com/haochezh/craze/releases)
[![Licence](https://img.shields.io/badge/licence-Apache--2.0-96c0ff)](../LICENSE)
[![Engine](https://img.shields.io/badge/engine-Percolator-ff6b2c)](https://github.com/aeyakovenko/percolator-lean)
[![X](https://img.shields.io/badge/@crazepercolator-07070a?logo=x)](https://x.com/crazepercolator)

[Quickstart](#quickstart) · [How it works](#how-it-works) · [Proofs](#proofs) · [SDK](#sdk) · [API](#api) · [Run your own](#run-your-own) · [Safety](#safety) · [Credits](#credits)

</div>

## What it is

A *meta* is a theme that pump.fun coins crowd into, such as AI, Animals or TikTok. CRAZE gives each meta a live score from 0 to 100, based on how hard its coins are trading, and lets you go long or short on that score.

| | |
|---|---|
| **Live scores** | Read every 20 seconds from real pump.fun volume, with a cap on any single coin |
| **Real engine** | On-chain trades settle in toly's own Percolator program, unmodified |
| **Your keys** | Connect a Solana wallet, or make a guest account with a secret key only you hold |
| **Devnet first** | Trade with free test dollars on Solana's test network, on the same program code as mainnet |
| **Pump.fun metas** | Every meta with the coins behind its score, plus Trending, which follows all of pump.fun |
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

Open <http://localhost:8101>. This starts two private Solana simulators on your computer, standing in for devnet and mainnet, loads the real Percolator program into both, opens the markets and gives every new wallet SOL for network fees. Test dollars come from a button in the account window. Nothing touches a public network except reading prices and news.

```bash
npm test
```

The tests run against the same program bytes that are deployed on Solana mainnet.

## How it works

```mermaid
flowchart LR
  P[pump.fun volume<br>via DexScreener and GeckoTerminal] --> S[Craze score<br>0 to 100]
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

**A few wallets can't fake a meta.** A coin's volume counts for at most $500 per wallet that traded it, with wallet counts from GeckoTerminal. Five wallets trading ten coins back and forth count for $25,000 at most, whether they trade $50,000 or $5 million. After that, one coin counts for at most 40% of its meta, and the score moves at most 3 points a minute. News and searches never change it.

**Anyone can recalculate it.** Every score is saved with the volume and wallets of each coin behind it. A fingerprint of that record goes on Solana in the same transaction as the price, and in each fill, so a saved volume can't be changed later without it showing. [Check a score](https://craze.fun/check) works from the signature of a fill, a liquidation or a price update. DexScreener doesn't publish old readings, so what it reported at that second can't be looked up afterwards.

### A trade

```mermaid
sequenceDiagram
  participant You
  participant CRAZE
  participant Percolator
  You->>CRAZE: Long AI, $100
  CRAZE-->>You: One exact trade at one exact price
  Note over You: The browser checks it,<br>then you sign
  You->>CRAZE: Signed trade
  Note over CRAZE: Checks nothing changed<br>and the price is still fair
  CRAZE->>Percolator: Both signatures
  Percolator-->>You: Position open
```

You trade against the house, an account funded by whoever runs CRAZE. Collateral is USDC, held by the Percolator program. Withdrawing needs only your signature. On devnet it's a test dollar of our own, made the same way and worth nothing. Network fees are paid in SOL.

**If the prices stop,** anyone can start closing a market after about six hours. When that finishes, traders can withdraw what they are owed without CRAZE. [This path is tested](../sdk/test/engine.test.js).

## Proofs

Percolator's own rules are proved in Lean by its authors. Those proofs cover [the source code](../AUDIT.md), not the compiled program on Solana. [`proofs/`](../proofs) covers the rules CRAZE adds, written in AnTT, the proof language of [Rattle](https://github.com/anthropics/rattle), and [checked from scratch on GitHub](https://github.com/haochezh/craze/actions/workflows/rattle.yml) whenever they change.

| Proved for every input | In plain words |
|---|---|
| `buy_is_fair_to_house`, `sell_is_fair_to_house` | An opening trade is never quoted better than the on-chain price or the live score |
| `no_free_round_trip` | At any one moment the selling price is below the buying price |
| `believed_is_limited` | A coin never counts for more than its limit per wallet |
| `counted_is_capped` | One coin never counts for more than 40% of its meta |
| `moved_is_slow`, `moved_stays_in_range` | A score moves by at most its limit per step and never leaves 0 to 100 |

The proofs are about whole-number models of the JavaScript, not the JavaScript itself. To keep the two together, [`cases.mjs`](../proofs/cases.mjs) runs the real code and the checker has to reach the same answers.

## SDK

[`craze-sdk`](../sdk) is the client library behind the app. It builds every instruction CRAZE needs and reads the engine's accounts.

```bash
npm install https://github.com/haochezh/craze/releases/download/v0.4.0/craze-sdk-0.4.0.tgz
```

```js
import { findPortfolio, depositUsdc, PERCOLATOR_MAINNET, SIZE } from 'craze-sdk';

const read = async (address) => (await connection.getAccountInfo(address))?.data ?? null;
const { exists, n } = await findPortfolio(PERCOLATOR_MAINNET, dex, wallet, read);
const rent = BigInt(await connection.getMinimumBalanceForRentExemption(SIZE.portfolio));
// $100. The wallet signs, and so do the `signers`, which are only there for a new account.
const { instructions, signers } = await depositUsdc(PERCOLATOR_MAINNET, { dex, owner: wallet, amount: 100_000_000n, exists, n, rent });
```

See the [SDK guide](../sdk/README.md) for the full example.

## API

| Method | Path | What it does |
|---|---|---|
| `GET` | `/api/metas` | Scores, a day of history, top coins and market state |
| `GET` | `/api/stream` | Every new reading as server-sent events |
| `GET` | `/api/trends` | Searches, news and stories per meta |
| `GET` | `/api/:network/record/:market?at=` | The saved volumes behind a score at a time in milliseconds, and their fingerprint |
| `GET` | `/api/:network/prices/:market?slot=&at=` | The price updates sent to Solana before a slot |
| `GET` | `/api/:network/account/:wallet` | Balance, positions and liquidation scores |
| `GET` | `/api/:network/blockhash` | A recent blockhash for deposits and withdrawals |
| `POST` | `/api/:network/quote` | Prepares one trade, valid for 25 seconds |
| `POST` | `/api/:network/fill` | Sends a trade you signed |
| `POST` | `/api/:network/relay` | Sends a deposit or withdrawal you signed |
| `POST` | `/api/:network/claim` | Test dollars for a wallet, on devnet only |

`:network` is `devnet` or `mainnet`. No endpoint ever asks for a secret key.

## Run your own

| Variable | Default | Meaning |
|---|---|---|
| `NETWORKS` | unset | `devnet`, `mainnet` or both, separated by a comma. `local` runs simulators, for development only. Unset shows scores without trading |
| `PORT` | `8101` | Web server port |
| `RPC_URL_DEVNET`, `RPC_URL_MAINNET` | Solana's public RPC | Your Solana RPC. Keep it private if it has a key in it |
| `KEYS_DEVNET`, `KEYS_MAINNET` | read from `.keys/<network>` | The server's keys as one JSON secret, for hosts without a private folder. On devnet it can also hold `bank`, the key that makes test dollars |
| `DATA_DIR` | `app/data` | Where score history is saved, with the volumes behind every score. Use a disk that survives restarts |
| `MAX_TRADE_USD_DEVNET`, `MAX_TRADE_USD_MAINNET` | `5000`, `100` | Largest single position, in dollars |
| `TRUST_PROXY` | unset | Set to `1` only behind a proxy you control |
| `CLIENT_IP_HEADER` | unset | Header your host puts the visitor's address in, if it always overwrites it. `x-real-ip` on Railway |
| `ORIGINS` | unset | Other sites that may use this server, separated by commas |

```bash
npm run build                            # bundle the browser code
npm run rehearse                         # ask mainnet if it would accept all this, for free
npm run setup -- --cluster devnet        # show the plan and its cost, send nothing
npm run setup -- --cluster devnet --go   # create the markets
NETWORKS=devnet npm start
npm run fidelity -- --trade --net devnet # compare the site with the chain, and make a small devnet trade
npm run check -w app -- <signature>      # recalculate the score behind a trade, a liquidation or a price update
```

To host the pages apart from the server, build them with the two addresses and publish `netlify-dist`:

```bash
API=https://your-server SITE=https://your-site npm run build:netlify -w app
```

[`deploy/Dockerfile`](../deploy/Dockerfile) runs the server.

Setup refuses to continue unless the program on that network is byte-for-byte the published Percolator build. Mainnet also needs `--real-money`.

`npm run rehearse` has real mainnet simulate creating an exchange, opening a market and depositing USDC. It needs no key and sends nothing. It also prints how much SOL and USDC opening would take.

<details>
<summary><b>What's in this repository</b></summary>

| Path | What it is | From |
|---|---|---|
| `Percolator/`, `Percolator.lean`, `svm-runner/`, `scripts/` | The engine, its proofs and tools | [percolator-lean](https://github.com/aeyakovenko/percolator-lean) |
| `README.md`, `AUDIT.md`, `OPS.md`, `docs/` | The engine's documentation | [percolator-lean](https://github.com/aeyakovenko/percolator-lean) |
| `sdk/` | Client library, and tests against the deployed program | CRAZE |
| `proofs/` | Proofs of the rules CRAZE adds | CRAZE |
| `app/` | Scores, trends, trading server and website | CRAZE |
| `deploy/` | Container for the server | CRAZE |
| `brand/` | Logo and screenshots | CRAZE |

The deployed program is an earlier build than the source in this folder: toly's Round 17, at [`5wKJyhyfQg7gWXkk6s8pMCCLBAFwzXJgsDNozaDDsGcp`](https://explorer.solana.com/address/5wKJyhyfQg7gWXkk6s8pMCCLBAFwzXJgsDNozaDDsGcp) since 25 December 2026. CRAZE pins it by its hash, and devnet runs a copy of the same bytes. A published program never changes, so a newer build means moving the markets to it.

</details>

## Safety

- **The engine has had no independent audit.** Its rules are checked by mathematical proofs, which is not the same thing.
- **CRAZE posts the prices.** Whoever holds that key can move a market, within the engine's limit on each step.
- **The house can run low.** Winnings come from the house account and a small buffer. In a violent move, winners could be paid less than they are owed.
- **USDC can be frozen.** Circle can freeze any account that holds it, including the exchange's vault. Then nobody could withdraw.
- **Volume can be faked.** The caps make it cost more. They don't make it impossible.
- **Leveraged trading may be restricted where you live.** Get legal advice before running this for other people.

## Roadmap

- [x] Live scores and trends
- [x] On-chain trading on a local chain with the real program
- [x] Wallets and guest accounts
- [x] Real USDC setup, rehearsed on mainnet
- [x] Proofs of the house price and score rules
- [x] Public run on Solana's test network
- [ ] Protected key storage for the server and for guest accounts
- [ ] Outside security review
- [ ] Open to real USDC, with small limits

## Credits

**[Percolator](https://github.com/aeyakovenko/percolator-lean) is the work of [Anatoly Yakovenko](https://github.com/aeyakovenko) and its contributors.** CRAZE is a public fork that keeps their full history, and none of it would exist without them. The SDK's byte layouts follow [percolator-cli](https://github.com/aeyakovenko/percolator-cli).

He is not involved in CRAZE and has not endorsed it. Neither have pump.fun, DexScreener, Google or the Solana Foundation. Prices come from [DexScreener](https://dexscreener.com), trending coins from [GeckoTerminal](https://www.geckoterminal.com), and trends from Google Trends and Google News.

## Licence

[Apache 2.0](../LICENSE), the same as Percolator. See [NOTICE](../NOTICE) for what CRAZE adds. Nothing here is financial advice.
