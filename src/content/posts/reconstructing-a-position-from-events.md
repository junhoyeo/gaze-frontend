---
title: "Reconstructing a position from events"
description: "A query for block 3 returned reserves at block 92. We recover the earlier state and account for a one-unit remainder."
pubDate: 2026-12-16
order: 4
---

We asked a local Gno node for the reserves of a market at height 3. It returned 994,129,422 YES and 1,006,024,894 NO. The transaction that opened the market at height 3 had put exactly one billion units on each side.

The response itself contained a clue. Its execution context reported height 92.

## Two ways to read the same market

We repeated the query without a height. The two responses agreed, down to the last unit. Both differed from the [pool checkpoint](https://github.com/junhoyeo/gaze/blob/a34e497724b4c4574cad38c4173d93e0fb9cf519/r/gaze/amm/history_snapshots.gno#L43) emitted at creation.

| Source | YES reserve | NO reserve |
| --- | ---: | ---: |
| Committed event at height 3 | 1,000,000,000 | 1,000,000,000 |
| Query requesting height 3 | 994,129,422 | 1,006,024,894 |
| Current query at height 92 | 994,129,422 | 1,006,024,894 |

On the [Gno revision we tested](https://github.com/gnolang/gno/commit/9956370d367859acac54491ab8b6a57022ed8662), asking for an earlier height did not restore an earlier version of the realm's objects. A price chart built by repeating that query could display today's reserves at every historical point.

We used committed execution events for the sequence of states and current reads for an independent check at the end. That distinction matters even for an account that made only three trades.

## One unit came back

We can reconstruct the opening trades from a separate run of the same local fixture. The first purchase spent 10,000,000 ugnot for 19,827,462 raw YES units. The owner then offered half the position for sale. The [sale receipt](https://github.com/junhoyeo/gaze/blob/a34e497724b4c4574cad38c4173d93e0fb9cf519/docs/evidence/2026-12-14-pinned-live-native.json) contains two quantities that look interchangeable until the next trade.

| Entry | Raw YES units |
| --- | ---: |
| Submitted for sale | 9,913,731 |
| Consumed by the pool route | 9,913,730 |
| Returned to the seller | 1 |

The sale paid 4,975,106 ugnot. The owner retained 9,913,732 YES. In the history run the account held those same 9,913,732 units at height 88. A [purchase at height 89](/blog/what-a-trade-simulation-can-tell-you/) added 1,981,740 YES for 1,000,000 ugnot. The replay therefore ended at 11,895,472 YES. An independent position read at height 90 returned that exact number and zero NO.

Subtracting the submitted amount instead would leave the ledger one unit short. Valuing that unit at the bid price would miss a second discrepancy: the ledger would assign the wrong cost to the units sold.

## Carrying the remainder into cost

We used a weighted average for each outcome in each block. The calculation groups acquisitions before disposals within a block. This is an accounting convention, not a claim about transaction order. Given $Q$ units with a known remaining cost $C$, we assign a disposal of $q$ units the cost

$$
 D=\left\lfloor\frac{Cq}{Q}\right\rfloor.
$$

We keep $C-D$ with the remaining units. Disposing of the entire lot then consumes its full residual cost. For this sale the distinction is particularly easy to see: exactly half the lot would carry 5,000,000 ugnot of cost. Selling one unit less carries 4,999,999.

To mark the remaining position we used the [pool spot price](https://github.com/junhoyeo/gaze/blob/a34e497724b4c4574cad38c4173d93e0fb9cf519/p/gaze/feehook/feehook.gno#L329). The NO reserve divided by the sum of the reserves in the first table gives the YES price. Multiplying by 10,000 and rounding down gives 5,029 basis points.

| Calculation | ugnot |
| --- | ---: |
| Realized result: 4,975,106 less 4,999,999 | −24,893 |
| Remaining cost after the sale | 5,000,001 |
| Remaining cost after the next buy | 6,000,001 |
| Value of 11,895,472 YES at 5,029 basis points, rounded down | 5,982,232 |
| Unrealized result | −17,769 |

The two losses sum to 42,662 ugnot. We can check the sum without choosing a cost convention: the owner spent 11,000,000, received 4,975,106 and held a position marked at 5,982,232. The difference is the same. The mark excludes the price impact of selling the position. We account for gas, storage changes and funded rewards separately.

## What a balance cannot recover

A share transfer can move inventory into a vault or a pooled ask without changing the owner. A sale from that inventory can change ownership without another call by the depositor. A subsequent claim moves collateral the account has already earned. Reconstructing these cases takes [ownership events](https://github.com/junhoyeo/gaze/blob/a34e497724b4c4574cad38c4173d93e0fb9cf519/docs/LIVE-ACCOUNTING.md), [book checkpoints](https://github.com/junhoyeo/gaze/blob/a34e497724b4c4574cad38c4173d93e0fb9cf519/r/gaze/orderbook/history_snapshots.gno) and [vault checkpoints](https://github.com/junhoyeo/gaze/blob/a34e497724b4c4574cad38c4173d93e0fb9cf519/r/gaze/router/history_snapshots.gno) in addition to trade receipts.

The two runs used distinct local deployments. The [local reconciliation](https://github.com/junhoyeo/gaze/blob/a34e497724b4c4574cad38c4173d93e0fb9cf519/docs/evidence/2026-12-14-vault-accounting.json) indexed through height 90. We checked through 92 for intervening transactions before comparing the results. There were none. That is evidence about this run. It does not establish complete historical coverage of Onyx.

An index that begins after the first purchase may still reconstruct the correct share count. It still lacks the price paid for those shares. In that case we can report the balance and leave the acquisition cost unknown. A zero opening cost would turn the next sale into fictitious profit.
