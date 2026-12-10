# Pump.fun young-dip bot — strategy notes

Entry for make.fun's "Pump.fun 6h Paper Sprint" (`pumpfun-replay/v2`,
`pumpfun-forward-6h`, ranked by net PnL on 10 SOL paper money). The bot is
`main.ts` + `strategy.ts`, run by the grader as `node /bot/main.ts`; the
protocol lives in the vendored SDK shim `vendor/makefun-bot.ts` (a copy of the
kit's `sdk/ts/makefun-bot.ts`, as RULES.txt instructs). No dependencies, no
network, no clock, no randomness: a pure function of the batches, so two runs
produce byte-identical action logs (verified: L1 regrade reproduced byte for
byte in `grade-local`).

## What the dev window actually looks like

Measured on the kit's frozen dev window (1,222 coins, 126,801 trades) with an
offline tape analyser (`tools/analyse*.ts`, state-price timing: a fill lands
at the curve state 2 slots after the decision) and confirmed in the exact
local replay (`tools/run.ts`, validated against the kit pilot sniper:
−0.476 SOL locally vs the pilot's reported −0.489):

- The median coin pops +12% within 5 slots of creation, then fades to ~0 by
  +1,000 slots. The pop is untradeable: at creation the real SOL reserve is
  0, so the 1%-of-reserve size cap allows a ~0 buy, and by the time the
  reserve is big enough to buy (≥ 2 SOL for a 0.02 SOL order) the pop is
  gone. Every momentum, crossing, burst, whale-follow and hold-for-runners
  rule tested loses −3% (the fee floor: 1.25% curve fees each way) to −15%.
- 26 of the 35 coins that complete (migrate at 85 SOL real reserve) do so in
  the same slot as creation — untradeable. Only 9 complete later.
- Fees are 95 bps protocol + 30 bps creator per side plus 105,000 lamports
  tx fee per order. On a 0.02 SOL buy the tx fee alone is ~1% round-trip,
  which is why entries need real reserve ≥ 2 SOL.

## The shipped rule: buy the young dip

Buy a coin when **all** of these hold:

1. Its price has fallen **15% below its first-trade price** (`dipBps: 1500`).
2. The dip happens **within 60 slots of creation** (`dipMaxAgeSlots: 60`).
   Young dips rebound in both halves of the dev window; dips older than 30
   slots lose in both halves, so the age filter is part of the rule.
3. Real SOL reserve is **≥ 2 SOL** (`minRqLamports`), so a buy of up to
   0.1 SOL fits the 1% cap and the tx fee stays small.
4. A free position slot exists (max 5 open).

Size: up to **0.1 SOL** per coin (`stakeLamports`), capped at 1% of real
reserve per reply; minimum buy 0.01 SOL. **One pyramid add**: if the price
rises 10% above the dip buy (`addStepBps: 1000`, at least 5 slots later) the
bot adds another 0.1 SOL — the add doubles the stake only in coins whose
rebound has already started, and it is what makes the numbers work (without
it the same entries score +0.16 SOL; with it +0.53 SOL in the local replay,
and the gain is stable across add steps of 5–10%, delays of 2–5 slots and add
sizes of 0.05–0.1 SOL). Exit: **30 slots after the fill** (`maxHoldSlots:
30`) or a **20% trailing stop** from the position's best value
(`trailBps: 2000`), whichever comes first. No take-profit cap — the rebound
winners run +50% to +365% and pay for the losers, most of which sit flat and
cost only the fee floor. No creator-sell exit, no staleness exit.

## Dev-window results (exact replay / grade-local)

Local replay (`tools/run.ts`, defaults): **+0.526 SOL**, 102 fills, 46 coins,
46 round trips, 9 wins, max drawdown 2.2%. Without failed txs +0.527 SOL;
at 2x fees +0.433 SOL — still positive.

`grade-local --driver process --worktree`: **+0.444 SOL** (return 4.44%,
90% interval −0.286 .. +1.398 SOL), 103 fills over 47 coins, 47 round trips,
win rate 17%, max drawdown 2.1%, 0 rejected, 3 failed; at 2x fees +0.357 SOL.
Guardrails met (47 coins hold a round trip ≥ 0.01 SOL, drawdown ok).
L1 regrade reproduced byte for byte.

Honest caveat, stated plainly: the profit is concentrated — the top 3 coins
made 95% of the gains, and without them net PnL is −0.32 SOL. That is the
nature of this edge (rare rebounds pay for many flat losers), not a hidden
filter: the rule is four numbers (15% dip, 60 slots, 2 SOL, one +10% add)
applied to every coin, and the stress test below says how much of the score
leans on those coins.

## Stress test

`grade-local --stress 20 --stress-jobs 2`: 20 block surrogates of the dev
window: **median −0.19, p10 −0.44, p90 −0.07 SOL; 18 of 20 lost money; the
dev score is above 20 of 20**. Both kit warnings fired ("dev score is above
90% of the rebuilt copies", "half or more of the rebuilt copies lost
money"). Read plainly: the +0.444 dev score leans on this window's own
rebound coins, and a resampled window usually loses. The kit's own note
applies — the copies are a spread, not a forecast of the fresh 6h final
window — but the entry should be understood as a positive-EV lottery ticket
(the dip rule's per-trade mean is positive in both halves of the dev window;
see above), not a robust edge. The earlier no-adds config stressed worse
(median −0.14, 19 of 20 lost money).
