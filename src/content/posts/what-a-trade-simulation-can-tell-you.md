---
title: "What a trade simulation can tell you"
description: "One GNOT bought 1.945575 YES in an Onyx simulation. How much of the shortfall came from the fee?"
pubDate: 2026-12-16
order: 5
---

A buyer looking at an even market might expect one GNOT to buy two YES. On the [Onyx market](https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/v2/pamm) we opened with 20 GNOT, the node simulated the trade and returned 1.945575 YES. The missing 0.054425 YES has two causes. We can separate them without sending an order.

## Rebuilding the quote

At the time of the read, the pool held 20,000,000 raw units of each outcome. The trade fee was 75 basis points. We simulated a `BuyWithPolicy` call for 1,000,000 ugnot with mint fallback disabled. The book and vault supplied no shares.

The pool route first splits the collateral into one million YES and one million NO. It keeps the YES for the buyer and exchanges the NO against the pool. After the fee, the input that enters the pricing formula is

$$
 a=\left\lfloor\frac{1{,}000{,}000(10{,}000-75)}{10{,}000}\right\rfloor=992{,}500.
$$

With $Y$ and $N$ denoting the initial YES and NO reserves, the swap adds

$$
 \left\lfloor\frac{Ya}{N+a}\right\rfloor=945{,}575
$$

to the million YES the buyer already has. The [router](https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/v2/router) returned 1,945,575 raw units in the unsigned simulation.

To separate the fee from the effect of trading against finite reserves, hold the reserves fixed and set the fee to zero. The swap would then return 952,380 YES. Relative to exchanging the entire NO leg at the initial one-for-one marginal rate, the size of the order and integer rounding cost 47,620 YES units. Introducing the fee reduces the output by a further 6,805. Adding the fee to the initial shortfall as 7,500 YES would give the wrong answer: the fee reduces the **input** to a nonlinear swap.

## What the node measured

The public Onyx query used `.app/simulate` at height 1,886,129. The simulated execution consumed 97,186,919 gas and required a storage deposit of 525,900 ugnot. These quantities describe that account and state. A different account might already have the storage entries the trade needs.

A quote gives the client a candidate output. A simulation also runs the proposed messages under the transaction limits. Neither reserves inventory. To compare the requested limits with an actual debit, we used a separate local chain and a funded test account.

## A transaction with a measured budget

The local client ran two simulations at height 87. It first tried the call under the configured limits. It used that probe to choose a gas limit, fee and storage cap, then tested the revised transaction. The record retains the proposed limit and the second simulation's gas use. It does not retain the first gas reading.

We can recover the input implied by the budget rule. If the probe consumes $u$ gas units, the client requests

$$
 g=\lceil1.25u\rceil+10{,}000.
$$

The recorded limit was 130,790,723. The only integer $u$ that gives this limit is 104,624,578. The revised transaction consumed 104,624,588 units in simulation, ten more than the inferred probe. Substituting the second reading into the rule would give 130,790,735, a limit the client never requested.

At one ugnot per 1,000 gas requested, both limits round up to the same fee:

$$
 f=\lceil130{,}790{,}723/1000\rceil=130{,}791\text{ ugnot}.
$$

For a single message the client caps storage at the lesser of the original cap and twice the probe estimate plus 10,000 ugnot. The revised transaction had a cap of 27,800 ugnot. The second simulation required a deposit of 8,900 ugnot.

We sent the reviewed transaction with the native command line client on the local chain. At height 89 it consumed 104,624,588 gas and deposited 8,900 ugnot. The wallet debit reconciled as follows:

| Component | ugnot |
| --- | ---: |
| Collateral | 1,000,000 |
| Fee | 130,791 |
| Actual storage deposit | 8,900 |
| **Wallet decrease** | **1,139,691** |

The transaction added 1,981,740 raw YES units to the [local position](/blog/reconstructing-a-position-from-events/). The local pool had different reserves from the Onyx pool. Only the local test involved a signed purchase. The 27,800 ugnot cap did not become a 27,800 ugnot charge.

## When a successful simulation expires

Suppose the Onyx buyer requires 1,940,000 raw YES. The simulated fill leaves 5,575 units of room. If another transaction reduces the available output by 5,576 units and no other venue makes up the difference, the same message will fail its minimum.

The client binds a review to the account, deployment, messages and budget. It expires the simulation after 90 seconds and repeats the check before dispatch. We exercised failures for an expired deadline, an unmet minimum, a storage cap that was too low and gas exhaustion. Those checks can catch changes before signing. The [on-chain minimum and deadline](https://github.com/junhoyeo/gaze/blob/a34e497724b4c4574cad38c4173d93e0fb9cf519/r/gaze/router/live_policy.gno#L80) still govern execution if the state changes afterward.
