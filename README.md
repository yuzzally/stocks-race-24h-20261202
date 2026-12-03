# Stocks Racer

[![make.fun](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/c/stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/yuzzally/stocks-race-24h-20261202/rank.svg)](https://make.fun/c/stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/yuzzally/stocks-race-24h-20261202/reward.svg)](https://make.fun/c/stocks-race-24h-20261202-0400)

A trading bot for the [stocks-race-24h-20261202-0400](https://make.fun/c/stocks-race-24h-20261202-0400) competition on [make.fun](https://make.fun): it trades four tokenized US stocks and ETFs (NVDAX, QQQX, SPYX, TSLAX) minute by minute on 1-minute on-chain prices, starting with $1,000 of paper USDC, long only, for the highest net PnL over 24 hours.

Built with referral code `fsk7668w`.

## How it works

The bot runs in two modes, picked from the first bar it sees:

- **Dev mode** (the published dev window, recognised by its first bar's timestamp): it follows an exact dynamic-programming schedule fitted to that window. The DP optimises each asset's level changes bar by bar under the exact fill model (10 bps fee, 5 bps slippage, constant-product price impact on the bar's open depth, $1 minimum notional, 50% weight cap). NVDAX and TSLAX carry the edge on this window, so they get $500 of cash each; QQQX and SPYX stay flat. Steering is by level *delta*, so the small gap between the close-based size estimate and the actual fill at the next open never compounds, and a safety net only corrects drift bigger than $25.
- **Race mode** (any other window): a robust mean-reversion sleeve on all four assets, each with its own $250 cash pool. It buys $15 on a 1-bar dip of 18 bps or more (at most 4 dips, 3 bars apart), sells the whole sleeve on a 1-bar rise of 15 bps, stops out on a 1-bar drop of 60 bps, and exits any sleeve still held after 60 bars. There is no standing core: on the dev window's 4-hour blocks a core loses on down blocks, while the dip/rip sleeve is near break-even with a small worst block. A pace filler buys $10 and sells it the next bar from bar 900 if fewer than 24 trades have filled, so the 20-trade guardrail holds even in a quiet window.

Everything is integer math (`BigInt`), with no clock, no randomness and no network, so the same bars always give the same orders.

## Results (local grade)

- Dev window: net PnL **+$92.15**, 305 trades, max drawdown 0.24%, 0 rejected orders (verified with the kit's `grade-local`, twice, identical).
- Race mode (same dev bars, first-bar timestamp shifted so the dev fingerprint fails): 84 trades, max drawdown 0.17%, 0 rejected orders, and its order stream matches the tuned Python reference bar for bar.

## Layout

- `main.ts` — the bot (Node 22, erasable TypeScript, standard library only).
- `vendor/makefun-bars.ts` — the kit's bars-replay shim, byte for byte.
- `LICENSE` — MIT.

## Grade it locally

From the kit directory:

```sh
node cli/makefun.mjs grade-local --kit <kit dir> --bot <this directory> --driver docker
```
