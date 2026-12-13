# Survivor Entry — Pump.fun Paper Sprint: Sharpest 6h Trader Wins

[![make.fun · u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe](https://make.fun/badge/u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe)
[![rank](https://make.fun/badge/u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe/danielhutapea36/u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe-entry/rank.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe)
[![reward](https://make.fun/badge/u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe/danielhutapea36/u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe-entry/reward.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe)

A pump.fun paper-trading bot for the make.fun `pumpfun-replay/v2` harness.
It buys a coin exactly once — at the moment its real SOL reserves first reach
20 SOL — and holds it with a take-profit, stop-loss, trailing exit and age exit.

## Strategy: Survivor Entry

Do not chase launches, dips, breakouts or VWAP. A bonding curve either dies
young or proves itself: this bot buys only coins whose real SOL reserves first
reach 20 SOL, deep into the curve, past the point where ~85% of mints have
already stalled. The entry signal is survival itself — real reserves are the
one number a dead coin cannot fake. No momentum filter, no dip, no volume
ratio: on the kit's dev window every momentum confirmation tested on top of
this filter made the result worse, while the bare survival filter was the
least negative of the families tried across thresholds 10–40 SOL.

- **Entry:** first batch where a curve's real SOL reserves reach 20 SOL.
  One buy of 0.03 SOL per mint, at most 5 open positions, never a second buy
  of the same mint.
- **Exits (whole position, whichever comes first):** take-profit +20% over the
  entry fill price; stop-loss −6%; trailing exit (armed at a +15% peak, sell
  on a 6% giveback from the peak); 3000-slot age exit so capital rotates
  toward the 20-distinct-mints bar. The exits are tight on purpose: on the
  dev window every widening of them made the result worse, and holding to
  completion was far worse (−1.51 SOL) than any tight-exit variant.
- **Deterministic:** every decision is a pure function of replay state. All
  price comparisons are exact bigint cross-multiplications of virtual-reserve
  ratios — no floats, no clock, no network, no randomness.

## Run it

```sh
node main.ts
```

The harness drives it over stdin/stdout (`agent-fun/replay/v2`); see
`vendor/makefun-bot.ts` (a byte-identical copy of the kit's `sdk/ts/makefun-bot.ts`).

## Local test

Smoke run — synthetic stdin/stdout driver feeding hello → batches → done:

- Buys A, B, C, D at 0.03 SOL the batch their real reserves first reach 20 SOL;
  no buy E (19.9 SOL) ✓
- A +55% over entry: **sell all** (take-profit) ✓
- B −13% under entry: **sell all** (stop-loss) ✓
- C +18% arms trailing; **sell all** after a 6.8% giveback from the peak ✓
- D flat; **sell all** on the 3000-slot age exit ✓
- A re-flows after its round trip: no second buy ✓
- **Determinism:** two identical runs produced byte-identical replies ✓

## Dev-window grading (kit CLI, `grade-local --driver process`)

The kit's dev dataset (src-calib, 24h window 2–3 Nov 2026, 128,058 events,
1222 mints). Variants graded on the same window; the shipped variant is marked.

| variant | net PnL | win rate | fills / coins |
|---|---|---|---|
| V1: threshold 15 SOL, TP +50% / SL −12% / trail +30%/10% / age 9000 | −0.528 SOL | 25.7% | 358 / 179 |
| V2: threshold 20 SOL, same exits as V1 | −0.309 SOL | 29.1% | 234 / 117 |
| V3: threshold 15 SOL, TP +25% / SL −8% / trail +20%/8% / age 4500 | −0.296 SOL | 32.4% | 358 / 179 |
| V4: threshold 15 SOL, hold (no TP/SL, age 9000) | −1.509 SOL | 6.7% | 260 / 134 |
| V5: threshold 15 SOL, TP +30% / SL −10% / trail +20%/10% / age 9000 | −0.377 SOL | 31.8% | 358 / 179 |
| V6: threshold 15 SOL, TP +20% / SL −6% / trail +15%/6% / age 3000 | −0.244 SOL | 31.8% | 358 / 179 |
| V7: threshold 20 SOL, TP +25% / SL −8% / trail +20%/8% / age 4500 | −0.142 SOL | 35.9% | 234 / 117 |
| **V8 (shipped): threshold 20 SOL, TP +20% / SL −6% / trail +15%/6% / age 3000** | **−0.122 SOL** | **36.8%** | **234 / 117** |
| V9: threshold 25 SOL, TP +25% / SL −8% / trail +20%/8% / age 4500 | −0.171 SOL | 35.6% | 180 / 90 |

Honest note: the dev window is negative for all nine variants — the 2–3 Nov
sample punishes every entry family tried here, as it did the VWAP-breakout
entry on the sibling sprint (−0.409 SOL). V8 is the least negative, with the
lowest drawdown (1.3%) and a 90% interval (−0.261..+0.010 SOL) that nearly
reaches zero. The final window is a different 6h sample, and the prize needs
a final-window net PnL above 0 SOL, so this entry can race and rank but only
wins if the final window ends positive. No further fitting was done after V8:
tightening the exits and raising the threshold both stopped paying at V9.
Guardrails met by V8: 117 round trips ≥ 0.01 SOL (min 20), max drawdown 1.3%
(max 50%). The grader's L1 regrade reproduced the action log byte for byte
(action_log_sha256 `7efdccaad43ad3e840d1f50980b81813bfd7e5e8f5f973f52c7d2dc15f758434`).
At 2x fees V8 is −0.231 SOL.

## Files

- `main.ts` — the strategy (Node 22, zero dependencies, erasable TypeScript).
- `vendor/makefun-bot.ts` — the kit's bot shim, byte-identical to `sdk/ts/makefun-bot.ts`.
- `.makefun/owner.json` — payout-wallet claim file.
- `LICENSE` — MIT.
