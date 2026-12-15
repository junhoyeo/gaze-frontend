---
title: "What a vault claim pays"
description: "Two equal sales produced unequal rewards. A single second explains the difference of 221 ugnot."
pubDate: 2026-12-16
order: 3
---

A provider deposited the same quantity of YES and NO. Buyers spent the same amount on each side. The pool price stayed at one half. When the market closed, the provider had earned 500,112 ugnot in rewards on YES and 499,891 on NO.

The difference was 221 ugnot. The input that broke the symmetry was one second.

## The two invoices

We ran the [timed vault experiment](https://github.com/junhoyeo/gaze/blob/a34e497724b4c4574cad38c4173d93e0fb9cf519/tools/live-devnet/mature_vault.py) on a local Gno chain. One provider deposited 10,000,000 raw share units of each outcome. A separate account funded the reward budget with 1,000,003 ugnot. After the price window filled, one buyer spent 1,000,000 ugnot on YES and the same amount on NO.

With a balanced pool and a half spread of 50 basis points, both offers were 5,050 basis points. Each order acquired

$$
 \left\lfloor\frac{1{,}000{,}000\times 10{,}000}{5{,}050}\right\rfloor
 = 1{,}980{,}198
$$

raw units. Rounding each invoice up to the next whole ugnot used all 1,000,000 ugnot. The vault retained 8,019,802 units of each outcome. Neither trade reached the pool.

At local height 1,770 the provider had a claim for 2,000,000 ugnot. All of it came from selling shares. The full budget was already in the router, but a provider who left the market open longer could change the allocation. The reward field was zero.

## The second that mattered

The [vault clock](https://github.com/junhoyeo/gaze/blob/a34e497724b4c4574cad38c4173d93e0fb9cf519/r/gaze/router/vaultside.gno#L181) uses whole block seconds. We subtracted the bootstrap timestamp after truncating each timestamp to whole seconds. Several transactions can occupy different blocks and still have the same time in this calculation.

| Local block | Seconds since bootstrap | Change |
| ---: | ---: | --- |
| 101 | 0 | Market opened |
| 105 | 0 | Provider deposited YES |
| 107 | 1 | Provider deposited NO |
| 1,767 | 1,808 | Buyer took YES |
| 1,769 | 1,809 | Buyer took NO |
| 1,771 | 1,810 | Market closed |

Both sides spent 1,808 seconds at 10,000,000 units. YES spent its final two seconds at 8,019,802 units. NO spent only one second at that quantity. The difference in exposure is therefore one second of the **remaining** inventory. Counting one second of the original deposit would overstate it by 1,980,198 share-seconds.

| Side | Exposure, raw share-seconds |
| --- | ---: |
| YES | $10{,}000{,}000\times1{,}808+8{,}019{,}802\times2=18{,}096{,}039{,}604$ |
| NO | $10{,}000{,}000\times1{,}808+8{,}019{,}802=18{,}088{,}019{,}802$ |

To reproduce the [integer split](https://github.com/junhoyeo/gaze/blob/a34e497724b4c4574cad38c4173d93e0fb9cf519/r/gaze/router/budget.gno#L155), call these exposures $L_Y$ and $L_N$. Convert them to the vault's fine units before dividing by the 1,810 seconds. Both sides qualify for rewards. The lifetime price weights are equal, so they cancel:

$$
 A_i=\left\lfloor\frac{10^{36} L_i}{1{,}810}\right\rfloor,
 \qquad B_Y=\left\lfloor\frac{1{,}000{,}003 A_Y}{A_Y+A_N}\right\rfloor.
$$

YES receives 500,112 ugnot. NO receives the remainder. With only one provider on each side, that provider earned both pots in full. With several providers, a second [share-time calculation](/blog/vault-offers-and-share-time/) divides each pot among its contributors.

## The payment date

At height 1,773 the router had frozen the budget. Its [accounting view](https://github.com/junhoyeo/gaze/blob/a34e497724b4c4574cad38c4173d93e0fb9cf519/r/gaze/router/vault_accounting.gno#L149) returned the following amounts in ugnot.

| Side | Sale proceeds | Funded rewards | Claimable |
| --- | ---: | ---: | ---: |
| YES | 1,000,000 | 500,112 | 1,500,112 |
| NO | 1,000,000 | 499,891 | 1,499,891 |
| **Total** | **2,000,000** | **1,000,003** | **3,000,003** |

The same response reported 19,791 seconds left on the cooldown. The provider had a receivable, not an immediately spendable balance. Closing the market early had fixed the incentive split without moving the unlock time. This observation ends at the accounting read. The [earlier six-hour experiment](/blog/vault-offers-and-share-time/) followed a different deposit through payment.

The router pays both categories in one call. A reader who counted the 3,000,003 ugnot as reward income would count the two invoices a second time. A reader who treated it all as sales would attribute revenue to shares that the budget never bought.

Some older records retain the total without its components. The [accounting view](https://github.com/junhoyeo/gaze/blob/a34e497724b4c4574cad38c4173d93e0fb9cf519/r/gaze/router/vault_accounting.gno#L65) returns an exact total, `accountingComplete=false` and two null amounts in that case. A zero reward would assert something the record cannot establish.
