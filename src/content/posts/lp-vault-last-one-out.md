---
title: "Why our LP vault paid the last one out"
description: "Dust refills inflated our pro-rata vault units until a whole sale rounded to zero and the last LP to exit took it. Our first fix failed on ordinary turnover."
pubDate: 2026-12-11
order: 1
---

> **Update (2026-12-16).** The failure below occurred in the pro rata vault on December 11. The [Onyx router](https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/v2/router) uses separate product and sum records for YES and NO. [The redesign](/blog/vault-redesign-decisions/) explains the change. [Vault offers and share-time incentives](/blog/vault-offers-and-share-time/) describes how the vault now prices a sale and divides an incentive budget.

Gaze lets liquidity providers (LPs) deposit outcome tokens into a vault. A buyer can fill an order from the vault: the buyer takes YES or NO tokens and pays collateral, and that collateral belongs to the LPs of that side. Our vault started as a Gno port of the vault in the upstream z-fi/pm `PMHookRouter`.

A review of the vault found that two identical LPs could get completely different payouts. The only difference was the order in which they withdrew. This post explains how that happened, why our first fix did not hold, and why we stopped patching the old design.

## How the vault counted shares

The vault used pro-rata units. Each side kept a basket of tokens and a count of units.

- A deposit of `amount` tokens minted `amount * units / tokens` new units.
- A sale took tokens out of the basket. Its proceeds went into a per-unit index with 1e18 precision.
- An LP's collateral was its units times the growth of the index since it joined.
- When the last holder left, it took whatever collateral nobody had claimed.

In this design, sale proceeds leave the unit accounting. Every sale lowers the value of one unit, because the basket shrinks and the unit count stays the same.

## Dust refills multiplied the units

A fill could leave 1 to 3 tokens of dust in a basket. The dust kept the basket open. The next refill then minted units against the dust:

$$
\text{new units} = \frac{\text{amount} \cdot \text{units}}{\text{dust}}
$$

That multiplied the unit count by about 5e5 per round. After 5 rounds the basket had 9.26e27 units.

## A whole sale rounded to zero

The index grew by the sale proceeds times 1e18, divided by the unit count and rounded down. The increment is zero whenever the numerator is smaller than the unit count:

$$
\left\lfloor \frac{\text{proceeds} \cdot 10^{18}}{\text{units}} \right\rfloor = 0
\quad \text{when} \quad
\text{proceeds} \cdot 10^{18} < \text{units}
$$

With 9.26e27 units, a whole sale added 0 to the index. No LP could claim it through the index, so the collateral stayed unclaimed.

## The last holder took the sale

The remainder rule then decided who got the sale. Whoever exited last took the unclaimed collateral. Two identical LPs got 0 and 1,009,997, or the reverse. The payout depended only on who withdrew first.

An external reviewer reproduced the same order dependence independently, with larger numbers:

| Exit order | Payouts | Total |
| --- | --- | --- |
| Bob first | 50.5M / 151.5M | 202M |
| Carol first | 101.5M / 100.5M | 202M |

The total was 202M in both orders. Only the split between the two LPs changed.

## The unit counter overflowed at round 12

The same inflation overflowed the unit counter at round 12. After that, every later deposit into that side aborted, including the buy mint fallback.

## The first fix: close the basket at 1e6 units per token

Our first fix closed a basket once it held more than 1e6 units per token. A review of the fix confirmed that it held in two ways:

- Exit order. In a random fuzz of 6 seeds and 40 steps, with 9 sales, per-user collateral differed between exit orders by at most 6.
- The unit bound. The unit count stayed below $2^{98}$.

The same review found two new problems.

### Ordinary turnover closed healthy baskets

Units per token is the running product of $1/(1-f)$ over all sales, where $f$ is the fraction of the basket that a sale takes:

$$
\frac{\text{units}}{\text{token}} = \prod_{j} \frac{1}{1 - f_j}
$$

Dust is one way to grow this product. Normal trading is another. Buying half and refilling half doubles units per token each round. After 20 rounds:

$$
2^{20} = 1{,}048{,}576 > 10^{6}
$$

In the reviewer's test, a 1,000 deposit then took all 5,000,000 NO off the market. The basket was healthy. It had only seen turnover.

### Anyone could push a holder out

Anyone could deposit 1 token for the holder of a closed basket. That forced the holder's closed tokens out and restarted their withdrawal cooldown.

## The upstream vault has the same inflation

Before we redesigned anything, we modeled the upstream vault in Python: z-fi/pm `PMHookRouter` at commit `ef1bbd9`. Upstream caps units at uint112 and reverts with `VaultSharesOverflow` when a deposit would exceed the cap.

| Scenario | Upstream behavior |
| --- | --- |
| Healthy turnover: buy half of 10M, refill half, repeat | Units per token double each round. After 40 rounds: 1.1e12 units per token. After 60 rounds a 1,000,000 sale adds 0 to the 1e18 accumulator, so the whole sale goes to the rebalance budget and LPs get nothing. Deposits revert with `VaultSharesOverflow` at round 89. |
| Dust refill (leave 2, refill 1M) | Deposits revert with `VaultSharesOverflow` at round 4. |
| Exit order (our dust scenario) | LPs get identical amounts in both orders, because the remainder goes to the budget, not to the last holder. With 3 dust rounds, though, LP fees round to 0 and the whole 1,010,000 sale goes to the budget. |

Upstream has no exit-order bug. It has the same unit inflation. The precision loss sends LP proceeds to the rebalance budget, and the overflow blocks deposits. Ordinary turnover triggers both. Copying upstream would not have fixed our vault.

## What we learned

A threshold on units per token cannot tell turnover from depletion. Any fixed ratio will eventually fire on a healthy basket that has simply traded a lot.

That result sent us in two directions. First, we read how [production prediction markets account for LP inventory](/blog/production-lp-accounting/). Second, we checked [Liquity's Stability Pool](/blog/liquity-stability-pool-check/), which tracks a pool that liquidations drain, without minting new units against it. The [redesign decisions](/blog/vault-redesign-decisions/) follow from both.

## Records

The two original review comments belong to the private development repository. The [public source](https://github.com/junhoyeo/gaze) includes the replacement ledger. Its [sale calculation](https://github.com/junhoyeo/gaze/blob/a34e497724b4c4574cad38c4173d93e0fb9cf519/r/gaze/router/vaultside.gno#L152) updates the outstanding product and the sum of gains without issuing a new class of units on a refill.
