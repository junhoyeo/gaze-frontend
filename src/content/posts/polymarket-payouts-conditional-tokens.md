---
title: "Polymarket payouts live in ConditionalTokens"
description: "Where a resolved Polymarket outcome is stored on Polygon, why the YES numerator alone cannot prove a result, and which markets this does not cover."
pubDate: 2026-12-11
order: 5
---

> **Update (2026-12-16).** The [payout resolver](https://github.com/junhoyeo/gaze/blob/a34e497724b4c4574cad38c4173d93e0fb9cf519/r/gaze/resolver/payout.gno#L172) on the Onyx testnet takes three proofs at one eligible block: the contract account, the YES numerator and the denominator. The [current example market](https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/v2/home) names a designated resolver. Its settlement does not use these Polygon proofs.

A Gaze market can settle from a proof of a result recorded by ConditionalTokens on Polygon. That raises a basic question: which contract and which storage slots hold the result? We checked on 2026-12-11. The result lives in the ConditionalTokens contract, not in the UMA adapter.

## The UMA adapter does not store the result

The [UMA adapter](https://github.com/Polymarket/uma-ctf-adapter/blob/8b76cc9e0d46c6f7450a0adb0ddc0f5b0568c9cc/src/UmaCtfAdapter.sol#L255-L270) tracks the question, including timestamps, bond, reward and flags. To resolve it, the adapter calls `ctf.reportPayouts(questionID, payouts)`. That call writes the result into ConditionalTokens.

## Where ConditionalTokens stores it

ConditionalTokens on Polygon is at `0x4D97DCd97eC945f40cF65F87097ACe5EA0476045`. It is not a proxy, and it was compiled with solc 0.5.10. It stores two values for each condition, keyed by `conditionId`:

- `payoutNumerators` in slot 3, with one numerator per outcome
- `payoutDenominator` in slot 4

For a condition ID `cid`, the storage locations are:

```text
denominator slot = keccak(cid . uint256(4))
numerator i slot = keccak(keccak(cid . uint256(3))) + i
```

We verified these locations by comparing `eth_getStorageAt` with `eth_call` on a resolved condition. Both read 0 one block before resolution.

## The result is write-once

[`reportPayouts`](https://github.com/gnosis/conditional-tokens-contracts/blob/eeefca66eb46c800a9aaab88db2064a99026fde5/contracts/ConditionalTokens.sol#L78-L97) requires the denominator and every numerator to be 0 before it writes. It also requires a positive sum. The denominator therefore changes from zero to a positive value exactly once for a resolved condition. In the binary markets we checked, index 0 is YES:

| Numerators | Result |
| --- | --- |
| [1, 0] | YES |
| [0, 1] | NO |
| [1, 1] | 50-50 (denominator 2) |

## One slot is not enough

An open condition reads [0, 0] with a denominator of 0. A condition that resolved NO also has a YES numerator of 0. A market that read only the YES numerator could not tell "not resolved yet" from "resolved NO", so it would settle NO from a proof taken before resolution.

Our fix proves the numerator and the denominator at the same block and refuses a denominator of 0.

## Update (2026-12-14): a lower bound is enough here

Gaze now requires one exact block for a mutable storage value. A payout market instead names the earliest acceptable block. Before resolution the denominator is zero and neither side can settle. After resolution a proof of the same condition at any later finalized block gives the same fraction. In a Gno test we replayed a Polygon proof from block 98,850,642 and a minimum 1,000 blocks earlier.

That conclusion depends on the selected contract. The resolver verifies the two storage slots at the address supplied by the market creator. It does not prove that the code at that address implements the write-once rule. For the different choice we made for changing values, see [Which block decides the market?](/blog/which-block-decides-the-market/)

### A wallet test of three conditions

In a separate [direct-message run](/blog/what-a-wallet-sends/#direct-settlement-from-a-wallet), we set the minimum and proof heights to the same Polygon block, 98,850,642, and asked whether YES received the entire payout. The threshold was $10^{18}$, or 100 percent of the payout after scaling. A YES numerator of one is not enough by itself: a 50-50 result has a denominator of two and would settle NO under this rule. The local Gno node received a proof of the relevant ConditionalTokens slots for each condition.

| Source at that block | Local result |
| --- | --- |
| YES numerator 1, denominator 1 | Settled YES |
| YES numerator 0, denominator 1 | Settled NO |
| Denominator 0 | Refused to settle. The market stayed unresolved. |

The last transaction did not store a payout. A zero denominator means there is no reported result at this block. It is different from a zero numerator with a positive denominator. We used Polygon's recorded header and proofs, with a fresh **local test signature** for that header. The test did not establish finality or redeem a funded position.

## Scope of the result

A separate settlement system, such as one that records a result only through `OracleAggregator`, needs its own proof path. A market label or a Polymarket URL does not establish which contract holds the payout. Check the deployment and condition ID before relying on this layout.

## Sources

- [Polygon ConditionalTokens deployment and verified source](https://polygonscan.com/address/0x4D97DCd97eC945f40cF65F87097ACe5EA0476045#code)
- [Polymarket contract addresses](https://docs.polymarket.com/resources/contracts)
- [Ethereum storage proofs (EIP-1186)](https://eips.ethereum.org/EIPS/eip-1186)
