---
title: "Polymarket payouts live in ConditionalTokens"
description: "Where a resolved Polymarket outcome is stored on Polygon, why the YES numerator alone cannot prove a result, and which markets this does not cover."
pubDate: 2026-12-11
order: 5
---

A Gaze market can settle from a storage proof of a Polymarket result on Polygon. That raises a basic question: which contract and which storage slots hold the result? We checked on 2026-12-11. The result lives in the ConditionalTokens contract, not in the UMA adapter.

## The UMA adapter does not store the result

`UmaCtfAdapter` stores only `questions[questionID]`: timestamps, bond, reward and flags. To resolve a question, it calls `ctf.reportPayouts(questionID, payouts)`, which writes the result into ConditionalTokens.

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

`reportPayouts` requires the denominator and every numerator to be 0 before it writes. A condition can therefore be resolved only once. Index 0 is YES:

| Numerators | Result |
| --- | --- |
| [1, 0] | YES |
| [0, 1] | NO |
| [1, 1] | 50-50 (denominator 2) |

## One slot is not enough

An open condition reads [0, 0] with a denominator of 0. A condition that resolved NO also has a YES numerator of 0. A market that read only the YES numerator could not tell "not resolved yet" from "resolved NO", so it would settle NO from a proof taken before resolution.

Our fix proves the numerator and the denominator at the same block and refuses a denominator of 0.

## Polymarket V2 markets do not use this path

Polymarket Protocol V2 markets, live since 2026-11-23 and marked with Gamma version "v2", resolve through `OracleAggregator`. They do not write to ConditionalTokens, so a proof against ConditionalTokens cannot settle them.

## Records

These findings are recorded in pull request comments in the `junhoyeo/gauge` repository:

- [PR #1 comment](https://github.com/junhoyeo/gauge/pull/1#issuecomment-7621817373)
- [PR #2 comment](https://github.com/junhoyeo/gauge/pull/2#issuecomment-7618133436)
