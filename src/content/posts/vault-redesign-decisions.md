---
title: "Gaze vault redesign: decisions"
description: "Six decisions for the vault rewrite: product-sum accounting on each side, merge-only rebalancing, a floor of one base unit, unchanged dust handling, third-party deposits that cannot reset cooldowns, and budget payouts that only update gains."
pubDate: 2026-12-11
order: 4
---

> **Update (2026-12-14).** The decisions below are a dated record of 2026-12-11, with the changes of 2026-12-12 and 2026-12-13 listed at the end, and the text is kept as written. On 2026-12-14 the vault changed again: D1 and D3 stay, D2 is removed, D4 and D6 are replaced, D5 is extended, and a price rule is added. [Vault offers and share-time incentives](/blog/vault-offers-and-share-time/) describes the current design, and the [last update](#update-2026-12-14-the-vault-in-the-current-code) lists the change for each decision.

This post records the decisions we made for the Gaze vault on 2026-12-11, with the reason for each. They build on the [vault bug story](/blog/lp-vault-last-one-out/), the [survey of production systems](/blog/production-lp-accounting/), and the [check of Liquity's Stability Pool](/blog/liquity-stability-pool-check/). The code we compared against is the upstream z-fi/pm `PMHookRouter.sol` at commit `ef1bbd9` and Liquity v2 `StabilityPool.sol` at commit `d262669`.

**Updates:** five details changed during implementation and review on 2026-12-12, and claims and budgets changed after a further review on 2026-12-13. Both are listed at the [end of this post](#update-2026-12-12-changes-during-implementation).

## How the vault maps onto Liquity

Each side of a market (YES or NO) gets its own pool. In the table, `T` is the total deposited on that side.

| Liquity Stability Pool | Our vault (one per side) |
| --- | --- |
| BOLD deposit `d` | outcome tokens deposited (YES or NO) |
| `offset(debt, coll)` | sale: buyer takes `sold` tokens, pays `proceeds` collateral |
| `P *= (T - debt)/T` | `P *= (T - sold)/T` |
| `S[scale] += P * coll / T` | `S[scale] += P * proceeds / T` |
| compounded `= d * P / P_t / 1e9^k` | tokens still owned `= d * P / P_t / 1e9^k` |
| gain `= d * (S - S_t)/P_t` (+spans) | collateral earned = same |
| `MIN_BOLD_IN_SP` | min inventory floor while depositors exist |

Four differences matter:

1. **Rebalance.** Our port swaps tokens of one basket into the other side's token and keeps them in the same basket, so each basket holds both YES and NO (mixed baskets). In Liquity terms that is an offset plus a deposit of other-side tokens that belong to the same depositors. Liquity has no such operation.
2. **Settlement.** `SettleRebalanceBudget` merges pairs and consumes both sides. That is two offsets, which map cleanly.
3. **Resolution.** Losing tokens are worth 0 and winning tokens are claimed. Withdrawals keep working.
4. **Pricing a deposit.** Liquity deposits are 1:1 BOLD, so no price is needed. If each side holds only its own token, a deposit of `d` tokens has an initial value of `d`, and no price is needed either. That removes the `unitsFor()` price and the TWAP manipulation at deposit time that the earlier review found.

The upstream rebalance, `PMHookRouter._rebalanceBootstrapVault` (L2358-2492), has two legs:

- It merges `min(yesShares, noShares)` pairs into collateral (L2407-2413). Both sides lose the merged tokens, and the collateral goes out as fees through `_distributeFeesSplit` (L408-430). In Liquity terms that is one offset on each side, with gains paid in collateral. It maps exactly.
- It then spends the rebalance budget, which is protocol money and not depositor tokens, to buy the scarce side. It adds the bought tokens to that side's inventory without minting vault shares (L2464-2481), which raises tokens per unit for every holder of that side. In Liquity terms that is a donation of tokens to the pool, and `P` would go up: `P *= (T + added)/T`. Liquity has no operation that raises `P`.

## D1. Each side uses product-sum accounting

Each side tracks a running product `P`, a gain sum `S` per scale, and the scale. This is the product-sum method from Liquity's 2020 paper, "Scalable Reward Distribution with Compounding Stakes", which Liquity v1 and v2 both use. Pro-rata units go away.

- `P` is kept with 36 decimal places (1e36). When a sale would push it below 1e27, the vault multiplies it by 1e9 and moves to the next scale, as many times as needed, computing from the untruncated product.
- The check that `P > 0` runs after the rescaling. Liquity v2 checks it before, which our fuzz showed can revert at a small floor.
- Gains count the deposit's own scale and at most two later scales. A deposit is worth `d*P/P_t/1e9^k` after `k` scale changes, and 0 after more than 8.
- Every operation rounds down, toward the pool. There is no error carry: v1's carry over-claimed, and Liquity removed it.
- Every touch re-bases the deposit. The vault settles gains to pending, overwrites the deposit with its compounded value, and takes fresh snapshots.
- `min(gain, held)` stays only as a backstop. Tests assert that it never binds.

These parameters match the choices in Liquity v2. They are design parameters, and we chose them for our own bounds: shares are backed one to one by int64 coin amounts, so a side holds fewer than $2^{63}$ tokens.

**How we implement it.** Liquity v2's code is under the Business Source License 1.1, so Gaze does not port it. We wrote a specification of the method and of D1 to D6 in our own words. A separate implementer, who has not read the v2 source or our test ports of it, writes the Gno code from that specification, the 2020 paper and Liquity v1's MIT-licensed contracts. The process and who saw which source are recorded with the code. We will get a legal review before any production deployment.

**Why.** Product-sum accounting removes the unit inflation, the index that rounds a sale to 0, the last-holder remainder, and the basket closing that hit healthy baskets. In about 2,700 fuzz runs it stayed solvent, with 0 over-claims and payouts identical across exit orders. The one exception in the fuzz was the LP that Liquity's floor kept from exiting; D3 handles the floor differently.

## D2. Rebalancing follows upstream, so each side holds one token

**Update (2026-12-14):** This decision was removed. See the [last update](#update-2026-12-14-the-vault-in-the-current-code).

- The vault merges `min(YES, NO)` pairs into collateral. That is a sale on both sides: each side's depositors lose `merged` tokens and earn collateral.
- The collateral is split between the sides by the TWAP price `p`. The YES side gets `merged * p`, and the NO side gets `merged * (1-p)`. This follows the intent of upstream `_distributeFeesSplit`, without its fee and budget split. Our port has no budget split on merges today.
- Upstream then spends the budget to buy the scarce side. We drop that leg for now. It needs an operation that raises `P`, which Liquity does not have and which no research source covers.
- The merge alone replaces our port's AMM swap rebalance.

**Why.** Mixed baskets caused the deposit pricing problem from the earlier review. Deposits into a mixed basket were priced at the pool's spot price until `UpdateTwap` was called, and a spot push moved 7.6% of value from the incumbent LP to the newcomer. Mixed baskets also do not map onto Liquity. A single-token side needs no price at deposit time, because a deposit of `d` tokens has value `d`.

## D3. Each side keeps a floor of 1 base unit while it has depositors

This mirrors Liquity v2's `MIN_BOLD_IN_SP`.

- Vault fills stop at `tokens - floor`. The rest of a buy routes to the AMM or mint path, as it does today.
- A withdrawal that would leave `0 < D < floor` reverts. Withdrawing to exactly 0 is allowed only when it empties the side completely, so the last depositor can always exit in full. Liquity differs here: its last LP is stuck with 1 BOLD. The rule is safe for us because only sales touch `P`, and sales cannot cross the floor.
- When `D` returns to 0 with no depositors, `P` resets to 1e36 and the scale resets to 0. We need no epochs, because no stake exists at that point.
- Our shares are int64 coins, so $D < 2^{63} \approx 9.2 \times 10^{18}$. That bounds the new `P` after any sale:

$$
P_{\text{new}} \ge \frac{10^{27} \cdot \text{floor}}{D} \ge \frac{10^{27}}{9.2 \times 10^{18}} > 0
$$

With a floor of 1, `P` never reaches 0.

**Why 1 base unit.** Our bound on `D` makes it sufficient, and a larger floor would strand more inventory.

## D4. Dust after resolution stays where it is today

**Update (2026-12-14):** This decision was replaced. See the [last update](#update-2026-12-14-the-vault-in-the-current-code).

Rounding dust, meaning tokens and collateral that no depositor owns, stays in the router. This matches today's code and upstream. `FinalizeMarket` already sends the router's remaining winning shares and the budget to the treasury once no depositor remains. Upstream sends them to its DAO.

**Why.** The existing finalization already moves these leftovers out, so dust needs no new path.

## D5. Third-party deposits cannot reset the receiver's cooldown

**Update (2026-12-14):** This decision was extended. See the [last update](#update-2026-12-14-the-vault-in-the-current-code).

A vault deposit credits a position whose holder is the caller, or the `to` of a mint path that the caller pays for: the Buy mint fallback, `MintAndVault`, `ProvideLiquidity` and `Multicall`.

Under product-sum accounting, a deposit for someone else only adds tokens to their deposit and re-bases it. It cannot change `P`, `S` or another depositor's value. The one remaining lever is the cooldown, so two rules apply:

- A deposit made for someone other than the caller must not reset the receiver's `LastDeposit`.
- Such a deposit is not allowed when the receiver already holds a deposit. Otherwise a third party could force the receiver's pending gains to be re-based at a moment of its choosing.

**Why.** QuickSwap H-01, Munchables H-01 and Velocimeter H-1 share this root cause, and all three were rated High. Liquity, the FPMM and Azuro all credit only the caller. Our own earlier review also found that a 1-token deposit for another provider restarted their withdrawal cooldown.

## D6. Budget payouts at settlement only update gains

**Update (2026-12-14):** This decision was replaced. See the [last update](#update-2026-12-14-the-vault-in-the-current-code).

Budget distribution at settlement (`distributeBudget`) becomes a gain-only update on each side that has depositors:

$$
S[\text{scale}] \mathrel{+}= \frac{P \cdot E}{D}
$$

No tokens change. Closed baskets disappear, so the earlier review note N2 no longer applies.

**Why.** A budget payout adds collateral and takes no tokens. In product-sum terms it is a sale with $Q = 0$: `S` grows and `P` stays the same.

## Update (2026-12-12): changes during implementation

The vault is now implemented. An implementer who had not read the Liquity v2 source wrote it from our specification. A separate reviewer then checked it against two models built from that specification, an integer model and an exact-fraction model. The core matched the integer model exactly over 1,474 operations. The review changed five details of the decisions above:

- **Gains (D1).** Gains now count the deposit's own scale and up to 8 later scales, the same range as the deposit itself. With only two later scales, a deposit three scales old could still hold a few shares, so collateral paid to a nearly empty side could end up with no owner.
- **Floor (D3).** The floor limits sales only. A withdrawal can always take the depositor's own deposit. A side resets when its last deposit leaves, and any shares left over are rounding dust that nobody owns.
- **Dust (D4).** Once no depositor remains, `FinalizeMarket` also sends each side's leftover collateral to the treasury. Collateral that a depositor has earned but not claimed stays claimable.
- **Deposits for another account (D5).** A deposit credited to another account is refused if that account holds a deposit or unclaimed collateral on either side. Claims wait for the same cooldown as withdrawals, so such a deposit could otherwise delay a claim.
- **Budget split (D6).** The budget is split between the two sides by the value of each side's shares (shares times price), measured before the settlement merge. Upstream z-fi/pm does the same. Our earlier port split it by price alone.

## Update (2026-12-13): claims and budgets

A further review found that the time at which providers claimed their earnings changed how much they received. [Claiming early changed LP payouts](/blog/claiming-early-changed-lp-payouts/) explains the cause and the fix. The decisions above changed as follows:

- **Claims (D1).** A claim pays the collateral earned so far and no longer settles the deposit. Only deposits and withdrawals settle.
- **Units (D1).** Deposits are recorded in units of 10^-36 share, so settling never cuts a deposit to whole shares.
- **Budget (D6).** Each side tracks the inventory no deposit owns, and a budget is divided by the inventory deposits do own, both within a side and between the two sides. A side takes part only if it owns at least 10^-18 share after the settlement merge, and the budget can be funded only while the market trades.

## Update (2026-12-14): the vault in the current code

The [Onyx implementation](https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/v2/router) includes the December 14 changes to pricing, incentives and finalization. We chose the window and depth parameters for evaluation. [The replay](/blog/vault-prices-in-a-moving-market/) measures the cost of those choices over two price paths. The original decisions compare as follows:

- **D1.** Kept, with the changes of 2026-12-12 and 2026-12-13. The same snapshots also measure share-time: next to $S$, each side adds $P$ times the elapsed seconds to a time index.
- **D2.** Removed. Each side sells only its own shares. [`SettleRebalanceBudget`](https://github.com/junhoyeo/gaze/blob/a34e497724b4c4574cad38c4173d93e0fb9cf519/r/gaze/router/settlement.gno#L74) allocates the funded budget and reports zero merged pairs. The budget never subsidizes a sale.
- **D3.** Kept. Sales still leave one share. A side also needs sustained pool depth before it sells, which is a separate condition.
- **D4.** Replaced. `FinalizeMarket` no longer waits for depositors to leave. It redeems only whole winning shares that no deposit owns, sends the treasury only value that no one can claim, and can run again for new dust.
- **D5.** Extended. A deposit for another account is also refused while the receiver holds share-time that can still earn a reward. The withdrawal cooldown, six hours or 24 hours for a deposit within 12 hours of the scheduled close, is fixed when the deposit lands.
- **D6.** Replaced. The budget is allocated once, at the close, by share-time over the market's life: between the sides by average owned inventory times the lifetime price, and inside a side by each provider's share-time. The budget never enters $S$.
- **Price.** New. A side sells at the highest pool price of the last 1,800 seconds plus half the spread, capped at par, and only while the pool's thinnest reserve over that time covers the whole offer. The TWAP that D2 used is now informational.
- **Position records.** The router removes a record only at the end of the owner's own withdrawal or claim, once both sides are fully collected. An empty deposit can still have a claim on a future budget. [When a vault position can disappear](/blog/when-a-vault-position-can-disappear/) compares balances and record counts before and after the change.
- **Calls.** The `Multicall` mentioned under D5 was retired. A wallet uses [individual messages in the same transaction](/blog/what-a-wallet-sends/#one-transaction-instead-of-a-batch) when several operations must succeed together.
