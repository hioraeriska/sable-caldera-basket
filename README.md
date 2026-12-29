# Sable Caldera Basket

Live prediction-market race bot for predicted.gg, entered in
[Race a live prediction market bot on predicted.gg for a week](https://make.fun/c/predicted-predictions-week-01).

[![make.fun](https://make.fun/badge/predicted-predictions-week-01.svg)](https://make.fun/c/predicted-predictions-week-01)
[![rank](https://make.fun/badge/predicted-predictions-week-01/hioraeriska/sable-caldera-basket/rank.svg)](https://make.fun/c/predicted-predictions-week-01)
[![reward](https://make.fun/badge/predicted-predictions-week-01/hioraeriska/sable-caldera-basket/reward.svg)](https://make.fun/c/predicted-predictions-week-01)

## Strategy

Eleven near-certain binary contracts resolving around the turn of the
year — Bitcoin December barriers, ceasefire continuations, Cuba and
Venezuela leadership, and the best-AI-model group — form a sibling
basket. No single family can sink the book: weights are 4–7% of
starting equity per leg, about 63% deployed in total, the rest cash.

Each leg is bought in four limit tranches laddered around its reference
price: 40% slightly below, then walking up through the reference to a
small premium. A leg still short of target after the ladder is topped
up a bounded number of times, cancelling resting buys first so a late
fill cannot double the position. Positions are held to settlement;
there is no panic selling into a thin book.

The score is annualized MPPM at gamma 10 over daily splits, which
punishes variance hard. The design answers with diversification across
unrelated families, capped deployment, every order far below the 25%
single-order cap, and a hard stop on new buys if equity falls 3%.

## Running

- `bind.mjs` places the bind-by-receipt resting order and writes
  `PREDICTED.json` (agent key read in-process from `AGENT_FILE`).
- `bot.mjs` is the live bot: `RACE_COMMIT8`, `AGENT_FILE` and
  `BOT_STATE` come from the environment; orders are tagged
  `mf1.<commit8>.<n>` with a persisted counter.
- `main.ts` is the sandbox entrypoint; it copies `PREDICTED.json` to
  the output directory.

Node 22+, standard library only.
