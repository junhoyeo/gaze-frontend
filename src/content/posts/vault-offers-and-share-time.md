---
title: "Vault offers and share-time incentives"
description: "How Gaze prices a vault offer, divides an incentive budget by share-time and preserves unpaid claims. A local node sale after 30 minutes and collection after six hours."
pubDate: 2026-12-14
order: 1
---

Gaze's vault holds outcome shares that liquidity providers deposit and sells them to buyers. [Claiming early changed LP payouts](/blog/claiming-early-changed-lp-payouts/) showed how to keep a claim from transferring value between providers. On December 14 we changed three other parts of the vault:

1. **Offers.** A side sells at the highest price the pool showed in the last 1,800 seconds, plus half the spread. It sells only while the pool's thinnest reserve over that time covers everything the side offers.
2. **Incentives.** The vault divides the budget by side, then allocates each side’s pot in proportion to share-time. A provider earns one share-second for each share held for one second.
3. **Finalization.** A resolved market can be finalized while providers still hold deposits. Their shares and rewards stay theirs.

We tested these rules with an independent Python model, a simulated Gno clock and transactions on local chains. On one local chain the vault sold 50,000 YES after the 30-minute price window. After the full six-hour cooldown, the provider withdrew the remaining 50,000 YES and collected 116,510 ugnot in a separate claim.

> **Update (2026-12-16).** The [Onyx v2 router](https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/v2/router) exposes an [accounting view](https://github.com/junhoyeo/gaze/blob/a34e497724b4c4574cad38c4173d93e0fb9cf519/r/gaze/router/vault_accounting.gno#L149) for each side. It separates proceeds from sales of deposited shares and rewards from the funded budget. [What a vault claim pays](/blog/what-a-vault-claim-pays/) follows both amounts through a later local test. The six-hour experiment below used the earlier interface.

## What stays and what changes

The accounting core from [the redesign decisions](/blog/vault-redesign-decisions/) stays. It is the product-sum method of the 2020 paper "Scalable Reward Distribution with Compounding Stakes" ([source](https://github.com/liquity/dev/blob/3e64ee1b52c50d51587c64c1cf75e0ba82934979/papers/Scalable_Reward_Distribution_with_Compounding_Stakes.tex)), which [our check of Liquity's Stability Pool](/blog/liquity-stability-pool-check/) explains. Each side, YES or NO, holds only its own token, $D$ shares in all, and a sale takes $Q$ of them. The side keeps a running product $P$ of the factors $(D - Q)/D$ that sales apply, and a running sum $S$ of the collateral they pay per unit of initial stake, so a sale updates two numbers instead of every deposit. Deposits are recorded in units of $10^{-36}$ share, and $U$ counts the inventory that no deposit owns, such as the fraction of a share that a full withdrawal leaves behind. A claim pays collateral already earned and changes nothing else. A sale never takes a side's last share.

The table compares each published decision with the current code.

| Topic | Published decision | Since 2026-12-14 |
| --- | --- | --- |
| D1, accounting | Product-sum on each side (2026-12-11). Gains read 8 later scales (2026-12-12). Claims do not settle, and deposits use 10^-36 share units (2026-12-13) | Unchanged. The same snapshots also measure share-time |
| D2, rebalancing | Merge `min(YES, NO)` pairs and split the collateral by the time-weighted average price (TWAP) (2026-12-11) | Removed. Nothing merges vault pairs, even at settlement, and the budget never pays for a sale |
| D3, floor | A side with deposits keeps one share from sales (2026-12-11; sales only since 2026-12-12) | Unchanged. The depth rule below is a separate condition |
| D4, dust | Leftovers go to the treasury once no depositor remains (2026-12-11, 2026-12-12) | Finalization does not wait for providers. It releases only value that no one owns |
| D5, deposits for another account | Refused while the receiver holds a deposit or unclaimed collateral (2026-12-12) | Also refused while the receiver holds share-time that can still earn a reward. The cooldown is fixed when a deposit lands |
| D6, budget | A gain-only update of $S$ at settlement (2026-12-11), split by share value (2026-12-12), then by owned inventory (2026-12-13) | Allocated once, at the close, by share-time over the market's life. The budget never enters $S$ |
| Vault price | No numbered decision. D2 used the TWAP | The highest price of the last 1,800 seconds plus half the spread, capped at par, with sustained 1:1 depth. The TWAP is informational |

Between the 2026-12-13 update and this change, the price rule also went through intermediate versions that this blog did not cover. This post describes only the current rule.

## How a side sells

### The pool keeps a window of extremes

One YES share and one NO share redeem together for one unit of collateral, so the pool's YES probability is the NO reserve's share of both reserves:

$$
\text{YES probability} = \frac{r_{\text{no}}}{r_{\text{yes}} + r_{\text{no}}}
$$

The pool keeps a fixed ring of 13 slots. Each slot covers one 150-second interval of block time: 12 complete intervals, which make up the window of 1,800 seconds, and the current partial interval. A slot holds:

- the number of its interval,
- the highest YES probability in the interval, in basis points rounded up,
- the lowest YES probability in the interval, in basis points rounded down,
- the smallest reserve on either side.

Every change of the reserves, whether a swap, a deposit or a removal of liquidity, writes the state before the change and the state after it into the slot of the current interval. A read adds the current reserves. So a state that lasted no time, between two trades in one block, still counts, and a pool that sat idle for a day needs no update before it is read. A write touches one slot and a read scans 13. No operation loops over idle time.

A state that the pool last held at second $\tau$ leaves the window at the first 150-second boundary after $\tau + 1{,}800$. That is between 1,801 and 1,950 seconds after $\tau$.

The window is ready only after the pool has held reserves on both sides for 1,800 seconds. It starts again after a reserve reaches zero. It also starts again when a market opens on a pool that already holds liquidity and takes the pool's second token as YES, which turns the price around. Until the window is ready, the vault offers nothing.

A package test compares the window with a scan of the entire pool history using the same 150-second interval boundaries. It runs four random trajectories of 120 changes each. They include changes in the same second, changes on and just before interval boundaries, long idle gaps, large swings, deposits and removals, a market that turns the price around, and times past $2^{32}$ seconds. The test requires all 4,840 reads to equal the exact scan, and none to understate a high, overstate a low or overstate the depth of the last 1,800 seconds.

### The offer

The YES side sells at its window high $y_{\max}$, the highest YES probability in basis points. The NO side sells at $10{,}000 - y_{\min}$, where $y_{\min}$ is the lowest YES probability. Both bounds round against the buyer: $y_{\max}$ rounds up, and $y_{\min}$ rounds down before the complement. Each side adds half of the router's spread, which widens from 100 basis points at even odds to 500 at the edges:

$$
s(b) = 100 + \left\lfloor \frac{400 \, \lvert b - 5000 \rvert}{5000} \right\rfloor
$$

$$
b_{\text{offer}} = \min\left(10{,}000,\ b + \left\lfloor \frac{s(b)}{2} \right\rfloor\right)
$$

Here $b = y_{\max}$ for the YES side and $b = 10{,}000 - y_{\min}$ for the NO side. For a buy of $c$ units of collateral, the side sells

$$
q = \min\left(\left\lfloor \frac{10{,}000 \, c}{b_{\text{offer}}} \right\rfloor,\ D - 1\right)
$$

shares and takes the invoice $\lceil q \, b_{\text{offer}} / 10{,}000 \rceil$. The rest of $c$ goes on to the AMM. Since $q \, b_{\text{offer}} / 10{,}000 \le c$ and $c$ is an integer, the invoice never exceeds $c$. Since it rounds up, it is never below the offer price.

**The depth rule.** Let $m$ be the smallest reserve on either side of the pool over the window, with the current state included. A side offers its $D - 1$ shares only when

$$
m \ge D - 1
$$

This is all or nothing. A side that holds more than $m + 1$ shares offers none of them, even to a small buy. The buy then continues to the AMM and the mint path. The rule never limits a withdrawal.

The quote views, the liquidity breakdown and the fill all apply the same rule. A quote and a buy on the same pool state agree to the share.

| YES high $y_{\max}$ (bps) | Spread $s(y_{\max})$ (bps) | YES offer (bps) |
| ---: | ---: | ---: |
| 5,000 | 100 | 5,050 |
| 6,500 | 220 | 6,610 |
| 8,000 | 340 | 8,170 |
| 9,800 | 484 | 10,000, capped from 10,042 |

These values are computed from the formula, not measured.

### Why the high and the depth

The high includes every state of the last 1,800 seconds, including states earlier in the same block. So the vault never sells below a price that the pool showed in that time, and a trade just before a purchase cannot lower the vault's price. The high protects the providers. It is not an estimate of the fair price.

A pool's price says little about a quantity larger than the pool. The depth rule ties the size of the offer to the liquidity that formed the price: the thinnest reserve over the whole window must cover every share the side offers, one share of depth per share. Removing pool liquidity takes the offer away at once, and adding it back cannot erase a low observation. Pool LP tokens are never locked. The rule only decides whether the vault sells.

### What the tests show

Gno realm tests check these rules with a simulated clock that advances five seconds per block:

- **An idle day.** A provider deposits 300,000 YES in a market seeded at even odds, and no one calls the market for a day. The window still holds the even price, so the high is 5,000 and the side offers 299,999 shares at 5,050. A buyer who pays 50,500 gets $\lfloor 50{,}500 \cdot 10{,}000 / 5{,}050 \rfloor = 100{,}000$ shares for an invoice of exactly 50,500, and the side's providers earn 50,500. The informational TWAP reads 0 at that moment, because no checkpoint lies in its range.
- **The depth boundary.** On a pool with 200,000 shares per side, a YES side of 200,001 shares offers 200,000. One more deposited share takes the whole offer away, and a quote routes to the AMM. When the provider of that share withdraws it, the offer is back.
- **A liquidity removal.** The seed provider removes 60% of the pool's liquidity, and the offer of a 500,000-share side drops to 0 in the same block. Adding the liquidity back in the next block does not restore the offer while the low depth is in the window.
- **The par cap.** With YES lifted to about 9,800, the high plus half the spread exceeds 10,000, so the vault sells at exactly 10,000: 12,345 units of collateral buy 12,345 shares.
- **The warm-up.** One block before the pool has 1,800 seconds of two-sided history, the vault offers nothing. At 1,800 seconds it sells.

The local node run met the warm-up rule with paid transactions. Its pool was younger than 1,800 seconds, so `QuoteBuy` reported 448,798 shares with none from the vault, and the `Buy` delivered exactly 448,798 shares from the AMM. The vault's 100,000 YES stayed in place.

## How the incentive budget is paid

### Share-time

Anyone can fund a market's incentive budget with `FundBudget`, with an exact payment and only while the market trades. Top-ups add to one budget. The budget never buys or merges a provider's shares, and it never pays for a sale.

The vault measures share-time with the same snapshots as sale proceeds. Each side keeps two more totals:

- $L$: the inventory that deposits own, times the seconds it was held, over the market's life;
- $T$, one per scale: the product $P$ times the seconds it held.

From the bootstrap on, before anything changes the inventory or the ownership of either side, the router advances both sides to the block time or to the close, whichever is earlier. Over $\Delta t$ seconds, $L$ grows by the owned inventory times $\Delta t$, and $T$ grows by $P \cdot \Delta t$. Time in which a side owns no inventory adds nothing to $L$.

Between two changes, $P$ is constant, and a deposit $d$ with snapshot $P_t$ holds $d \cdot P / P_t$. Summing over the intervals since the snapshot gives the deposit's share-time without visiting any other deposit:

$$
\sum_i \frac{d \cdot P_i}{P_t} \, \Delta t_i = \frac{d}{P_t} \sum_i P_i \, \Delta t_i = \frac{d \, (T - T_t)}{P_t}
$$

The vault floors this value and reads later scales the same way as gains. A deposit or withdrawal saves the score so far and takes a new time snapshot. A claim leaves both alone. Every division rounds down, and the deposits hold at most the owned inventory, so the scores of a side sum to at most $L$. The views `ScoreOf` and `ExposureOf` read share-time up to the block time without writing anything, in units of $10^{-36}$ share-second.

### The split between the two sides

The budget is allocated once. The first settlement, withdrawal, claim, redemption or finalization after the close advances both sides to the close and freezes $L$. From the close on, `RewardOf` and the position views already show each provider's reward as that freeze will fix it. `IncentiveState` and `BudgetOf` show the stored allocation, so they still show the whole budget as unallocated until the freeze.

Let $H$ be the seconds from the bootstrap to the actual close, which includes an early close by the resolver. A side's average owned inventory is $A = \lfloor L / H \rfloor$, in units of $10^{-36}$ share. A side qualifies when $A \ge 10^{18}$, that is, when it averaged at least $10^{-18}$ share.

The weight of each side is its average inventory times its lifetime price. The lifetime YES price $p$ is the time average of the pool's YES probability from the bootstrap to the actual close, in basis points, clamped to [1, 9,999]. A market whose pool had no reserves at the bootstrap uses 5,000. When both sides qualify, the YES side receives

$$
B_{\text{yes}} = \left\lfloor \frac{B \cdot A_{\text{yes}} \, p}{A_{\text{yes}} \, p + A_{\text{no}} \, (10{,}000 - p)} \right\rfloor
$$

and the NO side receives the rest of the budget $B$. A sole qualifying side receives all of $B$. If neither side qualifies, the budget stays unallocated, and finalization sends it to the treasury.

The pool's accumulator works like the price accumulators of Uniswap v2, which add the price times the seconds elapsed at each update ([UniswapV2Pair.sol L73-L86](https://github.com/Uniswap/v2-core/blob/6a9e7c97860676e0992f22a49665760444c1cdf5/contracts/UniswapV2Pair.sol#L73-L86)). Gaze's pool adds the YES probability instead of a reserve ratio, and it keeps full 64-bit seconds instead of seconds modulo $2^{32}$. The probability lies between 0 and 1, so a price that held for $\delta$ of the market's $H$ seconds moves $p$ by at most $\delta / H$, however far the pool moved. For example, 1,795 seconds at 50% and 5 seconds at 100% average 50.138…%, or 5,013 basis points after flooring.

### The split inside a side

Each provider's reward on a side is

$$
\left\lfloor \frac{B_{\text{side}} \cdot \text{score}}{L} \right\rfloor
$$

once per side, even after a full withdrawal. `ClaimProceeds` collects it together with sale proceeds, after the same cooldown as a withdrawal. The floors leave a small remainder in each pot. It reaches the treasury only after every participant of that side has taken its part with a claim or a withdrawal ([see below](#finalization-with-inactive-providers)).

### A worked allocation from a local node

The node check sends paid transactions to a fresh local `gnodev` chain, built from gnolang/gno at commit `a9d308e`, and reads the realms back. In its step 10:

1. A market is bootstrapped with a 200,000 ugnot pool seed at even odds. Nothing trades in the pool, so $p = 5{,}000$.
2. 60,000 YES shares are deposited for an address that no key signs for, so that provider never acts. 40,000 NO shares are deposited for the signer.
3. A 90,000 ugnot budget is funded, and the resolver closes the market early.

We recorded this run on December 13, before the code merged on December 14 (Korea time). The merge preserved the tested code. The allocation depends on the observed block times, so runs with different timing can produce different amounts.

| Event | Chain second |
| --- | ---: |
| Bootstrap and YES deposit | 1,797,171,378 |
| NO deposit | 1,797,171,379 |
| Close | 1,797,171,381 |

So $H = 3$. Each side has one provider, whose score is all of its side's $L$:

| Side | Shares | Seconds | Share-seconds | Average $A$ (shares) |
| --- | ---: | ---: | ---: | ---: |
| YES | 60,000 | 3 | 180,000 | 60,000 |
| NO | 40,000 | 2 | 80,000 | 26,666.67 |

At $p = 5{,}000$ the weights reduce to the averages:

$$
B_{\text{yes}} = \left\lfloor \frac{90{,}000 \cdot 60{,}000}{60{,}000 + 26{,}666.\overline{6}} \right\rfloor = \left\lfloor \frac{90{,}000 \cdot 180{,}000}{260{,}000} \right\rfloor = 62{,}307
$$

The NO side receives $90{,}000 - 62{,}307 = 27{,}693$. In the realm's units, $A_{\text{no}}$ is the integer $\lfloor 8 \cdot 10^{40} / 3 \rfloor$, and that floor does not change the result.

The node checked, in order:

- While the market traded, both rewards read 0.
- Right after the close, before any transaction froze the budget, the inactive provider's position read 60,000 YES with 62,307 claimable, and the signer's read 40,000 NO with 27,693. `IncentiveState` still showed the whole 90,000 as unallocated.
- The first `SettleRebalanceBudget` allocated exactly 62,307 and 27,693 and merged zero pairs. A repeat allocated nothing.
- `FinalizeMarket` paid the treasury 0, because every share and every unit of the budget had an owner, and it emitted one `MarketFinalized` event. A repeat paid 0 and emitted none. Both deposits and both rewards stayed on the books, and each withdrawal cooldown was still the six hours its deposit had set.

A split by the inventory at the close, the rule of 2026-12-13, would have paid 54,000 and 36,000. Share-time gives the NO side less, because its shares arrived one second later in a three-second market. The whole run passed 192 checks. Pot sizes differ between runs, because they follow the measured chain times.

## Shares and rewards when a provider leaves

A provider's position on a side has three parts: its shares, the collateral its shares earned from sales, and its share-time. They behave differently when the provider leaves.

### Leaving before the close

- **When.** A deposit starts a cooldown of six hours, or 24 hours when it lands within 12 hours of the scheduled close. The cooldown is fixed when the deposit lands. An early close does not change it, and a later deposit starts it again but never ends it sooner. Withdrawals and claims wait for the same cooldown.
- **Shares.** Every sale on a side multiplies each deposit by $(D - Q)/D$. A withdrawal pays at most the deposit's whole shares, in that side's token. When it takes every whole share, the fraction of a share left behind joins the side's ownerless inventory.
- **Sale proceeds.** The withdrawal moves the collateral earned so far to pending, and a claim pays it.
- **Share-time.** The provider keeps the share-time it supplied up to the exit and earns none after it. A budget funded after the exit still counts the earlier share-time, because the allocation at the close looks at the whole life of the market. The reward is not known before the close, so the views show 0 while the market trades.

A Gno test of one side shows the three parts together. Providers $a$ and $b$ deposit 100 and 300 shares:

| Step | $a$ holds | $b$ holds | $L$ (share-s) | $a$ score | $b$ score |
| --- | ---: | ---: | ---: | ---: | ---: |
| 10 s pass | 100 | 300 | 4,000 | 1,000 | 3,000 |
| A sale takes 100 shares for 1,000 collateral | 75 | 225 | 4,000 | 1,000 | 3,000 |
| 20 s pass | 75 | 225 | 10,000 | 2,500 | 7,500 |
| $a$ withdraws its 75 shares | 0 | 225 | 10,000 | 2,500 | 7,500 |
| 4 s pass | 0 | 225 | 10,900 | 2,500 | 8,400 |

The sale pays $a$ 250 and $b$ 750, a quarter and three quarters of 1,000. For a pot of 1,090, the amount for $a$ is $\lfloor 1{,}090 \cdot 2{,}500 / 10{,}900 \rfloor = 250$. The amount for $b$ is $\lfloor 1{,}090 \cdot 8{,}400 / 10{,}900 \rfloor = 840$. So $a$ leaves with 75 of its 100 shares and 500 units of collateral, half of it from a pot awarded after it had left.

A late deposit earns only its own seconds. In a realm test, Bob supplies 1,000 YES for the market's whole 1,200 seconds, and the budget receives 3,000 and later 2,000 more. Carol deposits 1,000 YES five seconds before the close. Of the 1,205,000 YES share-seconds, Bob supplied 1,200,000, so the 5,000 budget pays Bob $\lfloor 5{,}000 \cdot 1{,}200{,}000 / 1{,}205{,}000 \rfloor = 4{,}979$ and Carol 20. A split by the inventory at the close would have paid each of them 2,500.

### Staying through the close

The vault stops selling when the market stops trading, so sales stop taking a provider's shares at the close. Share-time ends at the actual close, even when the resolver closes early. In a realm test, a market closes after 1,800 seconds and then idles for 7,200 more, and $L$ still covers only the first 1,800 seconds. YES held 2,000 shares for all 1,800 seconds and NO held 1,000 shares for the last 600, so YES averaged 2,000 shares and NO 333.33. At $p = 5{,}000$, a 9,000 budget paid 7,714 and 1,286.

After resolution, a provider withdraws its shares and redeems the winning ones in the market realm. Losing shares are worth nothing.

### Leaving late, or never

Withdrawals and claims keep working after the close, after resolution and after finalization. There is no deadline and no forfeiture. A realm test reads each provider's reward at the close, and then lets a settlement, a claim or a withdrawal freeze the budget first. In all three orders, each provider collects exactly the amount shown at the close. That includes a provider who left before the close and one whose cooldown ran past it.

## Finalization with inactive providers

Finalization used to wait until no depositor remained. Now `FinalizeMarket` is a state transition that no position can block. On a resolved market it:

1. freezes the budget, if nothing has frozen it yet;
2. redeems for the treasury at most $\lfloor U / 10^{36} \rfloor$ winning shares, the whole shares that no deposit owns, and lowers $D$ by one share and $U$ by $10^{36}$ fine units for each share redeemed. Owned inventory does not change. Losing shares are not redeemed;
3. sends the treasury the budget that no side qualified for, the sale collateral of a side whose last deposit has left, and the remainder of a pot once every participant of that side has taken its part;
4. marks the market finalized and emits `MarketFinalized`, once.

Deposits, pending collateral and uncollected rewards stay claimable. A repeat call sends only value that has become free since, such as the dust a final withdrawal leaves, and otherwise returns 0.

The node run checked three cases with paid transactions on the local chain:

- **Step 10**, above: the market was finalized with both deposits in place and one owner who can never sign. The treasury received 0, and both positions kept their shares and rewards.
- **Step 11:** a market resolved NO and was finalized before anyone settled the budget. Finalization froze the budget itself. The provider kept its 50,000-share deposit and its whole 30,000 reward, and a later settlement allocated nothing.
- **Step 12:** a market had a 25,000 budget and no provider. The treasury received 25,000 once, and a repeat sent nothing.

A realm test runs the same market twice for each outcome: once finalized while every provider is still inactive, and once after they all exit. Every provider withdraws and claims exactly the same amounts in both runs, and the treasury receives the same total.

Rounding remainders wait for every participant. In a realm test with a 10,000 budget and no pool price, so $p = 5{,}000$, Bob supplies 1,000 YES and 500 NO for the first 600 of 1,200 seconds. Carol supplies 1,000 YES and Dave 1,500 NO for all of it. YES averages 1,500 shares and NO 1,750, so the pots are $\lfloor 10{,}000 \cdot 1{,}500 / 3{,}250 \rfloor = 4{,}615$ and 5,385:

| Provider | Share-seconds | Reward |
| --- | --- | ---: |
| Bob | YES 600,000 of 1,800,000; NO 300,000 of 2,100,000 | 1,538 + 769 = 2,307 |
| Carol | YES 1,200,000 of 1,800,000 | 3,076 |
| Dave | NO 1,800,000 of 2,100,000 | 4,615 |

Each pot leaves a remainder of 1. The YES remainder reached the treasury only after Bob, who had left before the close, collected his reward after the market was finalized. The NO remainder waited for Dave, who stayed inactive through the first finalization.

## What each kind of evidence shows

| Source | What runs | What it showed |
| --- | --- | --- |
| Independent model | Python integer and exact-fraction models, written from the specification alone | Lifetime payouts with and without extra claims: 200 two-sided histories, 224,005 operations, 6,649 inserted claims, and no difference for any provider or the treasury |
| Gno tests | The Gno code under `gno test`, with a simulated clock | Exact amounts for offers, depth, budget splits, exits and finalization; the window against an exact history over 4,840 reads; one side against the integer model, operation by operation |
| Local node | Paid transactions on a fresh local `gnodev` chain, with its measured block times | 192 checks in one recorded run, including the 62,307 and 27,693 rewards and finalization with an inactive owner |
| Timed local node | Separate run with real block times | A vault sale, early close and finalization, refusals before expiry, then a withdrawal and claim on the same chain after six hours |

The model's replay compares, after every operation, what each provider and the treasury would receive if everyone exited then. Its 200 histories reached 200 settlements: both sides qualified in 140, one side in 40 and neither in 20. At those settlements, 1,001 rewards went to providers who had already withdrawn their whole deposit on that side. These counts describe the Python model. The separate comparison test checks the Gno implementation against the integer model.

Each source has gaps:

- The model checks the arithmetic of the specification. It says nothing about the Gno code, except through the generated comparison test.
- The Gno tests set the clock. They cover the 30-minute warm-up, vault fills and cooldowns, but not real block timing, and most of them skip cooldowns by back-dating deposits instead of waiting.
- In that first local node run the vault sold nothing. The pool was too young. We ran a separate timed experiment to cover a fill.

### A fill after the real 30-minute wait

On a second local `gnodev` chain, we let blocks arrive in real time. One test account acted as both provider and buyer. The proceeds below are amounts owed by the vault, not a profit from trading with another person. The market opened and the provider deposited 100,000 YES in the same second. The budget was 90,000 ugnot. There was no vault offer at the start. An early order spent 50,000 ugnot at the AMM for 97,278 YES, leaving the vault inventory untouched.

| Seconds after the deposit | What the local node recorded |
| ---: | --- |
| 1 | No vault offer. The AMM had 952,722 YES and 1,050,000 NO. |
| 1,804 | 99,999 YES offered at 5,302 bps. A quote for 26,510 ugnot returned 50,000 shares, all from the vault. |
| 1,806 | The purchase filled for that amount. The resolver closed the market early. |
| 1,807 | The resolver recorded YES. |
| 1,808 | The market was finalized with the provider’s 50,000 remaining YES still recorded. |

The purchase cost exactly `50,000 × 5,302 / 10,000 = 26,510` ugnot. The provider had supplied all the eligible share-time, so its preview showed the whole 90,000 ugnot budget as well. The resulting **116,510 ugnot** was a claimable balance subject to the cooldown, not a payment at finalization. Both the claim and the withdrawal were refused while the cooldown was still running. Neither attempt changed the position.

Setup passed 37 checks. The fill, close and finalization phase passed 51. The observation at second 1,804 is when the test read the offer, not a change to the 1,800-second rule.

### Withdrawing shares and claiming proceeds after six hours

The deposit landed on December 13 at 21:47:47 UTC. The resolver closed the market about half an hour later, but the cooldown still ran until 03:47:47 UTC on December 14. The node refused another claim with 298 seconds left and another withdrawal with 297 seconds left. We read the countdown 60 times in the final minutes. Each reading matched the deadline minus the chain time returned by the same query.

When the countdown reached zero, the wallet preview showed 50,000 YES to withdraw and 116,510 ugnot to claim. Our first withdrawal attempt stopped in simulation. It needed 103,604,462 gas against a limit of 100,000,000. The simulation printed `VaultWithdraw`, but it reported height zero and no transaction hash. The chain included no withdrawal from that attempt. The share and collateral balances were unchanged.

We raised the requested gas limit to 200,000,000 and made separate follow-up calls on **the same chain and the same deposit**. We did not start a new clock. The times below include the time we spent checking the simulation and preparing those calls.

- **21,831 seconds after the deposit**, at block 19,803, the owner withdrew the remaining 50,000 YES. The withdrawal returned two numbers: `50000 116510`. Only the first represented a transfer. The second was the collateral now pending. The router still held 116,510 ugnot.
- **21,832 seconds after the deposit**, at block 19,805, the router transferred 116,510 ugnot to the owner. Nothing remained to collect. The node refused both repeat calls.
- **21,887 seconds after the deposit**, at block 19,860, another finalization paid zero.

This evidence comes from the original run and follow-up transactions, not a single uninterrupted test. The same account played all the roles. A [separate Gno test with six accounts](/blog/when-a-vault-position-can-disappear/) checked who received each asset using a simulated clock.

### What the timed transactions cost

**Update (2026-12-14).** We checked all 18 included transactions against the blocks and execution results of that same local chain. Here are eight of them. Gas measures work by the virtual machine. The last column shows the storage charge less any refund in `ugnot`. Neither column is the price charged for the shares.

| Local block | Operation | Gas used | Net storage charge (ugnot) |
| ---: | --- | ---: | ---: |
| 10 | Buy before the window, filled by the AMM | 63,394,008 | 516,500 |
| 1,647 | Buy after the window, filled by the vault | 45,909,867 | 169,200 |
| 1,653 | Finalize with the deposit still recorded | 31,158,098 | 0 |
| 1,655 | Finalize again | 19,757,224 | 0 |
| 1,657 | Claim before the cooldown ended, refused | 11,095,138 | 0 |
| 1,659 | Withdraw before the cooldown ended, refused | 21,253,350 | 0 |
| 19,803 | Withdraw the remaining 50,000 YES | 103,604,462 | −337,500 |
| 19,805 | Claim the proceeds and reward | 21,440,958 | 1,200 |

For the purchase at block 1,647, the router's balance rose from 90,000 to 116,510 ugnot. The signer's balance fell by more than that 26,510 difference. The transaction had a flat fee of 1,000,000 ugnot. The block recorded two storage deposits: 105,000 ugnot for the AMM and 64,800 for the router. The same transaction released 600 ugnot from the shares realm. The signer's balance therefore fell by `26,510 + 1,000,000 + 169,800 - 600 = 1,195,710` ugnot. The 600 ugnot release was separate from the two new deposits. This measurement does not show whether the buyer will recover those deposits.

At block 19,805, the owner received 116,510 ugnot but the wallet balance **fell by 884,690 ugnot**. The cost of this claim was the flat fee plus a 1,200 ugnot storage charge. That left `116,510 − 1,000,000 − 1,200 = −884,690` ugnot as the balance change. We checked the transfer against the router's balance, the bank transfer and the `ProceedsClaimed` event. Looking only at the wallet balance would have hidden the payment.

The two refused calls in the table each consumed gas and charged the flat fee. Neither paid out of the vault. These are costs for this local configuration. The two purchases differed in size and pool state, so the table cannot tell us how much a buyer would save by switching venues.

## Trade-offs and limits

- **A conservative offer, not a fair one.** The high favors providers relative to other prices in the same pool. It cannot guarantee a fair price in another market. A brief high keeps the vault's price up for 1,801 to 1,950 seconds after it ends, and fewer buyers use the vault in that time. The window cannot detect a price that was wrong for its whole length, and no quote promises anything about prices outside this pool.
- **The warm-up.** A pool needs 1,800 seconds of two-sided liquidity before the vault sells, and again after a reserve reaches zero. A market without a continuous price history may never sell from the vault.
- **All-or-nothing depth.** A side larger than the pool's thinnest reserve plus one share sells nothing until the pool deepens or providers withdraw. One low observation keeps the offer away for up to 1,950 seconds after it ends. The rule limits each offer, not the total turnover when providers refill a side.
- **Share-time counts shares.** A share-second counts the same at any price. Between the sides, the split uses the lifetime average inventory times the lifetime average price. That differs from the average value supplied when a side's inventory and its price move together.
- **Capital, not wallets.** A large deposit that stays briefly earns in proportion to its size and time, and time before a budget top-up counts. Rewards are not equal per wallet.
- **Remainders and inactive owners.** Rounding leaves small remainders, which wait until every participant of a side has taken its part. An owner who never returns keeps its entitlement. Nothing expires, and its storage stays after finalization.
- **No funded exits.** The budget never pays for a sale, so a seller needs an AMM route for any shares left after the book fills.
- **Cooldowns.** Every deposit locks the provider's withdrawals and claims for six or 24 hours, and a further deposit starts the lock again. Adding to the incentive budget does not.

## A replay with moving prices

**Update (2026-12-15).** We [replayed the sale rule](/blog/vault-prices-in-a-moving-market/) over two hours of Polymarket YES trades recorded on Polygon. The modeled pool followed each completed minute's volume-weighted average price immediately, one minute late or five minutes late. In the more volatile hour, none of the 109 router fills fell below the latest mark with no delay or a one-minute delay. With a five-minute delay, 11 did. The mark for NO was the complement of the YES price. The trades tell us nothing about how deep a Gaze pool would have been or what its providers would have earned.

## Not verified

- How the window performs under sustained public trading or what each window operation costs. The timed run measured whole transactions on a local chain.
- Whether 1,800 seconds, 150-second intervals and 1:1 depth suit real markets. They are evaluation constants.
- How often the vault would fill at its high in real markets, and what providers would earn.
- A formal proof of the arithmetic bounds. The tests and the model are not a proof.
- Collection after the longer, 24-hour cooldown on a real clock. The six-hour run used an earlier interface: a MsgRun to withdraw and a MsgCall to claim. It did not test a wallet sending both as direct calls or the later removal of the position record.
