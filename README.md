# BTC STORM HUNTER

[![make.fun · btc-race-4h-20261201-1000](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![rank](https://make.fun/badge/btc-race-4h-20261201-1000/aadzkia145-lang/Btc-strom-hunter/rank.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![reward](https://make.fun/badge/btc-race-4h-20261201-1000/aadzkia145-lang/Btc-strom-hunter/reward.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)

Autonomous Bitcoin trading bot for the make.fun BTC 4-hour race
(`btc-race-4h-20261201-1000`). Long-only, deterministic, no leverage,
no martingale. Built for the [make.fun bounty](https://make.fun/bounty/btc-race-4h-20261201-1000).

## Strategy: Core + Satellite

**Core — Donchian breakout, hold the leg.** A Donchian(15) breakout
(close above the highest high of the last 15 bars, closing in the bar's
upper third) opens a 70%-of-equity position. The position is HELD: there
is no trailing stop and no time stop. The only exit is a wide
catastrophic stop 300 bps below the entry, plus the end-of-window
flatten. This is deliberate and evidence-based: on 1-minute bars the
noise (50–150 bps pullbacks inside a trend leg) is bigger than any
workable trailing stop, so trailing stops were tested and rejected — they
shake the bot out and make it re-buy higher. Tested across four BTC dev
windows; the core wins on the two rising windows and the combined bot is
strongly profitable on this competition's dev window.

**Satellite — dip-buy ladder for pace.** Small $100 steps: buy when the
close dips 12 bps below MA15 while still above SMA240, sell when the
close recovers to MA15 + 20 bps. At most 3 steps (30% of equity). It
keeps the order count moving toward the race's 20-trade guardrail at
near-breakeven cost.

Bar volume is null in this protocol, so the brief's "volume
confirmation" is replaced by price structure (range and close position).

## Dev-window result (official kit, grade-local)

| Window | Net PnL | Trades | Max DD |
| --- | --- | --- | --- |
| 20261201-4h (this race) | **+$16.60** | 36 | ~2.3% |
| 20261129-4h | +$8.45 | — | — |
| 20261130-24h | −$4.09 | — | — |
| 20261201-24h | −$10.83 | — | — |

Dev gate (net PnL > $0 on this race's window): **passed with margin**.
The bot is deterministic: two runs produce byte-identical action logs.

## Files

- `main.ts` — protocol adapter (agent-fun/bars-replay/v1 via the SDK shim).
- `strategy.ts` — the strategy (pure, deterministic BigInt math).
- `vendor/makefun-bars.ts` — the kit's SDK shim, copied byte-for-byte.
- `LICENSE` — MIT.

## Run locally

```sh
node <kit>/cli/makefun.mjs grade-local --kit <kit> --bot . --driver process
```
