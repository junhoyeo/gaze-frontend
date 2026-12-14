---
title: "Vault prices in a moving market"
description: "We replayed Gaze's vault sale rule on two 12-hour windows of measured Kalshi quotes, with a modeled pool, modeled buyers and a modeled lag. What router buyers gave up, when lag let fills fall below the mid, how each side compared with holding, and what a partial offer and a turnover cap change."
pubDate: 2026-12-14
order: 4
---

[Vault offers and share-time incentives](/blog/vault-offers-and-share-time/) described how each side of Gaze's vault prices an offer. A side sells at the highest price the pool showed in the last 1,800 seconds, plus half the router's spread. It sells only while the pool's thinnest reserve over that time covers everything the side offers. Below, this all-or-nothing rule is called the whole-offer check. That post left open how often the vault would fill at that price in real markets, and what providers would earn.

This post reports a replay that runs the rule on measured price paths. A modeled Gaze pool follows the mid-quote of one settled Kalshi market, the average of its best bid and best ask, through two 12-hour windows, one quiet and one volatile. Modeled buyers arrive at random and buy through the router, which fills from the vault first and sends the rest to the pool's automated market maker (AMM). The replay runs the current rule and several alternatives on the same orders.

Only the price path is measured. The pool, its depth, its lag behind the outside price, the vault inventory, the buyers and their orders are all modeled. The results describe this model on two windows of one market. They are not a forecast for Gaze markets, and no number below was measured in a Gaze market. Gaze is an experimental protocol in development. The study changed no production code and no protocol rule. It made no transaction and simulated no attack.

The main results:

- **Fills.** Router buyers took the vault whenever it had an offer. It filled 79.3 to 82.3 percent of their collateral in the liquid pool and 33.0 to 33.3 percent in the thin pool, where its smaller inventory sold out. Buyers who compared the vault with a direct AMM buy never used it in the liquid pool. In the thin pool they sent it 15.4 to 18.0 percent of their collateral.
- **Buyer cost.** The vault's fills to router buyers averaged 103.2 to 106.4 basis points (bps) above the measured mid in the quiet window and 147.7 to 168.1 bps above it in the volatile window. On orders with a vault fill in the liquid pool, these buyers got 1.83 percent (quiet) and 3.03 percent (volatile) fewer shares than they would have received from a direct AMM buy.
- **Lag.** With the pool on time, no fill was below the mid. That follows from how the model is built. With the pool 60 seconds late, 1.6 to 4.0 percent of fills in the volatile window were below the mid. With the pool 300 seconds late, 4.7 to 13.2 percent were, and the lowest was 516 bps below.
- **Each side against holding.** The price move, not the premium, set each side's result. In the volatile window, with no refills and no lag, the YES side ended 30.74 percent (liquid pool) and 38.96 percent (thin pool) of its starting value below holding its shares. The NO side ended 58.49 and 59.56 percent above.
- **Depth and turnover.** With hourly or five-minute refills, a partial offer sold from a large vault that the whole-offer check kept out of both windows. It offered up to the depth instead of nothing. A turnover cap, which limits a side's sales over 30 minutes to the depth, refused no order at the baseline order rate. At 20 times that rate with refills every 5 minutes, it refused 30.5 to 33.9 percent of orders. Without it, a side's sales within 30 minutes reached 4.28 to 6.72 times the depth.

## What is measured and what is modeled

Prices below are in basis points (bps) of one unit of collateral. A YES price of 6,150 bps is 0.615 units per share, or a 61.5 percent probability. A unit is one collateral token, and one share pays one unit at resolution if its side wins.

| Part of the replay | Source | What it is |
| --- | --- | --- |
| Outside price | Measured | One-minute candles of the Kalshi market `PRES-2024-DJT`. The replay keeps the closing best YES bid and ask of each minute and uses their average, the mid |
| The two windows | Measured | Chosen from hourly candles of the same market by a fixed rule |
| Pool and its depth | Modeled | A constant-product YES/NO pool with a chosen depth |
| Pool tracking | Modeled | Arbitrage moves the pool to each measured mid at once, 60 seconds late or 300 seconds late |
| Buyers | Modeled | Random buy orders, and two ways of choosing between the vault and the AMM |
| Vault inventory and refills | Modeled | A starting inventory per side, refilled on a schedule or never |
| Sale rule, AMM buy and fee | Gaze rules | The vault offer, the spread, the invoice, the AMM buy and the default fee follow Gaze's development code |

### The two price windows

Kalshi serves market data from public endpoints that need no account ([market data quick start](https://docs.kalshi.com/getting_started/quick_start_market_data)). `PRES-2024-DJT`, "Will Donald Trump or another Republican win the Presidency?", is a binary market with whole-cent prices. It opened on 2024-10-04 and settled YES on 2025-01-20. Its data came from Kalshi's [historical endpoints](https://docs.kalshi.com/getting_started/historical_data), which serve markets archived from the live data set: [historical market candlesticks](https://docs.kalshi.com/api-reference/historical/get-historical-market-candlesticks) with 60-minute periods from 2024-10-04 12:00 to 2024-11-07 00:00 UTC, and with 1-minute periods for each window. We captured them on 2026-12-13 at 21:44 UTC.

A fixed rule chose the windows:

1. A candidate is a run of 12 consecutive hourly candles, each one hour after the last, whose closing mids all lie between 10 and 90 percent. There were 214 candidates.
2. Realized volatility is the square root of the sum of the squared hourly changes in the midpoint, in bps. The 12 changes include the one into the first hour, so the calculation uses 13 hourly closes. The candidates' quartiles were 141, 200 and 265 bps.
3. The volatile window is the candidate with the highest realized volatility. The quiet window is the one with the lowest, among candidates whose volume is at least the median. Ties go to the earlier window.

| Window | UTC | Realized volatility | Mid in the window |
| --- | --- | ---: | --- |
| Quiet | 2024-10-28 18:00 to 2024-10-29 06:00 | 100 bps | 60.5 to 62.5 percent |
| Volatile | 2024-11-05 15:00 to 2024-11-06 03:00 | 1,836 bps | 54.5 to 82.0 percent |

At minute closes, the YES bid-ask spread was 1 cent in 708 of the quiet window's 709 minutes with a candle, and 2 cents once. In the volatile window it was 1 cent in 588 of 720 minutes and 2 to 4 cents in the other 132. The volatile window covers US election day and the first hours of the count. The minute data of each window also cover the 2 hours before it, so that windows of up to 2 hours are full when the replay starts.

The price data leave out three things:

- **Quotes inside a minute.** Only the closing quote of each minute is kept. A minute without a candle, 11 in the quiet window and none in the volatile one, keeps the previous quote.
- **The bid and the ask as prices.** Quotes are whole cents, so the mid moves in steps of 50 bps. Every premium below is computed against the mid. A buyer on Kalshi would have paid the ask, about half a cent above the mid.
- **Size.** No trade sizes, order book depth or fills enter the replay, and volumes only choose the windows. The modeled pool's depth is a parameter. It is not inferred from Kalshi's order book.

Kalshi is a central limit order book in US dollars. The replay uses its quotes only as the outside price that arbitrage brings the modeled pool to.

## The modeled market

### Pool, arbitrage and lag

The pool holds reserves $r_{\text{yes}}$ and $r_{\text{no}}$ whose product is fixed at $L^2$. The depth parameter $L$ is a modeled choice. As in Gaze's pool, the YES probability is the NO reserve's share of both reserves:

$$
p = \frac{r_{\text{no}}}{r_{\text{yes}} + r_{\text{no}}}
$$

At each measured candle, arbitrage moves the pool along its product to the measured mid, without a fee. In the base case this happens at the candle time. In the lag cases it happens 60 or 300 seconds later. Between candles only the modeled buys move the pool, and their price impact stays in the vault's window until it ages out.

Each vault fill is valued at its **mark**, the measured mid at the time of the fill. For NO, the mark is 10,000 bps minus the YES mid. A lagged pool can therefore put the vault's offer on the wrong side of the mark.

A direct AMM buy splits the collateral into YES and NO and swaps the unwanted side into the pool. The buyer receives the collateral amount in the wanted side plus the swap output. The fee is Gaze's default fee after its 48-hour bootstrap window: 10 bps, plus a skew fee of up to 80 bps that grows with the square of the distance from even odds, plus an asymmetric fee of up to 20 bps. The router does not send a swap with more than 1,200 bps of price impact to the AMM. That limit never stopped an order in this replay.

The vault's window copies the pool's ring of 13 slots: 12 intervals of 150 seconds, which make up the 1,800 seconds, and the current interval. It records the state before and after every pool change. [Vault offers and share-time incentives](/blog/vault-offers-and-share-time/) explains the ring. Besides the high and the low, the ring gives the **window depth**: the smallest reserve on either side of the pool over the window, which the depth check compares with the offer.

### Pools and inventory

| Pool | Depth $L$ | Inventory per side | Inventory over the smaller reserve at the window start |
| --- | ---: | ---: | --- |
| Liquid | 20,000 | 4,000 | 0.26 (quiet), 0.23 (volatile) |
| Thin | 2,500 | 1,500 | 0.77 (quiet), 0.70 (volatile) |
| Large vault | 2,500 | 2,500 | 1.29 (quiet), 1.16 (volatile) |

Amounts are in units, and all of them are modeled. The large vault sits in the thin pool. At the window start, the smaller reserve of the liquid pool was 15,492 units in the quiet window and 17,195 in the volatile one. For the thin pool it was 1,936 and 2,149. The smaller reserve moves with the price and with buys, so the ratios hold only at the window start. Expected demand per side, about 2,300 units of collateral per window at the baseline order rate, is close to the value of the liquid vault's inventory. A vault can sell out without refills.

Each side holds an integer number of base units of shares and offers all but one base unit, as the vault does. Without refills a side only shrinks. With refills, providers top each side up to its starting inventory every 6 hours, every hour or every 5 minutes. They pay exactly the measured mid at that moment, with no fee, split or cooldown. Providers never withdraw.

### Buyers and orders

Orders are buys only. In the baseline flow they arrive at random, with a mean gap of 10 minutes, about 72 per window. Each buys YES or NO with equal probability, for an amount between 10 and 200 units drawn log-uniformly. Arrival times, sides and amounts come from SHA-256 of a seed, so every rule sees the same orders. Twenty seeds give 1,439 orders per case. A stress flow with a mean gap of 30 seconds, 28,996 orders per case, exists only to test the turnover cap.

The replay models two kinds of buyers:

- **Router buyers** call the router's `Buy`. It fills from the vault first, at the vault's offer, and sends the rest to the AMM.
- **Comparing buyers** compare that result with a direct AMM buy of the whole amount and take whichever gives more shares.

Neither kind splits orders, sets a minimum output or knows anything about future prices.

### How to read the numbers

A case fixes the window, pool, buyer type, pricing rule, refill schedule, order flow and lag. Each value pools the 20 seeds of a case: numerators and denominators are summed over the seeds before the ratio is taken.

| Metric | Numerator | Denominator |
| --- | --- | --- |
| Vault share | Collateral paid to the vault | All order collateral |
| Orders filled | Orders that bought from the vault | All orders, 1,439 per baseline case |
| Premium over the mid | Gross receipts minus the sold shares' value at their marks | Shares sold; in bps |
| Receipts over mark value | Gross receipts | The sold shares' value at their marks; shown minus 1 |
| Fills below the mid | Vault fills priced below their mark | All vault fills |
| Buyer shares against a direct AMM buy | Shares received, on orders with a vault fill | Shares a direct AMM buy of the same amounts would have given; shown minus 1 |
| No offer, by reason | Orders whose side offered nothing because of the depth check, the turnover cap or a sold-out side | All orders |
| Peak 30-minute sales over depth | A side's sales over the last 1,800 seconds, at a fill | The window depth at that fill; the tables show the highest ratio in any seed |
| Against holding, percent | The side's result against holding, defined [below](#each-side-against-holding) | The side's starting inventory at the mid at the window start |

The premium and the receipts are gross amounts at the time of sale. They are not returns to providers.

## A worked order

This example applies the replay's formulas to one state we chose. It is arithmetic, not a replay result and not a measurement.

Suppose the mid is 61.5 percent, inside the quiet window's range, and the pool sits there with no lag. Twenty minutes earlier the mid was 62.0 percent, and it was never higher in the window, so the YES window high is 6,200 bps. The router's spread for a price $b$ in bps is $s(b) = 100 + \lfloor 400 \, \lvert b - 5000 \rvert / 5000 \rfloor$, and the vault adds half of it to the high:

$$
s(6{,}200) = 100 + \left\lfloor \frac{400 \cdot 1{,}200}{5{,}000} \right\rfloor = 196,
\qquad
6{,}200 + \left\lfloor \frac{196}{2} \right\rfloor = 6{,}298 \text{ bps}
$$

The YES offer is 148 bps over the mid: 50 bps from the earlier high and 98 bps of half spread.

A buyer brings 100 units for YES. One unit is $10^6$ base units, and the vault sells whole base units of shares.

- **Through the router**, the vault sells $\lfloor 10^{8} \cdot 10{,}000 / 6{,}298 \rfloor = 158{,}780{,}565$ base units, or 158.78 shares. The invoice rounds up to exactly 100 units, so nothing is left for the AMM.
- **Directly from the liquid pool**, at $L = 20{,}000$, the pool holds 15,824.24 YES and 25,277.68 NO, and the fee is 20 bps. The buy splits 100 units into 100 YES and 100 NO and swaps the 100 NO, less the fee, for 62.23 YES. The buyer gets 162.23 YES, and the pool reports a YES probability of 61.68 percent, rounded down to basis points.

At the mid, 100 units would buy 162.60 shares. Each route falls short of that by a different amount:

| Route for 100 units | YES shares | Shortfall against 162.60 | Value of the shortfall at the mid |
| --- | ---: | ---: | --- |
| Direct AMM buy, liquid pool | 162.23 | 0.37 | 0.23 units: fee and price impact |
| Vault, through the router | 158.78 | 3.82 | 2.35 units: the vault's premium |

The router buyer gets 3.45 fewer shares than the direct AMM buy, 2.13 percent fewer. At the mid those shares are worth 2.12 units. That is the buyer's opportunity cost for this order: what the fill costs against the better route the buyer did not take. The vault side receives 100 units for shares worth 97.65 at the mid, a gross premium of 2.35 units at the time of sale. The premium is the buyer's opportunity cost plus the 0.23 units the AMM would have charged.

In the thin pool, at $L = 2{,}500$, the same state has 1,978.03 YES and 3,159.71 NO. The AMM's price impact is larger, so the gap closes:

| Order | Vault, through the router | Direct AMM buy, thin pool | Router against direct AMM |
| --- | ---: | ---: | ---: |
| 100 units | 158.78 | 160.56 | -1.11% |
| 200 units | 317.56 | 317.53 | +0.01% |

For the 100-unit and 200-unit direct purchases, the pool reports YES probabilities of 62.96 and 64.35 percent, rounded down to basis points. At 200 units the vault gives 0.03 more shares, so a comparing buyer would take it.

We repeated the calculation in steps of 0.01 unit over the modeled order range of 10 to 200 units. In the thin pool the first order size at which the vault gave at least as many shares as a direct AMM buy depended on the high:

| Window high | Gap above the mid | Offer | First matching size |
| ---: | ---: | ---: | ---: |
| 6,150 bps | 0 | 6,246 bps | 125.06 units |
| 6,200 bps | 50 bps, half a cent | 6,298 bps | 199.07 units |
| 6,250 bps | 100 bps, one cent | 6,350 bps | None up to 200 |

In the liquid pool the direct purchase gave more shares at all three highs and at every size we checked. This matches the pattern in the replay: comparing buyers used the vault only in the thin pool, mostly on large orders.

## Fills, premiums and buyer cost

These are results for the current rule with no lag and no refills. The window names a measured price path. The pool, the buyers and everything else in a row are modeled.

| Window, pool, buyers | Vault share | Premium over the mid | Buyer shares against a direct AMM buy |
| --- | ---: | ---: | ---: |
| Quiet, liquid, router | 79.3% | 106.4 bps | -1.83% |
| Quiet, thin, router | 33.0% | 103.2 bps | +0.18% |
| Quiet, thin, comparing | 18.0% | 117.0 bps | +1.28% |
| Volatile, liquid, router | 82.3% | 168.1 bps | -3.03% |
| Volatile, thin, router | 33.3% | 147.7 bps | -0.76% |
| Volatile, thin, comparing | 15.4% | 112.8 bps | +1.10% |

Two kinds of case are left out of the table. Comparing buyers in the liquid pool sent the vault nothing in either window. The large vault never had an offer for either kind of buyer. In the six cases shown, gross receipts were 2.06 to 3.37 percent above the sold shares' value at their marks.

- **Inventory set the router buyers' fills.** Router buyers took every offer, so their vault share followed the inventory. They bought from the vault on 80.0 percent (quiet) and 83.2 percent (volatile) of orders in the liquid pool, and on 34.3 and 34.2 percent in the thin pool. The liquid vault sold 92.1 percent (quiet) and 92.5 percent (volatile) of the starting inventory of both sides. The thin vault sold all of it and had no offer for 65.7 and 65.8 percent of orders. By seed, the liquid vault's share of router collateral ranged from 55.0 to 100 percent in the quiet window and from 58.9 to 100 percent in the volatile one.
- **No fill below the mid, by construction.** When the pool takes every measured mid at once, the 30-minute window always contains the mark, so the offer is at least the mark plus half the spread. This is a consequence of the model. It says nothing about protection against outside price moves, the spread or lag. The lowest premium of any single fill was 96 bps in the quiet window and 68 to 72 bps in the volatile one.
- **The high added little while prices were quiet.** Compared with a rule that adds half the spread to the current pool price, on the same orders, the 30-minute high added 5.0 to 7.3 bps to router buyers' average premium in the quiet window and 66.6 to 81.6 bps in the volatile one.
- **In the liquid pool, the vault cost router buyers shares.** There a direct AMM buy costs only the fee and a small price impact. Routing through the vault gave router buyers 1.83 percent fewer shares in the quiet window and 3.03 percent fewer in the volatile one. In the thin pool, the same comparison came to +0.18 and -0.76 percent.
- **Comparing buyers took the vault for large orders.** In the thin pool they bought from the vault on 8.4 percent (quiet) and 7.2 percent (volatile) of orders and paid the vault 18.0 and 15.4 percent of their collateral, respectively. On those orders they got 1.28 and 1.10 percent more shares than a direct AMM buy would have given. They declined an available offer on 71.6 and 79.7 percent of all orders.

## Why the window high, not an average

The replay also priced the vault with a TWAP rule and a spot rule, both with the same depth check. The TWAP rule adds half the spread to the time-weighted average YES probability of the last 30 minutes. The spot rule adds it to the current probability. The spot rule is a reference point: a trade just before a purchase can lower its price, which the current rule prevents.

Volatile window, with no lag and no refills:

| Pool, buyers, rule | Vault share | Premium over the mid | Fills below the mid |
| --- | ---: | ---: | ---: |
| Liquid, router, current | 82.3% | 168.1 bps | 0.0% |
| Liquid, router, TWAP | 81.4% | 73.2 bps | 13.2% |
| Liquid, router, spot | 81.5% | 86.5 bps | 0.0% |
| Thin, comparing, current | 15.4% | 112.8 bps | 0.0% |
| Thin, comparing, TWAP | 31.4% | 52.4 bps | 22.2% |
| Thin, comparing, spot | 31.5% | 82.5 bps | 0.9% |

- In the quiet window, the three rules priced within 7.3 bps of each other for router buyers.
- In the rising volatile window, the TWAP trailed the mid. A TWAP vault priced YES below the mid plus half the spread, and NO above it. Even with no lag, 10.0 percent (thin) and 13.2 percent (liquid) of its fills to router buyers were below the mid. Comparing buyers picked out the stale offers: 22.2 percent (thin) and 78.7 percent (liquid) of their TWAP fills were below the mid. The lowest single TWAP fill was 649 bps below the mid. Under the current rule, the lowest fills in these cases were 68 to 70 bps above it.
- In the volatile window's liquid pool, the TWAP vault's receipts from comparing buyers were 1.54 percent below the sold shares' value at their marks. Against the 30-minute TWAP of the measured mid, the same receipts look 1.80 percent above. A TWAP benchmark hides this loss in a trending market. That is why every premium in this post is computed against the mid at the fill.
- The spot rule sold single fills far below the mid in the thin pool, at worst 365 bps (volatile) and 376 bps (quiet) below. Each came after a large AMM buy had moved the pool and before arbitrage moved it back.
- The cost of the current rule was fewer fills to comparing buyers. In the thin pool they sent it 15.4 to 18.0 percent of their collateral, against 26.8 to 31.5 percent under the TWAP and spot rules.

A longer window holds older highs, so the premium grows with the window's length, fastest in the volatile window. For router buyers in the volatile window's liquid pool, the premium rose from 108.2 bps with a 5-minute window to 168.1 bps at 30 minutes and 238.9 bps at 2 hours. Comparing buyers' vault share in the thin pool fell from 28.3 to 15.4 to 3.7 percent in the volatile window, and from 23.7 to 18.0 to 4.9 percent in the quiet one. Router buyers' vault share changed by at most 1.4 points across window lengths.

## When the pool lags the outside price

A real pool reaches a new outside price only when someone trades it there. The lag cases move the modeled pool to each measured mid 60 or 300 seconds after the candle. Marks stay at the measured mid of the fill time.

A step shows the mechanism. This is arithmetic on a made-up price path, not replay output. Suppose the mid has been 50 percent for half an hour and then jumps to 60 percent.

- **Pool on time.** The pool moves to 60 percent at once. The YES window high is 6,000 bps, where the spread is 180 bps, so the YES offer is 6,090 bps, 90 bps above the new mark.
- **Pool 300 seconds late.** For 300 seconds the pool stays at 50 percent. The YES high is still 5,000 bps, and the YES offer is 5,050 bps, 950 bps below the new mark of 6,000 bps.
- **The other side.** The NO side prices from the window's lowest YES probability, 5,000 bps, so it offers NO at 5,050 bps against a NO mark of 4,000 bps. That price stays until the low ages out of the window, 1,801 to 1,950 seconds after the pool leaves 50 percent. In the model, a router buyer of NO takes that offer, because the router fills from the vault first. A comparing buyer goes to the AMM.

So a lag puts fills below the mid only on the side whose price rose, and only until the pool catches up. The replay's validation suite checks this pattern on such a step.

On the measured paths, with the current rule in the volatile window:

| Pool, buyers, lag | Premium over the mid | Fills below the mid | Lowest single fill |
| --- | ---: | ---: | ---: |
| Liquid, router, 0&nbsp;s | 168.1 bps | 0.0% | +70 bps |
| Liquid, router, 60&nbsp;s | 166.4 bps | 1.6% | -106 bps |
| Liquid, router, 300&nbsp;s | 161.7 bps | 5.6% | -516 bps |
| Thin, router, 0&nbsp;s | 147.7 bps | 0.0% | +72 bps |
| Thin, router, 60&nbsp;s | 146.3 bps | 1.6% | -24 bps |
| Thin, router, 300&nbsp;s | 145.2 bps | 4.7% | -24 bps |
| Thin, comparing, 0&nbsp;s | 112.8 bps | 0.0% | +68 bps |
| Thin, comparing, 60&nbsp;s | 112.2 bps | 4.0% | -106 bps |
| Thin, comparing, 300&nbsp;s | 97.8 bps | 13.2% | -516 bps |

- Fills below the mid appeared at both lags and on both sides, whenever the mid moved faster than the pool.
- Comparing buyers in the thin pool were the most exposed, because they took the vault when it was cheap. Their YES premium fell from 97.2 to 51.5 bps at 300 seconds.
- Router buyers' average premium moved by at most 6.4 bps. A lag adds a few cheap fills to many ordinary ones. The YES side, whose price rose during the window, moved most: for router buyers in the liquid pool, its premium fell from 165.9 to 149.9 bps at 300 seconds.
- In the quiet window, the mid moved too little for the lag to matter, and no fill was below the mid at either lag. In five of the six lagged quiet cases with fills, the lowest single fill fell from 96 bps above the mid to the mid itself.
- At every lag in the volatile window, the TWAP rule had a larger share of fills below the mid than the current rule: 10.0 to 78.7 percent.

The 30-minute high keeps a trade inside the pool from lowering the vault's price. It cannot raise the price to an outside level that the pool has not reached yet.

## Each side against holding

YES and NO deposits are separate in the vault, so the replay judges each side on its own. It compares the side's position at the window end with holding its starting inventory to the window end, everything valued at the measured mid:

$$
\text{against holding} = R + (I_{\text{end}} - I_0) \, m_{\text{end}} - C
$$

Here $R$ is the side's gross receipts, $I_0$ and $I_{\text{end}}$ are its inventory at the start and the end, $m_{\text{end}}$ is the side's mid at the window end, and $C$ is what refills cost at the mid at their times. The result splits into three parts:

- **premium at sale:** receipts minus the sold shares' value at their marks;
- **sold shares' mark change:** the sold shares' value at their marks minus their value at the window end;
- **refills' mark change:** the refilled shares' value at the window end minus their cost.

The two tables below show the liquid pool in the volatile window, with router buyers, the current rule and no lag. Amounts are units per window, averaged over the 20 seeds. Because of rounding, the parts can differ from the total by 0.1.

| Volatile window, no refills | YES side | NO side |
| --- | ---: | ---: |
| Premium at sale | 57.1 | 67.4 |
| Sold shares' mark change | -764.1 | 927.0 |
| Against holding | -707.0 | 994.3 |
| Percent of starting value | -30.74% | 58.49% |

The YES side started with 4,000 YES, worth 2,300 units at the window's opening mid. Router buyers bought 86.0 percent of them for 2,112.4 units. At their marks those shares were worth 2,055.3 units, so the premium at sale was 57.1. The mid then rose, and at the window end the shares the side had sold were worth 764.1 units more than at their sales. The side ended 707.0 units below holding, 30.74 percent of its starting value. The NO side sold shares whose price then fell, and ended 994.3 units, 58.49 percent of its starting value, above holding. On both sides the premium was a few percent of the starting value. The price move set the result.

| Volatile window, hourly refills | YES side | NO side |
| --- | ---: | ---: |
| Premium at sale | 59.5 | 146.7 |
| Sold shares' mark change | -773.3 | 1,258.5 |
| Refills' mark change | 735.2 | -1,171.7 |
| Against holding | 21.5 | 233.6 |
| Percent of starting value | 0.93% | 13.74% |

Hourly refills, bought at the mid, kept each side's inventory near its start. The price move on sold shares was then mostly offset by the same move on refilled shares. Beyond the premium, what remains is the mark change between each sale and the next refill.

In the quiet window, where the mid ended one cent below where it started, every part was small. Without refills, the YES side had a premium at sale of 35.6 and a sold shares' mark change of 22.9, and ended 58.4 units, 2.34 percent of its starting value, above holding. The NO side had 42.8 and -35.9 and ended 6.9 units, 0.46 percent, above holding. With hourly refills, the two sides ended 1.41 and 4.66 percent above holding.

The thin pool showed the same pattern. In the volatile window without refills, its YES side ended 38.96 percent below holding and its NO side 59.56 percent above. With hourly refills, both ended above holding, by 2.60 and 35.21 percent. In the quiet window without refills, its YES and NO sides ended 3.20 and 0.12 percent above holding.

A 300-second lag changed these results by at most 0.27 percentage points of the starting value, because the premium is a small part of them. In this comparison, refills cost exactly the mid, with no fee, split, sale of the other side or cooldown, and no settlement value is used.

## Whole or partial depth, and a turnover cap

The current rule checks depth all or nothing. A side offers its whole sellable inventory only if the window depth is at least that large, and otherwise it offers nothing. With refills, the check limits each offer but not the total sold, because providers can top a side up after every sale. The replay ran two alternatives that are not part of the current rule:

- a **partial offer**: offer the smaller of the window depth and the sellable inventory, instead of nothing;
- a **turnover cap**: the side's sales over the last 1,800 seconds plus the new offer must stay within the window depth.

The cap can be combined with either depth check. In the tables, "whole offer" is the current rule, and an offer is **capped** when it is smaller than the side's sellable inventory.

### At the baseline order rate

Router buyers, 1,439 orders per case:

| Window, pool, refills, rule | Vault share | Offer capped | No offer, depth |
| --- | ---: | ---: | ---: |
| Volatile, thin, every 5 minutes, whole offer | 95.9% | 0.0% | 4.9% |
| Volatile, thin, every 5 minutes, partial | 100.0% | 4.7% | 0.0% |
| Volatile, thin, every 5 minutes, whole offer and cap | 95.9% | 10.0% | 4.9% |
| Volatile, thin, every 5 minutes, partial and cap | 100.0% | 14.9% | 0.0% |
| Quiet, large vault, hourly, whole offer | 0.0% | 0.0% | 100.0% |
| Quiet, large vault, hourly, partial | 100.0% | 91.1% | 0.0% |
| Quiet, large vault, hourly, partial and cap | 100.0% | 99.2% | 0.0% |
| Volatile, large vault, hourly, whole offer | 0.0% | 0.0% | 100.0% |
| Volatile, large vault, hourly, partial | 100.0% | 86.2% | 0.0% |
| Volatile, large vault, hourly, partial and cap | 100.0% | 98.3% | 0.0% |

- The thin vault started below the pool's smaller reserve. The two depth checks differed only in the volatile window. There the whole-offer check refused 4.9 percent of orders with 5-minute refills and 1.0 percent with hourly refills. The partial offer sold to those orders instead, with a capped offer on 4.7 and 0.8 percent of orders.
- The large vault started above the smaller reserve. The whole-offer check refused every order in both windows, with hourly and with 5-minute refills. The partial offer took all of the router buyers' collateral, and depth capped its offer on 86.2 to 100 percent of orders.
- The cap refused no order at this rate. It capped the offer on 2.7 to 14.9 percent of orders in the thin pool without changing the vault share or the premium. In every case that sold, peak 30-minute sales were 0.86 or 0.87 of the depth, with or without the cap.

Other depth checks ran without refills. A 2:1 check, which needs a window depth of twice the offer, kept the thin vault off the market for both whole windows. A 0.5:1 check, or none, sold the large vault, which then took 54.4 and 55.2 percent of router collateral. A 1:1 check on the current reserves alone, instead of the window depth, blocked the large vault as the window check did.

### At 20 times the order rate

Router buyers, 28,996 orders per case, refills every 5 minutes:

| Window, pool, rule | Vault share | No offer, cap | Peak 30-minute sales over depth |
| --- | ---: | ---: | ---: |
| Quiet, thin, whole offer | 98.5% | 0.0% | 4.28 |
| Quiet, thin, whole offer and cap | 48.4% | 33.9% | 1.00 |
| Volatile, thin, whole offer | 94.8% | 0.0% | 5.17 |
| Volatile, thin, partial | 98.8% | 0.0% | 6.57 |
| Volatile, thin, whole offer and cap | 48.0% | 30.5% | 1.00 |
| Volatile, thin, partial and cap | 49.8% | 33.1% | 1.00 |
| Quiet, large vault, partial | 100.0% | 0.0% | 4.65 |
| Quiet, large vault, partial and cap | 48.4% | 33.9% | 1.00 |
| Volatile, large vault, partial | 100.0% | 0.0% | 6.72 |
| Volatile, large vault, partial and cap | 49.8% | 33.1% | 1.00 |

- Without a cap, a side's sales within 30 minutes reached 4.28 to 6.72 times the depth. The cap held every case at 1.00 and refused 30.5 to 33.9 percent of orders.
- The refused orders went to the thin AMM. Their price impact entered the window high and raised the vault's price for every buyer. In these cases, the premium over the mid was 505.4 to 521.2 bps with the cap and 107.8 to 245.6 bps without it. Buyers who took the vault got 6.10 to 6.42 percent fewer shares than a direct AMM buy with the cap, and between 3.50 percent fewer and 0.14 percent more without it. This interaction depends on the model's arbitrage, which runs once a minute. It is a property of the model as much as of the rule.
- With hourly refills at this order rate, the thin vault and the large vault's partial offer were sold out for 62.8 to 77.2 percent of orders when uncapped. Where the vault sold, it took 21.5 to 35.9 percent of the collateral. Its premium was 499.0 to 560.6 bps, again because most of the flow went to the thin AMM. The cap held the large vault's partial offer, whose peak 30-minute sales reached 1.50 to 1.71 times the depth, at 1.00 with almost the same vault share.

### What these runs do not show

The replay holds the pool's liquidity fixed: no pool provider withdraws. These comparisons cover fills and turnover. They do not show what either depth check protects when a provider removes liquidity from the pool. [Vault offers and share-time incentives](/blog/vault-offers-and-share-time/) gives that as a reason for the whole-offer check: removing pool liquidity takes the offer away at once.

## How the replay checks itself

The replay has a validation suite of 19 tests that need no network. They check:

- the offer, spread and invoice arithmetic, on hand-computed values and on 20,000 random prices and amounts;
- the window ring against an exact scan of every pool state;
- the time order of the captured candles, the record of each data request and the window selection;
- for every order of one seed under every rule and setting, that offers, fills, invoices, depth checks and caps follow their definitions and that collateral is conserved;
- that the per-side values equal sums over the logged fills;
- the lag pattern on the synthetic step and the stress case above;
- that the baseline replays to the stored results byte for byte.

These tests check that the replay follows its own rules and the Gaze rules it mirrors. They do not show that the model describes a future Gaze market.

## Limitations

- **One market, two windows.** An election is an unusual market: one news flow drives a large, steady move. Other markets can behave differently.
- **The mid at minute closes.** Prices are compared with the mid of whole-cent quotes at minute closes, not with the bid or the ask. Moves inside a minute are not seen.
- **Idealized tracking.** The pool has no fee band, a fixed lag of 0, 60 or 300 seconds, and arbitrage once per candle. Fills below the mid appear as soon as the pool trails the outside price, and a real pool can trail by more, or overshoot.
- **Uninformed buyers.** The order flow is random. Informed buyers and arbitrage against the vault are not modeled. They would aim at stale prices, so the fills below the mid under lag, and under the TWAP and spot rules, are likely understated.
- **Assumed sizes.** Pool depth, vault inventory, order sizes, order rates and refill times are assumptions. The stress flow exists only to test the turnover cap.
- **Valuation.** The comparison with holding values inventory at the window-end mid and buys refills at the mid. Real refills pay fees, may need a split and a sale of the other side, and wait for cooldowns. Settlement value is not used.
- **Out of scope.** The mint path, sales by users (the router's sell path never uses the vault), the incentive budget, provider withdrawals, and the fee during the bootstrap window or near the close are not modeled.
- **The TWAP rule.** It averages exactly the last 30 minutes. The router's informational TWAP uses recorded checkpoints and a window of 30 to 60 minutes.

## What to test next

- **Informed buyers.** Buyers who trade when the pool or the window is stale, and arbitrage against the vault itself. They would target the fills below the mid that the lag cases show.
- **Realistic tracking.** A fee band, lags that vary, arbitrage more or less often than once a minute, and a pool that overshoots.
- **Pool withdrawals.** Pool providers who remove liquidity, to test what the whole-offer check and a partial offer each protect.
- **Other markets.** Markets without one dominant news flow, prices near 0 or 100 percent, and long quiet periods before resolution.
- **Bid and ask.** Comparisons with the measured bid and ask instead of the mid, and price data inside the minute.
- **Refill costs.** Fees, the split and sale of the other side, cooldowns, and valuation at settlement.
- **The stress interaction.** How much of the premium of about 500 bps under stress comes from arbitrage that runs only once a minute in the model, rather than from the cap itself.
