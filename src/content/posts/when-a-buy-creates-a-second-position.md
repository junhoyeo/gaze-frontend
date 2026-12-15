---
title: "When a buy creates a second position"
description: "The same order can return 600 ugnot or put 600 NO in a vault. One argument determines which trades the buyer permits."
pubDate: 2026-12-16
order: 2
---

A buyer asks for at least 1,000 YES and sends 1,000 ugnot. The book offers exactly 1,000 YES for 400 ugnot. The buyer takes the offer. What should happen to the remaining 600 ugnot?

One answer is to return it. Another is to split it into 600 YES and 600 NO, give the buyer the YES and deposit the NO in a vault. Both executions meet the buyer's minimum. They leave different portfolios.

## An experiment with one ask

We opened two local Gno markets with the same terms apart from their names. Each closed a day later. We seeded neither pool. In each market a seller posted 1,000 raw YES units at 4,000 basis points. The vault started empty. The same account paid for the purchase and received the shares.

We started with the [partial fill test](https://github.com/junhoyeo/gaze/blob/a34e497724b4c4574cad38c4173d93e0fb9cf519/r/gaze/router/live_policy_test.gno#L49) and added a run with minting enabled. We called [`BuyWithPolicy`](https://github.com/junhoyeo/gaze/blob/a34e497724b4c4574cad38c4173d93e0fb9cf519/r/gaze/router/live_policy.gno#L80) with a book ceiling of 5,000 basis points, a minimum of 1,000 YES and a deadline 60 seconds ahead. We changed only the permission to mint on the remainder. We measured the buyer's wallet shares, the vault position and the change in the buyer's coin balance after funding the router. All quantities below are in base units. This realm test excludes chain fees and storage.

| `allowVaultMint` | YES from book | Total wallet YES | NO in vault | Refund, ugnot |
| --- | ---: | ---: | ---: | ---: |
| `false` | 1,000 | 1,000 | 0 | 600 |
| `true` | 1,000 | 1,600 | 600 | 0 |

Both executions credit the same amount to the ask. Dividing net spending by wallet YES gives 0.40 in the first run and 0.625 in the second. The second ratio charges the entire cost of 600 pairs to their YES halves. It assigns no value to the NO position.

Consider the difference in payoffs before fees. If the vault never sells those 600 NO and the buyer holds both sides through binary settlement, the extra pair inventory pays 600 in either outcome. A refund gives the buyer 600 immediately. The pair position ties up collateral. A sale of the NO inventory before settlement changes the payoff again: the buyer keeps the extra YES and has a claim on [sale proceeds](/blog/what-a-vault-claim-pays/).

## Two conservation checks

Let $C$ be the collateral sent. Write $c_b,c_v,c_a,c_m$ for collateral used by the pooled book, vault, pool and mint fallback. Let $R$ be the refund. An execution receipt should satisfy

$$
 C=c_b+c_v+c_a+c_m+R.
$$

Let $q_b,q_v,q_a$ be the selected shares delivered by the first three venues. Splitting one unit of collateral produces one unit of each outcome. For a YES buy, the new inventory attributable to the fallback is therefore

$$
 Q_{\mathrm{YES}}=q_b+q_v+q_a+c_m,\qquad
 \Delta V_{\mathrm{NO}}^{\mathrm{mint}}=c_m.
$$

The minimum output applies to $Q_{\mathrm{YES}}$. The ceiling applies to asks on the book. The refund goes to the payer. Both the selected shares and the new vault deposit belong to the named recipient, who can differ from the payer.

## When permission has no effect

The [execution order](https://github.com/junhoyeo/gaze/blob/a34e497724b4c4574cad38c4173d93e0fb9cf519/r/gaze/router/live_policy.gno#L137) matters. After the book, the router tries eligible vault inventory. If the pool can quote a usable swap for the remaining collateral, the pool consumes the entire remainder. The pool and the fallback cannot both spend part of the same remainder. In a [three-venue test](https://github.com/junhoyeo/gaze/blob/a34e497724b4c4574cad38c4173d93e0fb9cf519/r/gaze/router/live_policy_test.gno), the buyer received 100 shares from the book, 999 from the vault and a further amount from the pool. The buyer had permitted a mint. No new deposit appeared.

Even without a usable swap, the [inventory test](https://github.com/junhoyeo/gaze/blob/a34e497724b4c4574cad38c4173d93e0fb9cf519/r/gaze/router/router.gno#L894) can refuse a mint. It checks the quantities left after the vault fill. With less than four hours until the scheduled close, the fallback is unavailable. In our experiment both sides were empty and a full day remained, so the mint qualified.

A new deposit starts a withdrawal and claim cooldown. For the example above the interval was six hours. A deposit with less than twelve hours left starts a 24-hour interval. The quote reports the previous and proposed unlock times. Someone paying on behalf of a recipient cannot use this path to extend an existing protected position without the recipient's consent.

## What the buyer can specify

A buyer who wants the unused collateral returned can set `allowVaultMint=false`. A buyer who requires at least 1,001 YES in our first run can also set that minimum. The transaction will fail, even though the router could have returned 600 ugnot. A buyer who wants to split the entire input can call `MintAndVaultWithDeadline` directly.

The distinction survives a change in liquidity between [simulation](/blog/what-a-trade-simulation-can-tell-you/) and execution. The buyer cannot know in advance which asks will remain. The buyer can determine whether an unfilled order may create an opposite position.
