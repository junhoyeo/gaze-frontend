---
title: "Claiming early changed LP payouts"
description: "Two runs of Gaze's rewritten vault with the same deposits, trades and budget paid providers different amounts, depending only on when they claimed. How claiming leaked value, why our first fix was not enough, and the design that makes claim timing irrelevant by construction."
pubDate: 2026-12-13
order: 1
---

> **Update (2026-12-14).** This post records the fix of 2026-12-13, and the text below is kept as written. The fix still holds: a claim pays earned collateral and changes nothing else. Since 2026-12-14, the vault has no settlement merge, and its incentive budget no longer enters $S$: it is paid by share-time at the close. [Vault offers and share-time incentives](/blog/vault-offers-and-share-time/) describes the current design, and the [update at the end](#update-2026-12-14-claims-and-budgets-in-the-current-code) lists what changed here.

Gaze rebuilt its LP vault on product-sum accounting, as described in [Gaze vault redesign: decisions](/blog/vault-redesign-decisions/). A review of pull request #1 then ran the same scenario twice. The deposits, the trades and the 30,000 ugnot settlement budget were identical. The only difference was when the providers claimed their earnings.

| Payout (ugnot) | Claim after settlement | Claim before and after settlement |
| --- | ---: | ---: |
| Bob | 40,249 | 35,249 |
| Carol | 40,250 | 35,250 |
| Treasury | 1 | 10,001 |
| Total | 80,500 | 80,500 |

A third of the budget changed destination only because the providers claimed early. Both runs passed every accounting invariant the vault checked: no share and no ugnot was created or lost. The review rated it P0.

## How a claim moved value

In product-sum accounting, each vault side keeps a running product `P` and a running sum `S`. A deposit stores its amount `d` and snapshots of `P` and `S`. Its current value is `d * P / P_t`, and its earnings since the snapshot follow from `S - S_t`. Touching a deposit settles it: the earnings move to pending collateral, `d` becomes the current value, and the snapshots are taken again.

Our first specification settled a deposit on every claim, and it recorded `d` in whole shares. That has two consequences.

1. **A claim cut each deposit to whole shares.** The fraction of a share that a deposit lost was still in the side's inventory `D`, but no deposit owned it any more.
2. **The budget was divided by `D`.** A budget payout is a gain-only event: `S` grows by `P * E / D`, and each deposit earns its part of `E` through `S`. The ownerless fractions counted in `D`, so they received part of `E`. Nobody could claim that part, and it went to the treasury when the market was finalized.

The settlement merge makes this large. Before distributing the budget, settlement merges the YES and NO shares both sides have for sale, which can leave a side at its one-share floor. When a side holds one share, the fractions that early claims cut off are a large part of `D`, and so is their part of the budget.

## The first fix was not enough

The first fix kept deposits in fine units of 10^-18 share, so settling no longer cut them to whole shares. Each side also tracked its ownerless inventory `U`, the fractions that departed deposits leave behind. A budget was then divided by owned inventory, `D * F - U`, instead of by `D`.

A regression test reproduced the review's shape. Two providers, both sides sold down to 3 shares, then a settlement merge to the one-share floor and an 80,500 ugnot budget:

| Bob's payout (ugnot) | Without early claims | With early claims |
| --- | ---: | ---: |
| Original design | 64,799 | 53,298 |
| First fix | 64,799 | 64,798 |

The test passed. The independent model did not. Our reviewer keeps an integer model and an exact-fraction model of the vault, both written from the specification alone. We added the property the review asked for: claiming already-earned collateral must not change any provider's entitlement to later distributions. The model replays random sequences twice, once with extra claims inserted, and compares every lifetime payout.

Of 204 random sequence pairs of 1,500 operations, 4 diverged so far that a later identical operation could no longer run, and 19 of the other 200 exceeded the tolerance. Two mechanisms remained:

- **Claims still settled.** Settling loses less than one fine unit. With little owned inventory, a later budget can be worth far more than one ugnot per fine unit. In a test with 3/1,000,002 of a share owned and a 10^15 ugnot budget, claim timing moved 334 ugnot from Carol to the treasury: the treasury received 2 or 336.
- **A claim could remove a deposit.** A deposit that had compounded to zero was removed when it settled. If it was the last deposit, the whole side reset.

## Claims that change nothing

The final design stops claims from settling. Each deposit records `claimed`, the collateral already paid out of the earnings of its current snapshot. A claim pays `pending + (gain - claimed)`, sets `pending` to 0 and `claimed` to `gain`, and changes nothing else: not `d`, not the snapshots, not the side's `P`, `S`, `D` or `U`. A claim never removes a deposit.

Only deposits and withdrawals still settle, because they change `d`. They add `gain - claimed` to pending collateral and reset `claimed`.

Claim timing is now irrelevant by construction. `gain` only grows between snapshots, so the claims a provider makes add up to exactly what one claim at the end would pay. Every later payout, for every provider and for the treasury, is the same whether anyone claimed early or not.

## Tightening the bounds

The review of the corrected design found two weak points in the bounds the specification claimed, and we fixed both:

- **Fine units became 10^-36 share.** Each rounding now loses at most 10^-36 share. With 10^-18-share units, a side whose ownerless inventory outweighed its deposits about 7.4 billion to 1 would have withheld 3,285,100,814,304 of a 10^18 ugnot test budget after 6,004 settles and sales. With 10^-36, the deposits receive all of it.
- **A side takes part in a budget only if it owns at least 10^-18 share,** and the budget can be funded only while the market trades. Together they keep `S` within 256 bits for the market's whole life.

The specification now bounds each amount by which a budget can fall short of the deposits separately. Rounding `P` down at a sale lowers the value of the deposits present by up to 10^-27 of it, and that residue stays in owned inventory after those deposits leave. The floor of the `S` increment costs less than 10^-8 ugnot per budget. Whole-unit payouts cost each deposit at most 1.0000001 ugnot per snapshot over its whole life. The worst measured values were 6.6 × 10^-10 ugnot for the index floor and 1.000000000001 ugnot per deposit per snapshot.

## Verification

- The regression tests now require exact equality. Bob and Carol receive the same payouts with and without early claims, and so does Carol in the little-owned-inventory case.
- The model replay of 200 random sequences of 1,500 operations, with 7,947 extra claims, shows zero difference for every provider and for the treasury.
- The vault code matches the integer model exactly over a 1,700-operation comparison.
- We broke the new rules on purpose: a claim that settles again, a claim that removes a zero deposit, a settle that keeps a stale `claimed`, a settle that credits earnings twice, and a cleared side that keeps its `U`. The tests catch every one.

As before, the implementers and reviewers worked from our own specification and the 2020 paper, without the Liquity v2 source.

## What we changed in how we test

Both of the review's runs passed every conservation invariant: shares and collateral added up. A model that faithfully reproduces a flawed specification passes too, and ours did. What caught the problem was a property about fairness between two histories, not a property of one history.

So our tests and the model now check one more invariant: claiming collateral that a provider has already earned cannot change that provider's, or anyone else's, entitlement to future distributions.

## Update (2026-12-14): claims and budgets in the current code

The December 14 revision kept the claim rule and changed the allocation of the incentive budget. The [Onyx router](https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/v2/router) also reports how much of each outstanding claim came from sales and how much came from the budget. [What a vault claim pays](/blog/what-a-vault-claim-pays/) reconciles both amounts to one transfer. The [share-time calculation](/blog/vault-offers-and-share-time/) determines who earns the reward.

- **Claims.** The sale component still pays the uncollected gain plus pending sale credits. A claim clears the amounts it pays and advances the record of gains collected. It leaves a live deposit's principal and share-time snapshot intact.
- **No settlement merge.** Settlement no longer merges the YES and NO shares that the sides have for sale, so it no longer drives a side to its one-share floor just before the budget is divided. That merge is what made the effect in this post large. A side can still reach the floor through sales, and the tests below cover that case.
- **Budget.** The budget is no longer a gain-only update of $S$, divided by owned inventory at settlement. It is allocated once, at the close, by share-time: shares supplied times seconds supplied. The sides split it by average owned inventory times the lifetime price, and each provider receives its part of its side's share-time. The participation floor of 10^-18 share now applies to a side's average owned inventory over the market's life. The bounds above on the floor of the $S$ increment applied to budgets in $S$, and budgets no longer use $S$.
- **Tests.** The model's replay now runs on two sides that share one clock and one budget: 200 histories, 224,005 operations and 6,649 inserted claims, with no difference for any provider or the treasury. At the 200 settlements, 312 sides were at their one-share floor. An adapted version of the regression test above, with two providers, both sides sold down to three shares and an 80,500 ugnot budget, requires exactly equal payouts with and without extra claims. The treasury receives at most 10 ugnot of rounding.
- **After the last claim.** Claims still leave live deposits and their snapshots alone. The router can now [remove a completed record](/blog/when-a-vault-position-can-disappear/) once neither of the owner's two stakes holds a deposit, even a fraction of a share, pending collateral or an unrealized share of the incentive. `VaultPositionClosed` records the final scores. A later `ScoreOf` query returns zero for that account in the market.
