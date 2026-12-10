# makefun-pumpfun-sprint

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/2479553841/makefun-pumpfun-sprint/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/2479553841/makefun-pumpfun-sprint/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81)

A deterministic paper-trading bot for make.fun's "Pump.fun 6h Paper Sprint"
bounty. It trades 10 SOL of paper money on a replay of pump.fun bonding-curve
events (`pumpfun-replay/v2`), ranked by net PnL on a fresh 6-hour window.

**Strategy — buy the young dip, pyramid the rebound.** A coin is bought when
its price falls 15% below its first-trade price within 60 slots of creation
while still holding ≥ 2 SOL of real reserve (a whale sell shook it; it did
not bleed out). Stake is up to 0.1 SOL per coin. If the price then rises 10%
above the dip buy (at least 5 slots later), the bot adds another 0.1 SOL —
the add doubles the stake only in coins whose rebound has already started.
Exit is 30 slots after the fill or a 20% trailing stop from the position's
best value, whichever comes first. No take-profit cap: the rebound winners
run +50% to +365% and pay for the losers. Full reasoning, measurements and
the honest concentration caveat: [STRATEGY.md](STRATEGY.md).

**Dev-window result** (`grade-local --driver process`, kit's frozen dev
window): net PnL **+0.444 SOL** (return 4.44%, 90% interval −0.286 ..
+1.398 SOL), 103 fills over 47 coins, 47 round trips, win rate 17%, max
drawdown 2.1%; at 2x fees +0.357 SOL. Guardrails met (47 coins hold a round
trip ≥ 0.01 SOL). L1 regrade reproduced byte for byte. Local replay agrees:
+0.526 SOL, +0.433 SOL at 2x fees.

## Run it

The grader runs `node main.ts` (Node 22). `main.ts` hands `strategy.ts` to
the vendored SDK shim in `vendor/makefun-bot.ts` (a copy of the kit's
`sdk/ts/makefun-bot.ts`, as RULES.txt instructs). No dependencies, no
network, no clock, no randomness — a pure function of the batches, so two
runs produce byte-identical action logs.

`tools/` holds the offline research harness used to find the rule (not part
of the bot): `sim.ts` is a local port of the replay engine, `run.ts` backtests
`strategy.ts` on the dev window, `sweep.ts` grids parameters, and
`analyse*.ts` are the tape studies behind STRATEGY.md.

## Files

- `main.ts` — entrypoint: wires the strategy into the protocol shim.
- `strategy.ts` — the young-dip strategy (all parameters in `DEFAULT_PARAMS`).
- `vendor/makefun-bot.ts` — the kit's SDK shim, vendored as instructed.
- `STRATEGY.md` — design, measurements, stress-test result.
- `LICENSE` — MIT.
