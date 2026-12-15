---
title: "What the next share costs"
description: "A bid paid one coin for three shares, then one coin for a single share. The arithmetic behind those two fills, how providers divide the proceeds and where a route stops."
pubDate: 2026-12-14
order: 3
---

A buyer puts up 12 coins for 20 YES shares. You offer to sell one share. The order book says it will pay nothing and refuses the trade. You sell three shares instead, for one coin. Then you offer one more share to the very same bid. This time the book pays a coin.

The buyer never changed the price. Nor did the market move. What changed was how much the order had already paid.

We ran both sales on a local Gno development chain. This article follows the amounts in the transactions, then looks at a different question: when several people supply the same price, which of them earns the next coin? All the code discussed here is development code. We have not deployed it to production.

## One bid, two sales

A coin here is the smallest unit we transfer, one `ugnot`. The bid offers $12/20=0.6$ coin per share. It pays for the total number $Q$ of shares it has acquired so far, rounded down. Each seller receives the increase in the total:

$$
B(Q)=\left\lfloor Q\frac{12}{20}\right\rfloor,\qquad
\text{payment for }q=B(Q+q)-B(Q).
$$

| Shares sold so far | New shares offered | Total due if filled | Payment for the new lot |
| ---: | ---: | ---: | ---: |
| 0 | 1 | 0 | 0, so no trade |
| 0 | 3 | 1 | 1 |
| 3 | 1 | 2 | 1 |

The first sale leaves 0.8 of a coin unpaid. The fourth share adds 0.6 and takes the total past the next whole coin. It makes no difference whether the same person sells that share. The unpaid fraction belongs to the order.

Why not round every lot down and pay the rest to the last seller? Imagine six sellers who each deliver three shares. With separate rounding each would get one coin. A seventh seller could then deliver the last two shares and collect all six coins left in escrow. With cumulative rounding, 18 shares have already cost ten coins. The order pays two coins for the last two shares.

Neither arrangement divides a coin. The cumulative rule bounds the difference between the price of **any one fill** and its exact fractional price to less than one coin. It also bounds the difference for **all the fills together** to less than one coin. The second bound is lost if we round each payment from scratch. When all 20 shares arrive, the order has paid exactly 12 coins.

This is a bound in coins, not in percent. Getting one coin for three shares is a poor exchange rate for a seller who expected 0.6 per share. Small lots make this distinction especially visible.

## Reversing the trade

An ask sells shares. It collects the cumulative price rounded **up**. At 4,000 basis points, or 0.4 coin per share, the total for $Q$ shares is $A(Q)=\lceil 0.4Q\rceil$. Consider an ask with five shares.

| Purchase | Total collected | Extra payment |
| --- | ---: | ---: |
| First share | 1 | 1 |
| One more share, if sold alone | 1 | 0, so no trade |
| All four remaining shares together | 2 | 1 |

A zero quote does not mean the shares are free. The buyer has to take a lot with a positive payment. On a pooled level, the second buyer can take two, three or four shares for one coin. A sweep takes the largest affordable lot. On an individual order for the same five shares, the buyer must take all four remaining shares.

There are two kinds of book in Gaze. That matters when the last share would have no price.

- **Individual orders.** A maker locks an exact amount of collateral or an exact number of shares for one order. A partial purchase cannot collect the order's entire price while leaving shares in escrow. The buyer can take the whole remainder instead.
- **Pooled levels.** Several providers can put shares up for sale at one price. Suppose they offer only two shares at 4,000 bps. Selling the first for one coin covers both. The second is still in custody, but no buyer can take it by itself. The level disappears from the executable asks. A provider can withdraw the share or add more shares to make another paid trade possible.

`AskInfo` reports inventory. `BestAsk` and `AskDepth` report what the book can offer for a positive payment. A wallet should use `QuoteFillAsk` to size a direct payment rather than multiplying the displayed price by the quantity and rounding again.

## What the node recorded

We used `gnodev` built from gnolang/gno at `a9d308e`, with one test account as both maker and taker. The transactions check custody, accounting and the order in which calls take effect. They do not measure demand or trading profit. The amounts below exclude network fees.

| Local block | Message | Result |
| ---: | --- | --- |
| 35 | Place the 12-coin bid | 20 shares wanted. This bid ranks above an older, cheaper bid. |
| 37 | Sell three shares through the order router | One order read, one filled, one coin received. Eleven coins remain in escrow. |
| 39 | Sell one share directly | One more coin received. Ten remain in escrow. |
| 41 | Claim the shares as maker | Four shares returned to the account. |
| 43 | Cancel the rest | Ten coins refunded. The older bid remains listed. |
| 45 | Offer five shares in the pooled book | The best ask is 4,000 bps for five shares. |
| 47 | Buy one share directly | One coin paid. Four shares remain. |
| 49 | Send two coins to sweep the asks | Four shares bought for one coin. The other coin returned to the payer. |
| 51 | Claim as provider | Two coins collected. The book's collateral balance returns to its earlier value. |

The account used a direct fill after a routed sale and a sweep after a direct purchase. Neither change of entry point reset the running total. These heights identify one local run; other runs need not put the messages in the same blocks.

## Who earns a pooled payment?

The buyer sees one ask. The providers supplied it at different times. Their share of a payment depends on the inventory each still owns **just before that fill**.

For a separate arithmetic example, take a price of 3,500 bps. Bob lists five shares and Alice lists two. A buyer takes three. The total charge is $\lceil 3\times0.35\rceil=2$ coins. Bob earns five sevenths of the payment and keeps five sevenths of the four shares left.

Carol now adds one share. The book holds five shares. Another buyer takes all five. Eight shares have sold for a total of $\lceil 8\times0.35\rceil=3$ coins, so this buyer pays just one. Carol earns one fifth of it. Bob's inventory before that fill was $20/7$ shares out of five. His two payments add up to

$$
\frac{5}{7}\times2 + \frac{20/7}{5}\times1 = \frac{10}{7}+\frac{4}{7}=2.
$$

Bob can collect two coins. Alice has earned four fifths and Carol one fifth. The third coin stays in the book against their fractional balances. Giving it to whoever claims last would change their payouts just because they called in a different order.

The fractions matter even if the next trade takes place on a new cycle at the same price. When a level runs out, new providers can open it at once. The new inventory starts a new invoice. Earlier providers keep their right to the proceeds of the old one. An old claim does not reach into the new inventory. When the last old position settles, the book no longer needs that cycle's accounting record.

### How the book reads a position

A fill changes the amount left and the proceeds earned at the level. It does not visit all providers. Between changes of membership, every deposit shrinks in the same proportion. When a provider joins or withdraws, the book records that proportion and the payment per unit of inventory for the interval that just ended. Each position remembers the values when it joined or last changed its deposit.

Two details matter for the arithmetic:

1. A preview includes the current interval exactly as a withdrawal would. A balance that shows a whole share cannot be treated as exhausted just because the position has not yet recorded the latest interval.
2. A claim does not start a new interval. It pays whole coins and keeps the remaining fraction with its owner. A withdrawal of all whole shares is different. It gives up the inventory fraction, which the book does not hand to the last provider. Unassigned inventory stays reserved when the last provider leaves.

The implementation uses integer arithmetic, not exact fractions. It keeps $10^{18}$ accounting units per share or coin and rescales the running product when it becomes small. The tests include thirds, sevenths, deposits between fills and providers who return after many refills. A tiny rounding difference near a whole unit can still matter. The book caps withdrawals at inventory and payments at unpaid proceeds. A fraction that never reaches a whole unit does not pay out.

## Which prices can a route reach?

An individual order with a ratio of 12 to 20 and another with a ratio of 3 to 5 have the same price. Within one side of a market the earlier one gets priority. Two different ratios can also display the same price in basis points. The router compares the ratios before rounding them for display.

For positive amounts below $2^{63}$, two distinct ratios differ by more than $2^{-126}$. Write them as $a/b$ and $c/d$. Their difference in absolute value is $|ad-bc|/(bd)$. The numerator is an integer of at least one and the denominator is less than $2^{126}$. So storing the integer part of the price times $2^{128}$ preserves the order of distinct prices. The placement number breaks ties. The router can read a price-ordered index instead of rebuilding the book from past orders.

The two books also have different stopping rules. Onyx exposes [individual orders](https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/v2/pmrouter) and [pooled levels](https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/v2/orderbook) through separate realms. The [policy buy](/blog/when-a-buy-creates-a-second-position/) walks only the pooled book. Here is how to read a limit on each path:

| Rule | Individual orders | Pooled levels |
| --- | --- | --- |
| Maximum work in one book walk | Inspect up to 100 entries and fill up to 50 | Visit up to 16 prices |
| Price limit | Ceiling on asks or floor on bids | Ceiling on asks or floor on bids |
| Zero price limit | No price restriction | Skip the book |
| Read the next page | Pass back the order cursor | Pass back the last price |

An expired order, an all-or-nothing order that is too large, and a partial fill that would pay nothing can all use up work without producing a fill. On the individual book, a page may even be empty while its cursor says there is more to read. Removing an expired listing from the index does not collect the maker's money. The maker still cancels the order to get the escrow back.

On the local node the 12-for-20 bid passed a seller's floor of 6,000 bps and failed a floor of 6,001 bps. The first sale still paid just one coin for three shares. The floor compares the **posted ratio** with the limit. It does not promise that the rounded payment divided by the lot size meets that ratio.

`QuoteOrderFills` reports the result for the individual book, what is left and whether the walk stopped at the quantity, price, fill limit, scan limit or end of the book. It does not price the rest of the route. If the walk hits a limit, an unread order might beat the AMM. A seller who cares about the total should set a minimum on the combined output. [The AMM sale calculation](/blog/best-amm-sale-split/#what-changed-in-both-routers) explains how the remaining shares turn into collateral and why some may stay with the seller.
