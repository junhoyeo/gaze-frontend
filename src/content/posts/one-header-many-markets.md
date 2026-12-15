---
title: "One header, many markets"
description: "Three markets shared one Ethereum price average. We measure what the second and third saved by using the record."
pubDate: 2026-12-16
order: 6
---

Two markets ask whether an exchange rate averaged at least 1,400 USDC per WETH. A third asks whether it averaged less than 1,400. All three name the same Ethereum pair and the same two block numbers.

How much of the first settlement can the next two use?

In a local run we settled all three markets with one set of six proofs. The first transaction used 476,845,952 gas. The other two together used 64,044,730. A separate transaction that submitted the proofs again still used 451,834,859 gas. The choice of entry point accounted for most of the difference.

## What belongs to a header

A storage proof starts with a root. For each source chain and block number the [registry](https://github.com/junhoyeo/gaze/blob/a34e497724b4c4574cad38c4173d93e0fb9cf519/r/gaze/stateoracle/stateoracle.gno#L317) stores a state root. It refuses a different root at an occupied key. When signatures are required, registered relayers attest the chain ID, block number, timestamp and root. A bundle must meet the configured threshold with distinct signing keys.

Those signatures specify which root the registry accepts. A proof then establishes a value relative to that root. The Gno verifier does not independently decide which Ethereum block became final. A market relying on this mechanism also relies on the registry's choice of relayers and their handling of finality.

One account proof can establish the contract's storage root at that block. Many storage slots can then be checked against it. For example, a [Conditional Tokens payout](/blog/polymarket-payouts-conditional-tokens/) needs the YES numerator and the denominator. One account proof and two storage proofs suffice. A zero denominator means the condition is still unreported.

## What belongs to the interval

An average needs two headers. At each endpoint the verifier checks the pair account, a cumulative price word and a word containing the pair's timestamp. That gives three proofs per endpoint. For the [USDC/WETH pair](https://etherscan.io/address/0xB4e16d0168e52d35CaCD2c6185b44281Ec28C9Dc), our run used blocks 26,603,408 and 26,603,418.

Write $C_A,C_B$ for the cumulative readings and $t_A,t_B$ for the corresponding pair timestamps. With no counter wrap in this sample, the raw average is

$$
 \left\lfloor\frac{C_B-C_A}{t_B-t_A}\right\rfloor.
$$

The block headers were 120 seconds apart. The pair timestamps were 180 seconds apart. Using the header interval would have increased the unrounded result by a factor of $180/120=1.5$. A valid proof of each word would still have given us the wrong price.

The [average calculation](https://github.com/junhoyeo/gaze/blob/a34e497724b4c4574cad38c4173d93e0fb9cf519/r/gaze/stateoracle/twap.gno) uses the pair timestamps. After conversion to the market's units the result was 1,449.200760480787426257 USDC per WETH.

## Measuring reuse

We read the following signed transaction sizes and gas figures from the [local wallet experiment](/blog/what-a-wallet-sends/#direct-settlement-from-a-wallet). Header registration and market creation preceded these calls. We omit them from the comparison.

| Local block | Operation | Bytes | Gas used |
| ---: | --- | ---: | ---: |
| 19 | Verify proofs and settle the first market | 30,772 | 476,845,952 |
| 21 | Verify the same proofs again | 30,906 | 451,834,859 |
| 25 | Settle the second market from the record | 335 | 31,727,141 |
| 29 | Settle the opposite comparison from the record | 335 | 32,317,589 |

The call at block 21 was a control. It verified the average without settling another market. A repeat proof submission still sends the proof nodes and asks the verifier to walk them. Merely having a record does not turn that call into a lookup.

Excluding the control, the three settlements used 540,890,682 gas and 31,442 bytes in total. The second settlement used 6.65 percent of the gas of the first. The third used 6.78 percent, even though its comparison went the other way. These measurements cover three unfunded markets, so they say nothing about the cost of paying holders.

## Which markets can use the record?

The [lookup](https://github.com/junhoyeo/gaze/blob/a34e497724b4c4574cad38c4173d93e0fb9cf519/r/gaze/resolver/storage.gno#L332) takes the chain, both block numbers, contract address, cumulative slot and timestamp slot from the market terms. The threshold and comparison operator are absent from that key. Each market converts the stored average to its own units and evaluates its own predicate. The first two settled YES. The third settled NO.

Changing only the threshold would still permit a lookup. Moving the end of the interval forward by one block would require a different record, even if nobody traded on the pair in the additional block. A reader cannot substitute an apparently equivalent interval for the one the market promised.

The [Onyx registry](https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/stateoracle) and [resolver](https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/v2/resolver) expose these mechanisms on the testnet. The [example market](https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/v2/home) names a designated resolver. The gas comparison above comes from recorded Ethereum proofs on a local node, independently of that market.
