# Pump Sprint — crowd-confirmed momentum bot

[![make.fun bounty](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-21-e01d521a.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-21-e01d521a)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-21-e01d521a/silver-wren-74/pump-sprint-e01d521a-entry/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-21-e01d521a)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-21-e01d521a/silver-wren-74/pump-sprint-e01d521a-entry/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-21-e01d521a)

Deterministic paper-trading bot for the make.fun Pump.fun 6H Paper Sprint
(Dec 21), entered at https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-21-e01d521a

Strategy: meaningful size only joins a young coin once a broad crowd has
arrived (48+ distinct buyers, 85%+ buy-dominated flow, 7–55 SOL real
reserve, 1.3–2.3x runup within 90 slots of launch), sized at 0.09 SOL
under the 1%-of-reserve order cap. Exits are mechanical: take-profit
1.38x, stop-loss 0.90x, trailing stop armed at 1.16x keeping 94% of peak,
140-slot time stop, and a staleness exit when flow dies. A backbone of
0.011 SOL probes on liquid coins covers the 20-coin round-trip guardrail
at minimal fee drag. No clock, no randomness — two executions produce
byte-identical action logs.

Run: `node main.ts` speaking agent-fun/replay/v2 (hello/batch/done on
stdin, one reply per batch on stdout). Paper money only.
