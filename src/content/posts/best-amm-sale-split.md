---
title: "The best AMM sale split is not where the quadratic says"
description: "Selling shares into the AMM means swapping some and merging the rest into collateral. A floored quadratic root missed the best integer swap size, and a binary search over the exact quote finds it."
pubDate: 2026-12-12
order: 3
---

Gaze can sell outcome shares into its AMM. In the order router, `r/gauge/pmrouter`, `FillOrdersThenSwap` first fills open orders and then sells the rest into the pool. The minimum output applies to the book and AMM proceeds together.

The AMM step has to decide how many shares to swap. We found that the router did not always pick the best size. A seller could get less collateral than the pool would pay, and an order with a reachable minimum reverted. This post explains why, and how a binary search fixes it. The fix is commit `a2eb3b1`, and its tests are commit `9c75b21`.

## How a sale into the AMM works

A pool holds the YES and NO shares of one market. One YES and one NO merge back into one unit of collateral. To sell $N$ YES shares, the router:

1. swaps $s$ YES for NO in the pool, and
2. merges the NO it got with the $N - s$ YES it kept.

Let $q(s)$ be the NO that the pool pays for $s$ YES, from the exact AMM quote. Each pair needs one share of each side, so the seller receives

$$
f(s) = \min\bigl(q(s),\ N - s\bigr)
$$

units of collateral. The router should pick the $s$ in $[0, N]$ with the largest $f(s)$.

## What the old code did

The old code took the swap size from a quadratic. `CalcSwapAmountForMerge` in `p/gauge/router` solves for the continuous root and floors it. The router quoted that size with the real AMM quote and then tried one share more:

```go
// The solver floors its continuous root. Rounding the fee and the swap
// output can make the next integer yield more complete pairs.
swapIn := rmath.CalcSwapAmountForMerge(amount, rIn, rOut, fee)
quoted := amm.QuoteExactIn(poolId, swapIn, zeroForOne, now)
pairs := rmath.CollateralFromMerge(amount, swapIn, quoted)
if swapIn.Lt(amount) {
    next := math.Add(swapIn, uint256.One())
    if next.Lt(amount) && math.Sub(amount, next).Gt(pairs) {
        out := amm.QuoteExactIn(poolId, next, zeroForOne, now)
        if out.Gt(pairs) {
            swapIn = next
            pairs = rmath.CollateralFromMerge(amount, next, out)
        }
    }
}
```

The quadratic ignores rounding. The real quote applies two floors, one to the fee and one to the output. Together they can put the best integer split further away than one share past the floored root. Then neither candidate is the best one.

## A sale of 19 YES

The new test builds a skewed pool. It seeds 10,000 shares per side and swaps 600 NO into the pool, which leaves 9,439 YES and 10,600 NO. The pool's fee at that moment is 76 bps. Then Bob sells 19 YES.

| Swap size $s$ | NO out $q(s)$ | YES kept $19 - s$ | Pairs merged |
| ---: | ---: | ---: | ---: |
| 9 | 8 | 10 | 8 |
| 10 | 10 | 9 | 9 |

A swap of 9 returns 8 NO. That is fewer than the 10 YES kept, so 8 pairs merge. A swap of 10 returns 10 NO. That covers the 9 YES kept, so 9 pairs merge. No swap size merges more than 9.

The old code returned 8 pairs. An order for these 19 YES with a minimum output of 9 reverted with `SLIPPAGE`, although the pool could pay 9.

## Why a binary search finds the best split

Two facts hold for every sale:

- $q(s)$ never decreases as $s$ grows. A larger swap never returns less NO.
- $N - s$ falls by exactly 1 for each extra share swapped.

Let $s^*$ be the first swap size whose output covers the YES kept:

$$
s^* = \min \{\, s \in [0, N] : q(s) \ge N - s \,\}
$$

It always exists, because $q(N) \ge 0 = N - N$.

Below $s^*$, the output is the smaller term. So $f(s) = q(s)$, and $f$ never falls as $s$ grows. From $s^*$ on, the condition stays true:

$$
q(s+1) \ge q(s) \ge N - s > N - (s+1)
$$

So the YES kept are the smaller term, $f(s) = N - s$, and $f$ falls by 1 per share. The best split is $s^*$ or the size just below it:

$$
\max_{0 \le s \le N} f(s) = \max\bigl(q(s^* - 1),\ N - s^*\bigr)
$$

When $s^* = 0$, only the second term exists.

The condition $q(s) \ge N - s$ is false below $s^*$ and true from $s^*$ on. A binary search over $[0, N]$ finds that boundary with $O(\log N)$ quotes. Each step calls the exact AMM quote, so the search sees both floors.

## The new code

```go
// The swap output never falls as the swap grows, and the unswapped rest
// falls by one per share. So the merged pairs, min(output, rest), never
// fall before the output covers the rest and always fall after it. The
// best swap is the first one whose output covers the rest, or the one
// just below it.
lo, hi := zero(), amount.Clone()
for math.Sub(hi, lo).Gt(uint256.One()) {
    mid := math.Add(lo, new(uint256.Uint).Rsh(math.Sub(hi, lo), 1))
    if amm.QuoteExactIn(poolId, mid, zeroForOne, now).Lt(math.Sub(amount, mid)) {
        lo = mid
    } else {
        hi = mid
    }
}
swapIn, pairs := hi, math.Sub(amount, hi)
if below := amm.QuoteExactIn(poolId, lo, zeroForOne, now); below.Gte(pairs) {
    swapIn, pairs = lo, below
}
```

The loop narrows `lo` and `hi` until they are one share apart. Then `hi` is $s^*$, the first size whose output covers the rest, and `lo` is the size just below it. The code quotes `lo` once more and keeps the better of the two. On a tie it keeps the smaller swap.

On the 19-YES sale the search takes four steps:

```text
lo  hi  mid  q(mid)        19 - mid  q(mid) < 19 - mid?
 0  19    9  8                   10  yes, lo = 9
 9  19   14  at least 10          5  no, hi = 14
 9  14   11  at least 10          8  no, hi = 11
 9  11   10  10                   9  no, hi = 10
 9  10   stop
```

The test does not give $q(14)$ or $q(11)$. Both are at least $q(10) = 10$, which is enough to decide those steps. At the end, a swap of 10 merges 9 pairs and a swap of 9 merges $q(9) = 8$, so the router swaps 10.

## Checks

Two Gno tests in `r/gauge/pmrouter` cover the example:

- `TestAmmSaleTakesTheBestSplit` tries every swap size from 0 to 19 and asserts that the best sale merges 9 pairs. Bob then sells 19 YES through `FillOrdersThenSwap` with no minimum. He receives 9 in collateral, the book fills 0 shares, and his YES balance ends at 0.
- `TestAmmSaleMeetsAMinimumReachableAtTheOptimum` sends the same sale with a minimum output of 9. It now fills and pays 9.

A Python check compared the binary search with an exhaustive search over every swap size:

| Run | Result |
| --- | --- |
| 133,599 random cases: $N$ up to 5,000, reserves up to 1e12, fee 0 to 9,999 bps | The binary search matched the exhaustive optimum in every case |
| 10,000 small cases, old algorithm | Missed the optimum in about 700 cases |

## Still open

A separate realm, the market making router `r/gauge/router`, still uses `CalcSwapAmountForMerge` in its sell path and in `QuoteSell`. It may have the same gap. That question is open.

## Not verified

- The root that `CalcSwapAmountForMerge` returned for the 19-YES sale. We know only that the old code returned 8 pairs.
- That the Python model of the quote matches `amm.QuoteExactIn` on every input. The Gno tests check only the 19-YES example.
- The size limits of the 10,000 small cases.
- The gas cost of the extra quotes. The old code made at most two quotes, and the new code makes $O(\log N)$.

## Records

- `a2eb3b1`: Find the best AMM sale split by binary search over the swap size
- `9c75b21`: Test that AMM sales take the best integer swap split
