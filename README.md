# Hidden Cost

**What did your Solana swaps really cost?**

Paste a Solana wallet (or connect Phantom). Hidden Cost reads the wallet's recent swaps and compares each one with the market price at that minute, using Coingecko on-chain data. It adds up what the swap lost to slippage, price impact and fees taken in tokens, plus the priority fees, Jito tips and app fees paid in SOL. You see every swap on a chart, the totals per app and per token, and **how to save**: concrete fixes with a dollar figure, and a button that swaps with the fix through Jupiter, signed in your own Phantom wallet.

On top of single wallets, the **Solana Swap Cost Index** runs the same engine over hundreds of real wallets found in Coingecko's trade feeds and ranks trading apps and routes by what a swap really costs. A wallet report then shows where that wallet stands against everyone else, and what it would have saved at the Index median.

Every number can be checked. Each row links to the transaction on Solscan and shows the reference price, the pool it came from, the candle time and an error range. Rows with thin or stale market data get a low-confidence flag and are left out of the totals.

- Live demo: **https://hidden-cost.pages.dev** (opens on a saved report for a sample wallet; press "Run it live" or paste any wallet)
- Demo video (1 min 49 s): **https://youtu.be/-6s0Qgk0ZK8**
- Track: Long Tail hackathon, Trading & Financial Markets (Coingecko × Superteam)

> **Built Dec 1–15, 2026** for the Long Tail hackathon. All code in this repo was written during the hackathon. It is a new project, not an extension of an earlier one.

![Report: total hidden cost, every swap on a chart, where it went, findings](docs/screenshot-report.png)

![Every swap with its reference prices, pool, candle and error range](docs/screenshot-swaps.png)

The sample wallet is a random public wallet picked from Coingecko's trade feed for a JTO pool, chosen because it has many plain swaps. It is not linked to the author.

## Why

A swap screen shows a "fee", but most of the real cost is invisible:

- **Price impact and slippage**: you get fewer tokens than the market price says.
- **Fees taken in tokens**: DEX fees and front-end or bot fees taken from the amount you swap.
- **Priority fees and Jito tips**: often set high by default in trading apps and bots.

Traders don't know which app, route or token costs them the most. Hidden Cost measures it from their own on-chain history: an execution-quality report (transaction cost analysis) for a single wallet.

## How it works

1. **Read the wallet.** Recent transactions come from a Solana RPC (`getSignaturesForAddress`, `getTransaction`). A transaction is a plain swap when exactly one token leaves the wallet and one comes in. Wrapped and native SOL count as one asset. Refundable rent for opening or closing token accounts is not counted as a cost. A swap whose output mostly goes on to another wallet in the same transaction ("swap and send") is skipped, not counted as a loss.
2. **Find the market price.** When the two tokens of a swap trade in one pool, the bought token is priced with that pool's exchange rate times the sold token's USD price; this avoids converting each side to USD separately, which adds noise (a USDC→USDT swap would otherwise show tens of bps of fake cost). Otherwise, for each token a reference pool is chosen from Coingecko on-chain data. Pools are ranked by `min(liquidity, 24h volume)`, so pools with fake liquidity and no trading drop out. SOL and USDC use the deep Orca SOL/USDC pool. The reference is the **arrival price**: the close of the last 1-minute candle before the swap's minute, so the user's own trade cannot move it.
3. **Price the swap.**
   - *Lost in swap* = market value of what was sold − market value of what came in.
   - Base fee, priority fee, Jito tips (to the public Jito tip accounts) and known app fees paid in SOL are added on top.
   - *Range*: the swap minute's high and low widen each reference price into a band, and the band gives a low and high bound for the cost.
   - *New memecoins*: 1-minute candles are too sparse and jumpy for tokens that are minutes old, so when a swap can't be priced with confidence from candles, the price before the swap is read from **the pool's own reserves inside the transaction** (Pump.fun bonding curves and PumpSwap, Raydium AMM and CPMM pools). The token vault gives the token reserve; the SOL reserve is solved from the pool's own in and out amounts with x·y = k, because it can be partly virtual (Pump.fun curves, PumpSwap pools with virtual SOL). For a curve, the solved reserve must agree with the SOL the curve holds (within 10%). Swaps split across several venues are never priced this way. SOL and USDC are still priced with Coingecko. What it can't see: a sandwich placed earlier in the same block.
4. **Grade the doubt.** Each row is **high**, **medium** or **low** confidence, based on pool liquidity, how many seconds the last market trade was before the swap, and how much the price moved in that minute. Costs above 25% are flagged for a manual check. Only high and medium rows go into the totals. Low rows stay visible, each with the reason; when their result is absurd (over 25%), the page shows "no reliable price" instead of a number. Tokens that copy the ticker of SOL or a stablecoin (a fake "USDC") are marked "not real".
5. **Findings.** Plain-language findings come from the numbers: what share of the cost is priority fees, which app costs more per $100, whether thin-liquidity tokens or big orders cost more, and which swap cost the most.

## The Swap Cost Index

![Swap Cost Index: trading apps ranked by what a swap really costs](docs/screenshot-index.png)

What the latest run found (391 wallets, 8,097 swaps, 5,759 of them priced, 9 Oct to 8 Dec 2026; every wallet counts once):

- **Same tokens, very different cost.** On tokens whose best pool holds over $10M, the typical wallet paid $1.75 per $100 routing via DFlow and $0.16 via Jupiter (10.9×; 21 and 38 wallets). Jupiter was the cheapest major route in every liquidity band, memecoins included: $0.93 per $100 on tokens under $100k, against $1.58 trading directly on PumpSwap.
- **Where that gap comes from.** Many DFlow-routed swaps carry a front-end fee taken in tokens before the swap, set by the app that sends the trade (for example [this $100 USDC to SOL swap](https://solscan.io/tx/2SEYzhYqh8QPYKkNdLzTrpaYyqgrgvUnGr2VUwmd1T8ciCEtaQVinXicNgnxCw1srfSjf9tgiRXfBiSrWiT49Dkq), where 0.82 USDC went to a fee account). It never shows as a SOL fee.
- **Priority fees vary 100×.** Wallets trading through one unlabelled trading program paid a median $0.061 per swap in priority fees; the typical wallet paid $0.0006.
- **Thin tokens cost about 6× more** per $100 than tokens with over $10M of liquidity ($1.65 against $0.29).

`scripts/build-index.ts` finds takers in Coingecko's recent trades (`/onchain/networks/solana/pools/{pool}/trades`) for the busiest Solana pools and for pools of established tokens (JUP, JTO, BONK, WIF, RAY, PYTH, JitoSOL, mSOL, SOL…). Wallets that appear dozens of times a day or send 50 transactions within an hour are dropped as bots or market makers. Each remaining wallet's last 50 transactions are parsed and priced with the same code as a single-wallet report. `scripts/aggregate-index.ts` writes `public/index.json` and the raw rows `public/index-rows.jsonl` (one priced swap per line, with its signature), so anyone can rebuild every number.

- **Fees paid in SOL** (network, priority, Jito tips, app fees) are read from each transaction, so they are exact for every swap.
- **Lost in swap** needs a trusted market price, so it only uses high and medium confidence swaps. Brand-new memecoins often move more than 5% within a minute, and some pools report liquidity far below their trading volume; so, exactly as in a wallet report, their price before the swap comes from the pool's own reserves inside the transaction (step 3). Swaps with no reliable price count for fees only, and the page says how many swaps each number rests on.
- Apps are compared within the same liquidity band, because thin tokens cost more on any app.

## How the Coingecko API is used

Coingecko on-chain data is the core of the product. It supplies every market price the report uses. Network id: `solana`.

| Endpoint | Used for |
|---|---|
| `GET /onchain/networks/solana/tokens/{address}/pools` | Pick the reference pool for each token (liquidity, 24h volume, base/quote) |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/minute` (`before_timestamp`, `currency=usd`, `token={address}`) | Arrival price and error band at the swap's minute |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/minute` (`currency=token`) | Direct exchange rate between the two tokens of a swap when they share a pool |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/hour` | Fallback when a token has no 1-minute candles near the swap (always low confidence) |
| `GET /onchain/networks/solana/pools/{pool}` | Liquidity of the SOL/USDC reference pool |
| `GET /onchain/networks/solana/tokens/multi/{addresses}` | Token symbols and logos |
| `GET /onchain/networks/solana/pools/{pool}/trades` | Finding real trader wallets for the Index; test fixtures check parsed swap amounts against Coingecko's own trade records |
| `GET /onchain/networks/solana/pools?sort=h24_volume_usd_desc` | The busiest Solana pools, to sample wallets for the Index |

The key stays on the server. The browser calls `/api/cg/...`, a Cloudflare Pages Function that allows only these read paths, adds the key and caches the answers. Candles that closed over an hour ago never change, so they are cached for a day. The app keeps the candles it has already fetched and reuses them for later swaps, so a 100-transaction report needs only a few dozen calls.

Tiers: set `CG_PRO_API_KEY` (paid or hackathon Analyst key) or `CG_DEMO_API_KEY`. With no key, the keyless public on-chain API (GeckoTerminal, the same Coingecko data) is used at about 30 calls per minute.

Attribution: "Price data by CoinGecko" is shown under the report and in the footer.

## How Solana is used

- **On-chain data is the input.** Every swap, amount, fee and tip comes from the wallet's own mainnet transactions (`jsonParsed`, versioned transactions included), read through a Solana RPC.
- **Wallet connect.** "Connect Phantom" reads the wallet's public address so a user can check their own wallet in one click.
- **How to save, then swap with the fix.** Each report gets a How to save panel with up to three actions, each with a dollar figure computed from the wallet's own swaps against the Index: route through a cheaper app for the same pool type and liquidity, cap the priority fee at what three in four wallets stay under, or split big orders in thin tokens. The fixes can overlap on the same swaps, so the panel's total counts each swap once, at its largest saving: it can never exceed what the swaps cost. Only named apps are ever suggested. A route action has a **Swap with the fix** button: Jupiter's public Swap API quotes and builds a SOL → token swap with the priority fee capped at the Index level, the page shows the route, price impact and limits, and the user signs and sends it in Phantom (`signAndSendTransaction`). Hidden Cost never holds keys or funds, adds no fee, and its next report on that wallet shows what the new swap really cost.
- **Solana-specific accounting.** Base fees (5,000 lamports per signature) and compute-budget priority fees are split out. SOL sent to Jito tip accounts and to known app fee wallets is counted separately. Wrapped SOL and native SOL are merged, and rent deposits and refunds on token accounts are not counted as costs. Routes are named from program ids: Jupiter, Orca, Raydium, Meteora, Pump.fun, PumpSwap, GMGN, Photon and others.

## Are the numbers right?

- **Cross-checked against Coingecko.** In `test/parse.test.ts`, three real Orca SOL/USDC swaps are parsed from the raw transactions. The parsed amounts equal the amounts in Coingecko's own trade records for the same transactions, to the last unit. In a wider run (`scripts/record-fixtures.ts crosscheck`) on 22 recent trades from that pool, 15 matched exactly. 4 were routed through several pools, where one pool's record shows only one leg. The other 3 differed by less than 0.01% (for example 5,000 lamports), likely from other SOL moved in the same transaction.
- **Known transactions.** Fixtures cover a GMGN buy (3,000,000 lamport priority fee and a 100,000 lamport app fee, split out correctly), a Jupiter sell, a "swap and send" that must be skipped, and a failed transaction.
- **Pool reserves.** Fixtures cover a Pump.fun bonding-curve buy (the solved SOL reserve matches the curve's lamports within 1%), a PumpSwap sell from a pool with virtual SOL, and a multi-venue memecoin swap that must not get a pool price. On a memecoin wallet's last 100 transactions, this took priced swaps from 2 of 79 to 49 of 79.
- **Pricing maths.** `test/pricing.test.ts` checks the arrival-price rule (no look-ahead), the error band, confidence grading, outlier handling and the cost formula.

```bash
npm test
```

## Run it yourself

Requirements: Node 20+.

```bash
git clone https://github.com/axelairee/hidden-cost && cd hidden-cost
npm install
cp .env.example .dev.vars      # add your keys (optional, see below)
npm test                       # parser + pricing tests on real transactions
npm run preview                # builds and serves on http://localhost:8788 with the API functions
```

Then open `http://localhost:8788/?wallet=<any Solana address>`.

`.env.example`:

| Variable | Needed? | What |
|---|---|---|
| `CG_PRO_API_KEY` | recommended | Coingecko Pro or Analyst key (500 calls/min) |
| `CG_DEMO_API_KEY` | optional | Coingecko Demo key, if you have no Pro key |
| `RPC_URL` | yes for the web app | Solana RPC with full history, e.g. a free Helius URL `https://mainnet.helius-rpc.com/?api-key=...`. The public mainnet endpoint refuses browser and Cloudflare traffic. |

Command-line report (same code as the web app):

```bash
cp .env.example .env   # fill in keys
npm run report -- <wallet> 50
```

Deploy (Cloudflare Pages, free plan):

```bash
npx wrangler pages project create hidden-cost
npx wrangler pages secret put CG_PRO_API_KEY --project-name hidden-cost
npx wrangler pages secret put RPC_URL --project-name hidden-cost
npm run deploy
```

More screenshots: [breakdown](docs/screenshot-breakdown.png), [method](docs/screenshot-method.png).

## Project layout

```
src/core/parse.ts      transaction -> wallet-side swap (legs, fees, tips, rent, route)
src/core/pricing.ts    Coingecko candles -> arrival price, band, confidence
src/core/report.ts     cost per swap, totals per app / token / day
scripts/snapshot.ts    saves the sample report the page opens on (public/sample.json)
scripts/build-index.ts collects and prices swaps of real wallets for the Index
scripts/aggregate-index.ts  builds public/index.json from those swaps
src/core/insights.ts   plain-language findings from the totals
src/core/coingecko.ts  Coingecko on-chain endpoints and pool ranking
src/web/               the page (TypeScript + Vite, no framework)
functions/api/         Cloudflare Pages Functions: Coingecko proxy, RPC proxy, config
test/                  vitest tests and real transaction fixtures
scripts/               CLI report, fixture recorder, debug tools
```

## Limits

- Reads the most recent 50 to 250 transactions per run.
- Multi-token transactions (adding liquidity, batch swaps) are skipped and counted in the "left out" line.
- A token with no Coingecko pool data at the time of the swap gets no price, and that row is not counted.
- App fees paid in SOL are only recognised for known fee wallets. Fees taken in tokens are always inside "lost in swap".
- Estimates from public data. Not financial advice.

## License

MIT
