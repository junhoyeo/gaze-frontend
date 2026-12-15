---
title: "The cost of publishing on Onyx"
description: "Of the 94.9146 GNOT required to publish nine realms on Onyx, 0.918 paid fees. Storage accounted for the rest."
pubDate: 2026-12-16
order: 1
---

Suppose we could cut the gas limit on every transaction in half and still publish exactly the same code. How much less would we need in the account?

For the nine realms we published on the Onyx testnet on December 15, the answer is 0.459 GNOT. The account balance fell by 94.9146 GNOT. Even eliminating the entire gas fee would have saved less than one percent of that amount.

## What the balance measures

A realm is a Gno package that can hold state. A transaction that publishes one specifies a gas limit and a cap on the amount the sender will deposit for storage. These two limits enter the bill differently.

We priced each transaction at one ugnot per 1,000 units of gas requested. One GNOT is a million ugnot. If $g$ is the gas limit, we attached a fee of $\lceil g/1000\rceil$ ugnot. The fee depends on the requested limit even if execution stops well short of it. For example, the [router](https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/v2/router) used 202,568,030 of its 269,000,000 gas units. The fee was 269,000 ugnot.

Onyx required a deposit of 100 ugnot per net additional byte. Setting a higher cap did not increase the number of bytes. For a publication with no other transfers, let $C$ be the decrease in the sender's balance, in ugnot. We can infer the net storage increase from

$$
 b = \frac{C-\lceil g/1000\rceil}{100}.
$$

This is a measure of charged storage. A count of source file bytes answers a different question. The deposit also differs economically from a fee: it ties up funds while the state occupies storage. We assume no future refund in the calculation of the balance needed to publish.

## Nine balance differences

The first Gaze deployment supplied seven libraries and ten realms. We reused the libraries and the [state oracle](https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/stateoracle). We published the other nine realms under new paths ending in `gaze/v2/` followed by the realm name. The old paths retained their original state.

We recorded the balance of `g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl` before each transaction and again after the last one. Each row uses the next reading as its closing balance. This method would misattribute any unrelated transfer between readings. We used one account and separated publication from market creation.

| Realm | Onyx block | Fee, ugnot | Implied net bytes | Balance decrease, ugnot |
| --- | ---: | ---: | ---: | ---: |
| `shares` | 1,885,585 | 50,000 | 27,851 | 2,835,100 |
| `amm` | 1,885,605 | 50,000 | 52,101 | 5,260,100 |
| `pm` | 1,885,617 | 50,000 | 43,636 | 4,413,600 |
| `pamm` | 1,885,642 | 99,000 | 128,244 | 12,923,400 |
| `gaspm` | 1,885,655 | 68,000 | 112,347 | 11,302,700 |
| `orderbook` | 1,885,667 | 156,000 | 140,877 | 14,243,700 |
| `pmrouter` | 1,885,688 | 85,000 | 94,435 | 9,528,500 |
| `resolver` | 1,885,707 | 91,000 | 110,951 | 11,186,100 |
| `router` | 1,885,722 | 269,000 | 229,524 | 23,221,400 |
| **Total** | | **918,000** | **939,966** | **94,914,600** |

The opening balance was 160,755,556 ugnot. The account held 65,840,956 ugnot before we opened the market. The difference agrees with the total above. The nine fees sum to 918,000 ugnot, so the remaining 93,996,600 ugnot went into storage deposits.

At these prices, one additional byte requires the same initial balance as 100,000 additional units of gas limit. A change that reduces the limit by ten million units and adds 100 bytes leaves the immediate funding requirement unchanged. It still changes how much the sender pays in fees.

## A market is a separate transaction

At block 1,886,101 we opened a [market](https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/v2/pamm) with 20 GNOT of seed collateral. The sender's balance fell by 29,480,100 ugnot. Substituting that entire amount for $C$ in the publication formula would overstate storage by 200,000 bytes.

| Destination | ugnot |
| --- | ---: |
| Seed collateral | 20,000,000 |
| Storage deposit for 92,801 bytes | 9,280,100 |
| Fee for 200,000,000 gas requested | 200,000 |
| **Total** | **29,480,100** |

The market transaction reported its storage increase directly. The seed backed the initial YES and NO supply. Treating the seed as an expense would ignore the assets created by the deposit.

The [market directory](https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/v2/home) was a final, separate publication at block 1,886,260. It reduced the balance by another 650,200 ugnot. Across all eleven transactions the account fell from 160,755,556 to 35,710,656 ugnot. Of the 125,044,900 ugnot difference, 20,000,000 backed the market and 105,044,900 covered fees and storage deposits.

## Checking the boundary of the measurement

The [public source](https://github.com/junhoyeo/gaze) uses the original package paths. The deployed versions changed the references to the nine new realms. The package path also enters the [market identifier](https://github.com/junhoyeo/gaze/blob/a34e497724b4c4574cad38c4173d93e0fb9cf519/r/gaze/pamm/pamm.gno#L104). The same creator, question, resolver and collateral therefore produced two market IDs, starting with `1a0eb0a1` and `a2caa578`. The second publication left the first market's collateral in place.

The table excludes the cost of building the original deployment. It measures the incremental balance needed for this release under the Onyx schedule. A fresh deployment that also publishes the libraries, or a network that charges a different storage rate, needs a separate calculation.
