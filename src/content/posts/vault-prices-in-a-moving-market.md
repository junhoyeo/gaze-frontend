---
title: "Vault prices in a moving market"
description: "We replayed Gaze's vault sale rule using Polymarket trades recorded on Polygon. Why did a buyer pay 39.52 percent for NO when the latest YES trades put NO at 29.26 percent?"
pubDate: 2026-12-14
order: 4
---

In the minute ending at 01:00 UTC on November 6, 2024, YES shares in a US election market traded at an average of 70.74 percent of their winning payout. That implied 29.26 percent for NO. Forty-eight seconds later, a buyer in our replay paid 39.52 percent for NO. The pool had kept up with every price change. Why was the vault still asking so much?

[Vault offers and share-time incentives](/blog/vault-offers-and-share-time/) described the rule. Each side of Gaze's vault sells at the highest price the pool showed for that side in the last 1,800 seconds, plus half the router's spread, capped at par. A rise in YES makes NO cheaper now. It leaves the earlier, higher NO price in the window.

We took two hours of Polymarket YES trades recorded on Polygon, one quiet and one volatile. We used those prices to run the same set of buy orders through a modeled Gaze market in each hour. The NO price, the pool, the vault and the buyers were all modeled. No one placed an order or moved funds for the study. Gaze is not affiliated with Polymarket.

- **Buyer cost.** In the liquid pool, buyers who went through the router got 2.14 percent fewer shares in the quiet hour and 12.23 percent fewer in the volatile hour than a direct pool purchase would have given them. Buyers who checked both routes always chose the pool there.
- **Lag.** In the volatile hour, none of the 109 router fills fell below the latest trade mark when the pool kept up or ran one minute late. When it ran five minutes late, 11 did, or 10.1 percent.
- **Against holding.** In the volatile hour, the vault collected a premium on both sides. The YES side still ended below the value of the shares it would have held. The NO side ended above.

These comparisons use the current sale rule and no refills. The pool tracks each new mark immediately unless we specify a delay.

## What is measured and what is modeled

The [market question](https://polygonscan.com/tx/0xb31a383e6205b0e1a3cb7a009fdf4e0cc657b5ef82514b98556fa883ed925606) was “Will Donald Trump win the 2024 US Presidential Election?” We used `OrdersMatched` events from [Polymarket's negative risk exchange on Polygon](https://polygonscan.com/address/0xc5d563a36ae78145c45a50134d48a1215220f80a). An event records one matched taker order, which can include several maker fills. Counting the individual fills again would double count volume.

For each UTC minute we added up the USDC.e and the YES shares exchanged, counting both purchases and sales of YES. Dividing the collateral by the shares gives the **volume-weighted average price** (VWAP). One basis point (bp) is 0.0001 unit of collateral per share. We round to the nearest basis point, rounding halves up:

$$
m_{\text{YES}} = \left\lfloor 10{,}000\,\frac{\sum_i C_i}{\sum_i Q_i} + \frac{1}{2} \right\rfloor
$$

Here $C_i$ and $Q_i$ are collateral and shares in match $i$. For example, in the minute ending at 01:00 UTC, 135,902.863796 USDC.e changed hands for 192,114.080305 YES shares. The result rounds to 7,074 bps.

We call this price the **mark**. A minute's mark becomes available only at the end of that minute. At 01:00:48 we still use the trades from 00:59:00 up to, but not including, 01:00:00. The NO mark is $10{,}000 - m_{\text{YES}}$ bps. We did not use NO trades, bids, asks or the eventual payout. A mark tells us what changed hands on average, not what a new buyer could have paid.

### The two price windows

We sampled two periods after a preliminary look at trading activity, before running the model. The first covers Polygon blocks 63,904,850 through 63,908,449 and the second 63,932,900 through 63,936,499. After dropping incomplete minutes at the edges, we had 17,167 YES matches: 12,377 in the first period and 4,790 in the second. Both periods have 127 consecutive minute marks. We never carried a price across the gap.

From the first mark we allowed 36 minutes for the pool to build its price history, ran orders for one hour and kept the next 30 minutes to value fills half an hour after each sale. The chart shows the YES marks from the start to the end of each replay hour.

<div>
<svg viewBox="0 0 496 282" width="100%" role="img" aria-labelledby="marks-title marks-desc" xmlns="http://www.w3.org/2000/svg">
  <title id="marks-title">Polymarket YES marks over each replay hour</title>
  <desc id="marks-desc">Minute by minute, the quiet series moves from 61.11 to 60.44 percent. The volatile series rises from 61.26 to a peak of 70.74 percent at minute 41 and ends at 69.51 percent.</desc>
  <g fill="currentColor" font-size="16">
    <g text-anchor="end"><text x="42" y="46">70%</text><text x="42" y="146">65%</text><text x="42" y="246">60%</text></g>
    <g text-anchor="middle"><text x="50" y="272">0 min</text><text x="230" y="272">30</text><text x="410" y="272">60</text></g>
    <text x="420" y="56">Volatile</text><text x="420" y="236">Quiet</text>
  </g>
  <g fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round">
    <path opacity="0.2" stroke-width="1" d="M50 40H410 M50 140H410 M50 240H410" />
    <path d="M50 214.8h6V211.6h6V213.2h6V217h6V210.6h6V204h6V203.6h6V208.2h6V204h6V192.8h6V203.6h6V204.4h6V211.4h6V206.4h6V204.4h6V190h6V194h6V185.8h6V167.4h6V175h6V160.8h6V142h6V146.6h6V122.6h6V102.6h6V84.6h6V72.6h6V68.4h6V78.2h6V103.8h6V104.2h6V112.8h6V110.2h6V108.8h6V106.8h6V85h6V85.6h6V77.8h6V67.4h6V48.8h6V35h6V25.2h6V30.8h6V38.4h6V38.8h6V33.8h6V35h6V42h6V81.8h6V92.2h6V94.6h6V56.4h6V75.6h6V80.8h6V76.2h6V72h6V69.2h6V40.4h6V39.6h6V47.8h6V49.8" />
    <path d="M50 217.8h6V217.4h6V217h6V218.8h6V218.2h6V218.4h6V218.8h6V218.4h6V219.8h6V218.8h6V218.4h6V217.2h6V219.2h6V218.8h6V218.4h6V218.2h6V218.6h6V213.8h6V216.8h6V218.8h6V216.8h6V218h6V218.8h6V219h6V218h6V217.8h6V216.2h6V217.2h6V219.8h6V220.8h6V229.4h6V227.6h6V226.8h6V231.4h6V233.6h6V232h6V231.6h6V230.2h6V230.4h6V231.4h6V231.6h6V230.2h6V225.2h6V223h6V222.4h6V222h6V222h6V220h6V219.2h6V219.8h6V220h6V220.6h6V227.8h6V226.6h6V224.6h6V223.2h6V232.2h6V230.6h6V230.2h6V231.8h6V231.2" />
  </g>
</svg>
</div>

| Hour | UTC, 2024 | YES, start to end | YES range |
| --- | --- | --- | --- |
| Quiet | Nov 5, 07:40 to 08:40 | 61.11% to 60.44% | 60.32% to 61.31% |
| Volatile | Nov 6, 00:19 to 01:19 | 61.26% to 69.51% | 61.15% to 70.74% |

To compare the hours, we squared the 60 one-minute changes in the YES mark, added them and took the square root. That gave 95.0 bps for the first hour and 499.4 bps for the second. “Quiet” and “volatile” describe this pair only. Neither hour was drawn at random.

## The modeled market

### Pool, arbitrage and lag

The automated market maker (AMM) holds YES and NO reserves. At each arbitrage update we set their product to approximately $L^2$, where $L$ sets the pool's depth. As in Gaze's pool, the YES price is the NO reserve's share of both reserves:

$$
p = \frac{r_{\text{no}}}{r_{\text{yes}} + r_{\text{no}}}
$$

In the base case, arbitrage moves the pool to each completed minute's YES mark without a fee. In the lag cases it does so 60 or 300 seconds later. Between updates, only modeled buys move the pool. We always value a sale at the latest completed minute's mark, even when the pool is late.

The vault records the pool state before and after each change. It keeps 12 intervals of 150 seconds and the current interval. A high can therefore stay a little longer than 30 minutes. For YES the vault uses the highest YES price. For NO it subtracts the lowest YES price from par. The smallest reserve on either side during those intervals is the **window depth**.

### Pools and inventory

| Pool | Depth $L$ | Starting shares per side |
| --- | ---: | ---: |
| Liquid | 20,000 | 4,000 |
| Thin | 2,500 | 1,500 |
| Thin with a large vault | 2,500 | 2,500 |

The vault offers all but one base unit of a side's inventory. If the window depth cannot cover that offer, the side offers nothing. We call this the **whole-offer check**. At the opening marks the thin pool's smaller reserve was about 1,994 shares in the quiet hour and 1,988 in the volatile one. The large vault started above both.

In the refill cases, providers top each side up to its starting inventory every 30, 15 or 5 minutes, depending on the test. The model charges them the mark at that time, without a fee or cooldown. No one withdraws.

### Buyers and orders

We generated buy orders with a mean gap of 10 minutes. Each order has an equal chance of buying YES or NO. Sizes range from 10 to 200 units of collateral, drawn uniformly on a logarithmic scale. Twenty seeds gave 109 orders in all, repeated in each baseline case. The stress cases use a 30-second mean gap and 2,423 orders.

- **Router buyers** take the vault offer first. The router sends any remaining collateral to the AMM.
- **Comparing buyers** also check a direct AMM buy of the whole amount. They use the router only if it gives at least as many shares.

A direct AMM buy splits each unit of collateral into one YES and one NO, then swaps the unwanted shares in the pool. The swap pays Gaze's default fee outside the bootstrap and closing periods: 10 bps plus a skew fee of up to 80 bps and an asymmetric fee of up to 20 bps. The larger the buy relative to the reserves, the further it moves the price.

### How to read the numbers

A premium of 100 bps means a buyer paid 0.01 collateral unit per share above the mark. It does not mean the vault earned a 1 percent return. To see why, we compare the vault price with the mark at sale, the buyer's alternative at the AMM and the value of the shares if the provider had kept them.

## A worked order

Take the NO purchase at 01:00:48, the third order from seed 1 in the volatile hour. The NO mark was 2,926 bps. At 00:31 the YES mark had been 6,143 bps, so the pool had shown NO at 3,857 bps. That was still the high for NO.

For a price $b$ in bps, the router's spread is

$$
s(b) = 100 + \left\lfloor \frac{400\,\lvert b - 5{,}000\rvert}{5{,}000} \right\rfloor.
$$

At 3,857 bps the spread was 191 bps. The vault added half, rounded down, and offered NO at 3,952 bps. Of the 1,026 bps above the mark, **931 came from the old high and 95 from the spread**.

The buyer brought 70.512238 units. Each unit contains a million base units. The vault rounded the number of shares down to whole base units:

$$
\left\lfloor \frac{70{,}512{,}238 \cdot 10{,}000}{3{,}952} \right\rfloor = 178{,}421{,}654.
$$

Rounding the invoice up used all 70.512238 units. At the mark those shares were worth 52.21 units. The vault collected a gross premium of 18.31 units. What did the buyer give up?

| Route for the same collateral | NO shares |
| --- | ---: |
| Vault, through the router | 178.42 |
| Direct AMM buy, liquid pool | 239.40 |
| Direct AMM buy, thin pool | 233.21 |

In the liquid pool the direct buy would have given the buyer 70.51 NO from the split and another 168.89 NO from swapping the YES after a 39 bps fee. The buyer gave up 60.98 shares by taking the vault offer. Even in the thin pool, where the swap moved the price further, the buyer would have done better buying directly.

## Fills, premiums and buyer cost

**Vault share** is the fraction of order collateral paid to the vault. **Premium** is gross receipts less the value of the shares at their marks, divided by shares sold. The last column compares the shares buyers received on orders with a vault fill with the shares a direct AMM buy would have given for the same collateral. We add up amounts across the 20 seeds before taking each ratio.

| Hour, pool, buyers | Vault share | Premium | Shares vs. direct AMM |
| --- | ---: | ---: | ---: |
| Quiet, liquid, router | 100% | 120.6 bps | -2.14% |
| Quiet, thin, router | 100% | 120.6 bps | -0.05% |
| Quiet, thin, comparing | 26.0% | 113.6 bps | +1.35% |
| Volatile, liquid, router | 100% | 512.8 bps | -12.23% |
| Volatile, thin, router | 100% | 512.8 bps | -10.01% |
| Volatile, thin, comparing | 3.7% | 97.2 bps | +0.12% |

The vault filled every router order in both pools. No part of those orders reached the AMM, so both pools followed the same marks and gave the same vault prices. The direct purchase differed because the pools had different depths.

Comparing buyers never took the vault in the liquid pool. In the thin pool they took it on 14 of 109 orders in the quiet hour and just 2 of 109 in the volatile hour. Both volatile-hour fills were YES. The vault received 97.2 bps per share above the marks at sale but 499.0 bps below the marks 30 minutes after those sales. Two orders tell us very little about how often that would happen.

## Why the window high, not an average

We kept the whole-offer check and changed the price to which the vault adds half the spread. The **spot** rule uses the current pool price. The **TWAP** rule uses the pool's time-weighted average price over exactly 30 minutes. That average weights the time the pool spent at each price, unlike the trade volume used to compute each minute's mark.

In the volatile hour, for router buyers in either pool:

| Price before half the spread | YES premium | NO premium | Fills below mark |
| --- | ---: | ---: | ---: |
| Current pool price | 115.3 bps | 115.7 bps | 0.0% |
| 30-minute TWAP | -130.9 bps | 389.0 bps | 38.5% |
| 30-minute high | 199.0 bps | 685.8 bps | 0.0% |

The TWAP trailed the rise in YES. Comparing buyers in the liquid pool took 43 TWAP offers, all YES, and 42 were below the mark. The vault received 2.80 percent less than those shares were worth at sale. Had we valued the shares at the trailing 30-minute average of the outside marks instead, the same receipts would have looked 1.61 percent **above** their value.

The high kept the vault from selling below a price the pool had shown in the last 30 minutes. It also kept NO expensive as YES rose. Shortening the window from 30 minutes to 15 and then 5 reduced the average premium across both sides from 512.8 to 364.1 to 230.6 bps for router buyers. In the quiet hour the corresponding premiums were 120.6, 115.0 and 105.1 bps.

## When the pool lags the outside price

At 00:44:46 in the volatile hour, a router buyer from seed 7 bought YES. The latest mark was 6,777 bps. The same order went through at three different prices:

| Pool delay | YES high | Vault offer | Offer minus mark |
| --- | ---: | ---: | ---: |
| None | 6,777 bps | 6,898 bps | +121 bps |
| 1 minute | 6,687 bps | 6,804 bps | +27 bps |
| 5 minutes | 6,396 bps | 6,501 bps | -276 bps |

At five minutes late, the newest mark the pool had seen was the one from 00:39. Even after adding half the spread, the vault sold 276 bps below the 00:44 mark. That was the lowest premium on any router fill under the current rule.

Across the volatile hour, in either pool:

| Pool delay | Fills below mark | YES premium | NO premium |
| --- | ---: | ---: | ---: |
| None | 0 of 109 | 199.0 bps | 685.8 bps |
| 1 minute | 0 of 109 | 177.3 bps | 712.1 bps |
| 5 minutes | 11 of 109 | 111.2 bps | 762.7 bps |

All 11 were YES purchases. The NO premium rose enough that the average premium across both sides actually grew, from 512.8 to 526.3 bps. An average alone would miss the sales below the mark.

Comparing buyers in the thin pool took only two vault offers with a five-minute delay. One fell below the mark. In the quiet hour no fill under the current rule fell below the mark at either delay.

## Each side against holding

A sale above the mark can still leave a provider worse off than holding the shares. YES and NO deposits are separate, so we compare them separately. For each side we take its gross receipts $R$, add the value of its remaining shares and subtract both the cost of refills $C$ and the value of simply holding its starting shares:

$$
\text{against holding} = R + (I_{\text{end}} - I_0)\,m_{\text{end}} - C
$$

Here $I$ is inventory in shares and $m_{\text{end}}$ is the side's final mark in collateral units per share. The table shows the liquid pool in the volatile hour, with router buyers, no lag and no refills. Amounts are units of collateral per hour, averaged over the 20 seeds.

| Volatile hour | YES side | NO side |
| --- | ---: | ---: |
| Premium at sale | 5.2 | 32.5 |
| Value at sale minus final value of shares sold | -8.0 | 14.8 |
| Against holding | -2.8 | 47.3 |
| As a share of starting value | -0.12% | +3.05% |

The YES side collected 5.2 units above the marks at sale. By 01:19 the shares it sold were worth 8.0 units more than at those marks. The premium did not cover the rise. On the NO side, the shares sold lost another 14.8 units of value, adding to the benefit of selling early.

In the thin pool the same trades gave the same differences in collateral. Measured against the smaller starting inventory, they came to -0.31 percent for YES and +8.13 percent for NO. In the quiet hour both sides of the liquid pool finished slightly ahead of holding, by 0.21 percent for YES and 0.19 percent for NO.

What if providers replaced the shares? With refills every 15 minutes in the volatile hour, the liquid pool's YES side ended 2.3 units above holding and its NO side 36.8 units above. Buying back YES captured some of the subsequent rise. Buying back NO exposed providers to more of the fall. This calculation assumes providers could buy at the mark. It does not include the cost of finding those shares.

## Whole or partial depth, and a turnover cap

The whole-offer check tests what the vault can offer now. It does not add up what the vault has already sold. We tested two alternatives:

- A **partial offer** lets a side offer up to the window depth even when its inventory is larger.
- A **turnover cap** subtracts the shares that side sold in the preceding 1,800 seconds from the window depth. The side may offer no more than the remaining allowance. A refill restores inventory but does not reset the allowance.

### At the baseline order rate

With 2,500 shares per side in the thin pool, the whole-offer check kept the large vault out of both hours. A partial offer filled every router order with refills every 30 minutes or every 5 minutes. In both hours the vault could cover the orders even though it could not offer all its starting inventory at once.

The turnover cap turned away no order at this rate. With partial offers and five-minute refills, the large vault's peak sales on one side over 30 minutes reached 0.53 times the window depth in the quiet hour and 0.58 times in the volatile one.

### At 20 times the order rate

Now give the same vault a refill every five minutes and a mean gap of 30 seconds between orders. The table shows the partial offer. The last column is the largest ratio across all seeds of one side's trailing 30-minute sales to the window depth at a fill.

| Hour and rule | Vault share | Orders with no offer due to cap | Peak sales over depth |
| --- | ---: | ---: | ---: |
| Quiet, no cap | 100% | 0.0% | 4.34 |
| Quiet, cap | 52.7% | 40.6% | 1.00 |
| Volatile, no cap | 100% | 0.0% | 5.30 |
| Volatile, cap | 49.4% | 44.6% | 1.00 |

The smaller vault showed the same effect even with the whole-offer check. Without a cap its sales reached 3.75 times the depth in the quiet hour and 4.73 times in the volatile one. Repeated refills let it sell several times what it could offer in one order.

The cap also changed prices. Orders the vault could not fill went to the thin AMM. Those swaps moved the pool price, and the window remembered the moves. In the quiet hour the large vault's average premium rose from 121.1 to 302.2 bps with the cap. That result depends in part on how often the model moves the pool back to the mark.

### What these runs do not show

We kept pool liquidity fixed. If a provider removes liquidity, the smaller reserve can fall below the size of the vault offer. The whole-offer check then stops the sale. A partial offer could still sell. These runs do not measure what that difference costs providers.

## How the replay checks itself

The replay checks the YES token identifier and the file's SHA-256 digest. It recomputes each minute's VWAP from the two amounts and checks that both periods cover the warm-up, the order hour and the following half hour. We also checked the first, middle and last retained match of each period against transaction receipts and independently sourced block headers. Those six checks do not verify every receipt.

The [input minutes](https://github.com/junhoyeo/gaze/blob/a34e497724b4c4574cad38c4173d93e0fb9cf519/tools/vault_economics/polymarket.json), [Polygon source record](https://github.com/junhoyeo/gaze/blob/a34e497724b4c4574cad38c4173d93e0fb9cf519/tools/vault_economics/polygon-source.json) and [scenario results](https://github.com/junhoyeo/gaze/blob/a34e497724b4c4574cad38c4173d93e0fb9cf519/tools/vault_economics/baseline_results.json) are public. The [replay](https://github.com/junhoyeo/gaze/blob/a34e497724b4c4574cad38c4173d93e0fb9cf519/tools/vault_economics.py) checks the price window, spread, invoices, order flow, depth, turnover cap and timing of marks. Running `python3 tools/vault_economics.py run --check` in the [protocol repository](https://github.com/junhoyeo/gaze) reproduced all 214 cases byte for byte. Each case uses 20 seeds. The 4,280 runs share the same two price paths, so they provide only two observations of market conditions.

## Limitations

Two hours of one election market tell us little about how often these price moves occur. Polygon records when a match appeared on chain. They do not tell us when a trader saw the price, what else was available in the book or how much a new order would have moved it. The model assumes a new mark is known as soon as its minute ends.

Gaze's pool depth, order sizes, buyer choices and refill schedules are assumptions. No pool provider withdrew, no buyer knew the next price and no one sold into the router. We valued inventory at the end of the hour, not at settlement. These are simulated sales, not measured returns to Gaze providers.

## What to test next

The 11 sales below the mark came from random buyers. We would like to see how often buyers who wait for stale offers could find them, with delays that vary from trade to trade. We would also test pool withdrawals and the cost of replacing inventory. The large vault's ability to sell in this replay depended on the liquidity that stayed in the pool and, under heavy demand, on the shares providers put back.
