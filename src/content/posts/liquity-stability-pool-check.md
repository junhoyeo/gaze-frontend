---
title: "Checking Liquity's Stability Pool before we adopt its design"
description: "The product-sum math, what Liquity v2 changed and why, a rounding proof sketch, two fuzz campaigns, and three caveats for a pool that buyers drain on purpose."
pubDate: 2026-12-11
order: 3
---

> **Update (2026-12-14).** This check is dated 2026-12-11, and the text below is kept as written. How its three caveats were handled in the vault that followed is noted under [What we carry into our implementation](#what-we-carry-into-our-implementation). Since 2026-12-14, the vault also uses the product-sum snapshots to measure share-time for incentives; [Vault offers and share-time incentives](/blog/vault-offers-and-share-time/) describes it.

Liquity's Stability Pool has the same shape as our vault. Depositors put in one token, BOLD. Liquidations use it up and pay the depositors in collateral. In our vault, buyers use up outcome tokens and pay collateral. The [previous post](/blog/production-lp-accounting/) ended with a recommendation to adopt this design. Before adopting it, we checked its math, its history, and how it behaves under our traffic.

**License note.** Liquity v2's contracts, including `StabilityPool.sol`, are published by Liquity AG under the Business Source License 1.1 ([LICENSE](https://github.com/liquity/bold/blob/main/contracts/LICENSE)). It allows copying, modification and non-production use. Production use needs Liquity AG's approval until 2027-09-01, when the license changes to GPL-2.0-or-later. The method itself is described in Liquity's 2020 paper, and Liquity v1's contract files carry an MIT license header. We read v2's code only to study and test the design. The Python ports described below were test oracles; they are not part of Gaze. Gaze's vault is written separately, from a specification in our own words, by an implementer who has not read the v2 source (see [the redesign decisions](/blog/vault-redesign-decisions/)).

We read `StabilityPool.sol` in liquity/bold at commit `d262669` ([source](https://github.com/liquity/bold/blob/d262669ef3c4d37bf0544df3bb2624c07b8a5ee0/contracts/src/StabilityPool.sol)). Line numbers below refer to that file unless noted.

## The product-sum idea

The design comes from Richard Pardoe's paper "Scalable Reward Distribution with Compounding Stakes" from December 2020 ([source](https://github.com/liquity/dev/blob/3e64ee1b52c50d51587c64c1cf75e0ba82934979/papers/Scalable_Reward_Distribution_with_Compounding_Stakes.tex)).

Take a pool with total deposits $D$. A liquidation absorbs $Q$ of it and pays $E$ in collateral. Every deposit shrinks by the same factor, $1 - Q/D$, and earns a pro-rata share of $E$. After $n$ liquidations, a deposit $d_0$ is worth:

$$
d_n = d_0 \prod_{i=1}^{n} \left( 1 - \frac{Q_i}{D_{i-1}} \right)
$$

The pool keeps that running product as $P$. A later deposit stores $P_t$, the value of $P$ when it joined, so its current value is $d_t \cdot P_n / P_t$. Gains work the same way, through a running sum $S$.

On each liquidation, which is a sale in our vault, the pool updates $S$ first, using the old $P$ and $D$. Then it updates $P$, and then $D$:

$$
S[\text{scale}] \mathrel{+}= \frac{P \cdot E}{D}
$$

$$
P \leftarrow \frac{P \cdot (D - Q)}{D}
$$

$$
D \leftarrow D - Q
$$

A depositor's value and gain depend only on its own snapshot and the current $P$ and $S$:

$$
\text{compounded deposit} = \frac{d \cdot P}{P_t \cdot (10^{9})^{k}}
$$

$$
\text{gain} = \frac{d \cdot (S - S_t)}{P_t}
$$

Here $k$ is the number of scale changes since the snapshot. When $P$ gets too small, the pool multiplies it by 1e9 and increments the scale. The factor $(10^{9})^{k}$ undoes those rescales for older deposits. Across scales, the gain adds the later sums, divided by 1e9 for each step:

$$
\text{gain} = \frac{d}{P_t} \left( S_s - S_t + \frac{S_{s+1}}{10^{9}} + \frac{S_{s+2}}{10^{18}} \right)
$$

No units are minted, and a deposit never changes anyone else's state. A withdrawal changes only the caller's deposit and $D$. It never changes $P$ or $S$, so one LP's payout does not depend on when the others exit.

## What v2 does in code

- `P_PRECISION = 1e36`. When a sale pushes $P$ below 1e27, a `while` loop multiplies it by `SCALE_FACTOR = 1e9` and increments the scale. $P$ stays in [1e27, 1e36] ([L383-L411](https://github.com/liquity/bold/blob/d262669ef3c4d37bf0544df3bb2624c07b8a5ee0/contracts/src/StabilityPool.sol#L383-L411)).
- The loop multiplies the untruncated numerator $P \cdot (D - Q)$ by 1e9 before it divides by $D$. Commit `465d31a6` gives the reason: "To avoid amplifying error."
- The loop condition is a strict `<`. With `<=`, $P$ could end above 1e36, and one scale could then drop by more than 1e9, which breaks the gain math across scales. ChainSecurity reported this as CS-BOLD-042, and it was fixed.
- `SCALE_SPAN = 2`. Gains count the snapshot scale and 2 later scales.
- `MAX_SCALE_FACTOR_EXPONENT = 8`. The compounded deposit divides by $(10^{9})^{k}$ for $k \le 8$ and is 0 beyond that.
- Gains are capped with `min(gain, collBalance)` and `min(gain, yieldGainsOwed)` (L467, L484). Commit `eb0de768` added the caps: "Even though we haven't found any examples of insolvency through fuzzing, we haven't formally proved that it's impossible either. Thus, we clamp coll & yield gains in order to avoid underflows in case of a theoretical bank run."
- `MIN_BOLD_IN_SP = 1e18` ([L73-L77](https://github.com/liquity/bold/blob/d262669ef3c4d37bf0544df3bb2624c07b8a5ee0/contracts/src/StabilityPool.sol#L73-L77)). Liquidations leave at least 1 BOLD in the pool, and a withdrawal that would leave less reverts (L318). The pool never empties.
- Every touch of a deposit re-bases it. The pool pays or stashes the gain, overwrites the deposit with its compounded value, and takes fresh snapshots (`_updateDepositAndSnapshots`, L555-L579).
- There is no error carry and there are no epochs. Every step rounds down, toward the pool.

## How v2 got here

Liquity v1 (2021) stored $P$ at 1e18, rescaled at most once per liquidation, carried rounding errors into the next liquidation, and used epochs for a pool that hit exactly 0. All four changed.

### GHSA-m9f3: P could reach 0

[GHSA-m9f3-hrx8-x2g3](https://github.com/liquity/dev/security/advisories/GHSA-m9f3-hrx8-x2g3) is a v1 advisory, published 2023-03-01 with severity low (CVSS 3.1 score 3.1). It lists Kristián Balaj as the reporter and a bounty of $10,000.

v1 rescaled $P$ by only one factor of 1e9. A liquidation that left less than 1e-9 of the pool therefore left $P$ below 1e9. In the advisory's example, $P$ started at 1e18. One such liquidation took it to 1e9, a second one after a refill took it to 1, and a third gave `newP = 0`, which hit `assert(newP > 0)` and reverted.

The fix, [liquity/dev#1044](https://github.com/liquity/dev/pull/1044), merged on 2025-04-11. It rescales twice when needed, keeps at least 1 LUSD in the pool, and removes epochs. v1 mainnet contracts are immutable, so the fix changed the repository only. v2 had already ported the double rescale in [PR #199](https://github.com/liquity/bold/pull/199), merged on 2024-06-14. Its current `while` loop handles any number of rescales.

### Error carry over-claimed

v1 carried each rounding remainder into the next liquidation (`lastETHError_Offset`, `lastLUSDLossError_Offset`). The carry is only correct when total deposits are the same at the next update. With deposits and withdrawals in between, the carried absolute error is divided by a different total, so the correction overshoots or undershoots. Liquity's [PR #438](https://github.com/liquity/bold/pull/438) describes the result:

> This causes that over a sequence of liquidations, the ratio between the initial `P` and the final `P` is bigger than the ratio between the initial total amount of deposits and its final value.

When $P$ falls more slowly than the deposits, the sum of claims can exceed the pool, and the last claim underflows. Liquity patched the carry three times: [PR #438](https://github.com/liquity/bold/pull/438), [PR #552](https://github.com/liquity/bold/pull/552), and dev commit [7fea84a3](https://github.com/liquity/dev/commit/7fea84a3a25f5675bbc00afd7d3e7dfd3b674d5c). The v2 README still listed the remaining over-claims as Known Issues 8 and 19 ([README](https://github.com/liquity/bold/blob/9b42a46d3f7ee9382be9558acf013ea8d49dbe1b/README.md#L1434-L1446)).

### The 2025 redeployment removed both

On 2025-02-12, Liquity "was informed of a potential issue affecting Liquity V2 Stability Pools". On February 18 it described "an issue that could result in the loss of funds held in these contracts" ([blog](https://www.liquity.org/blog/liquity-v2-redeployment)). The fix shipped in a full redeployment on 2025-05-19, after a Cantina contest and re-audits by ChainSecurity and Dedaub. No user losses were known to the team. The technical root cause was never published, so we have not verified it.

The fix reached main through [PR #860](https://github.com/liquity/bold/pull/860), merged on 2025-03-18. It deleted all error carry and the epochs. It raised $P$ precision from 1e18 to 1e36 and added the `while` rescale, `SCALE_SPAN = 2`, `MAX_SCALE_FACTOR_EXPONENT = 8` and `MIN_BOLD_IN_SP = 1e18`. It also replaced the old approximate test tolerance with one-sided "insolvency" checks: the pool must hold at least the sum of claims.

### Why epochs went away

Epochs existed only for a pool that hits exactly 0. The comment that v1 deleted explains: "Whenever a liquidation fully empties the Stability Pool, all deposits should become 0. However, setting P to 0 would make P be 0 forever, and break all future reward calculations." Once a floor makes a full drain impossible, $P$ never needs a reset, and epochs become dead code. The v1 repository removed them in commit [800e820f](https://github.com/liquity/dev/commit/800e820fe8ab2b58ea42c9022951c4a0ba306d73), and v2 removed them in commit `6cf4343c`.

## Why rounding does not over-claim: a proof sketch

With $D$ tracked exactly and every step rounded down, the pool cannot owe more than it holds. For one sale:

- $S$ grows by $\lfloor P \cdot E / D \rfloor$. Each depositor's gain is at most its exact share of $E$.
- $P$ becomes $\lfloor P \cdot (D - Q) / D \rfloor$. Each compounded deposit is at most its exact share of $D - Q$.
- $D$ becomes $D - Q$ exactly.
- Claims round down again, for both the compounded deposit and the gain.

Each step multiplies by a factor of at most 1 and rounds down. So for any deposit, the ratio of the current $P$ to its snapshot is at most the exact product of the sales since the snapshot:

$$
\frac{P}{P_t} \le \prod_{j} \frac{D_j - Q_j}{D_j}
$$

The exact shares sum to $D$, so the compounded deposits sum to at most $D$. The same argument covers gains, because every depositor uses the same rounded increments of $S$.

One step looks risky. $P_t$ is itself a rounded value, and it sits in the denominator. It is still safe: the chain of updates from $P_t$ to $P$ starts at the stored $P_t$, which is exactly what the depositor snapshotted, so the inequality holds.

This is only a sketch. Liquity says in commit `eb0de768` that it has no formal proof either.

## What our fuzzing found

### Our own integer check

We ported the v2 offset, compounded deposit, gain and snapshot logic and compared it with an exact `Fraction` model. We ran 300 random runs, 200 mixed and 100 that drain to the floor. Each run had 400 steps, 6 users, deposits from 1 to 1e18, and a floor of 1 base unit.

- After every step, the sum of compounded deposits stayed at or below $D$, and the sum of gains stayed at or below the collateral held. There were 0 over-claims.
- Every depositor's compounded value stayed at or below its exact value.
- The most rescales in one run was 150.
- The most principal dust was 4 base units. The most collateral dust was 126 base units.

### A line-by-line test port against an exact model

A second campaign ported `StabilityPool.sol` line by line for testing only, with checked 256-bit arithmetic, and compared it with an exact `fractions.Fraction` model after every event. It covered about 2,400 runs and about 600k events.

| Property | Result |
| --- | --- |
| Sum of compounded deposits <= total deposits | 0 over-claims. Dust <= 13 base units at deposits <= 1e27, and 1.1e13 at 1e40 |
| Gains without the `min` cap | 0 over-claims. The cap bound in 0 of more than 1M depositor checks |
| Error against the exact model | 0 bound violations, 0 over-payments |
| Exit order | Collateral and yield payouts identical in all 1,440 orders. BOLD payouts differed only for the LP that the floor blocked (L318), by less than `MIN_BOLD_IN_SP` |
| Turnover workload, 200 rounds | Scale reached 6, P stayed in [1e27, 1e36], principal error <= 1, collateral error <= 108,421 base units (relative 2e-19) |
| Dust workload, 200 rounds | Up to scale 526, principal error <= 1, collateral error <= 9 base units. Passed at a floor of 1e18, and at a floor of 2 with refills <= 1e24. Reverted at a floor of 2 with 1e30 refills (caveat 1 below) |

The exit-order test used 120 random states with 6 random exit orders each, at two floors (1e18 and 3). That is 720 + 720 = 1,440 exit orders.

For comparison, the unit vault in our upstream model reverted at round 89 with `VaultSharesOverflow` under half turnover, and its index rounded a whole sale to 0 after 60 rounds. The product-sum model showed neither problem.

Both campaigns ran on Python ports, not on the EVM. Equivalence with the deployed bytecode is not verified, and neither campaign searched for adversarial inputs.

## Three caveats for our implementation

### 1. P > 0 is checked before the rescale

v2 checks `require(newP > 0)` at L399, before the rescale loop at L406-L411. `newP` is 0 when $P \cdot (D - Q) < D$. After a sale, $P$ is at least 1e27 and $D - Q$ is at least the floor, so the worst case is $D > 10^{27} \cdot \text{floor}$. At v2's floor of 1e18 that needs $D > 10^{45}$, and the fuzz never hit it.

With a small floor it is reachable. Take a floor of 2: deposit 1e33, sell down to 2, refill 1e33, and sell down to 2 again. The first sale leaves $P$ = 2e30. The second reverts with "P must never decrease to 0". In Liquity the trove fixes the size of a liquidation. In our market the buyer picks the sale size, so any buyer can hit this on a deep pool. No funds are lost, but the revert blocks sales that take almost the whole pool.

The fix is to require a positive numerator ($D - Q > 0$) and then rescale. A port variant with that change reached scale 18 on the same sequence, and its compounded values matched the exact model within 1 base unit.

### 2. SCALE_SPAN strands some gains

Gains use only the snapshot scale and the next two. A deposit that has crossed three or more scales is worth at most 1e-18 of its stored value. It still absorbs its share of each sale, but it receives 0 collateral for it. That collateral stays in the pool's balance, and nobody can claim it.

Here is an example with a floor of 3. A deposits 1e36. Two maximal sales take the pool to scale 3, with A holding 5e8. B deposits 5e8 at scale 3. A sale of 5e8 tokens for 1e18 collateral pays B 5e17, its exact share. A's exact share is 5.000000015e17, but A is paid 1.5e9. The 5e17 that A lost stays in the pool after everyone exits.

At realistic sizes the loss is small. With deposits at or below 1e27 and prices at or below 1, the most collateral lost to the span cutoff was 372,974 base units at a floor of 1e18 and 820,132 base units at a floor of 3. That is at most 1.8e-16 of that depositor's exact gain.

### 3. Gains can overflow at high prices

The gain multiplies `initialDeposit * normalizedGains` (L467). If every sale pays at most 1 unit of collateral per token ($E \le Q$), $S$ stays at or below 1e36 per scale, and an overflow needs a deposit above 1.16e41 base units. If collateral has more decimals than the outcome token, that bound scales by the ratio.

At high prices the multiplication does overflow. We reproduced it with a deposit of 1e27, a pool of 1e27, and sales of half the pool at $E = 2 \cdot 10^{14} \cdot Q$. After the second sale, the gain calculation reverted. Withdrawals and top-ups for that depositor call it first, so the deposit was locked for good. A price of 1e14 is unrealistic for Liquity, so this is not a Liquity bug. For us, it means keeping prices at or below 1 in shared units or using a 512-bit mulDiv.

## What we carry into our implementation

The model holds up under our usage. Decision D1 in the [redesign decisions](/blog/vault-redesign-decisions/) adopts it with one change from v2: it checks that $P > 0$ after the rescale loop, which fixes caveat 1. Caveats 2 and 3 remain limits to respect: gains past the span become stranded dust, and the gain multiplication needs prices at or below 1 in shared units or a 512-bit mulDiv.

**Update (2026-12-14).** All three caveats are handled in the vault that followed:

- **Caveat 1.** The vault checks $P > 0$ after the rescale loop, as D1 decided.
- **Caveat 2.** Since 2026-12-12, gains read the snapshot scale and up to 8 later scales, the same range in which a deposit can still hold shares, so a deposit that still holds shares earns its part of later sales.
- **Caveat 3.** Products that can exceed 256 bits use a 512-bit `MulDiv`. The vault's offer is also capped at par, so a sale pays at most one unit of collateral per share.

The [Gaze implementation](https://github.com/junhoyeo/gaze/blob/a34e497724b4c4574cad38c4173d93e0fb9cf519/r/gaze/router/vaultside.gno#L181) uses the product twice. A sale increments the sum $S$ by the proceeds per unit of initial stake. Between sales, a separate index accumulates the product times elapsed seconds. A deposit can therefore earn [share-time](/blog/vault-offers-and-share-time/) while the price is constant and no trade takes place. The simulations above concern Liquity. The second index belongs to Gaze.

## Not verified

- The technical root cause of the February 2025 Liquity v2 Stability Pool issue.
- The private proof-of-concept repository for GHSA-m9f3.
- Equivalence of our Python ports with the deployed bytecode.
- A formal proof that v2 never over-claims.
- Which 256-bit integer type the Gno implementation will use for $P$, $S$ and their products.

**Update (2026-12-14).** The last item is settled: the vault uses `gno.land/p/onbloc/uint256/v0` and the 512-bit `MulDiv` described in [Porting FullMath mulDiv to Gno](/blog/porting-fullmath-muldiv/).
