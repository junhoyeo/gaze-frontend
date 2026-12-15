---
title: "Which block decides the market?"
description: "Two Ethereum proofs, ten blocks apart, give opposite answers to the same question. How Gaze chooses a block for storage, an interval for averages, and a deadline for reports."
pubDate: 2026-12-14
order: 2
---

We asked the same question about the same contract ten Ethereum blocks apart. The first proof said NO. The second said YES. Both proofs were valid.

The difference was a number in the market terms. When a value changes over time, “at block 26,603,408” and “at or after block 26,603,408” describe different bets. The second wording leaves a choice to the person who submits the proof.

The [Onyx resolver](https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/v2/resolver) records one nonzero block when a storage market opens and two when an average market opens. A payout market instead specifies the earliest eligible block. A later header can establish a result that was still missing at the first eligible block. [Reusing a verified average](/blog/one-header-many-markets/) requires both of the original endpoints.

## Two answers from one slot

Our regression test uses recorded proofs for the [USDC/WETH pair](https://etherscan.io/address/0xB4e16d0168e52d35CaCD2c6185b44281Ec28C9Dc) on Ethereum. Storage slot 9 holds an accumulated price. This is a running total, not the current exchange rate. We use it here because it changed between the two snapshots.

```text
A  block 26,603,408
   774168411270518163307919531754413518112652274629228
B  block 26,603,418
   774169056186985241479507557821145631980925484986488
```

Set the threshold to the exact integer at B and ask whether the slot is at least that large. The value at A falls short. B meets the threshold by equality. We created two markets with those terms, one for each height, plus a third for block 26,603,419, for which the test registered no header.

We put only B in the cache first. The order matters: the resolver has a perfectly good value for the right contract and slot, just at the wrong height for two of the markets.

| Market | Input | Result |
| --- | --- | --- |
| A | Cache containing only B | Stays unsettled |
| A | B’s proof checked against A’s root | Proof rejected |
| 26,603,419 | B’s proof, no registered header for the required block | Stays unsettled |
| B | Cached value at B | YES |
| A | Proof at A | NO |

The test checks the outcome twice: in the resolver’s record and in the market that holds the collateral. It also checks that the successful proof at A populated the cache at A. This was a replay of saved proofs in Gno tests, not a live trade.

### What a proof establishes

[`eth_getProof`](https://eips.ethereum.org/EIPS/eip-1186) returns an account proof and storage proofs. The account proof connects the contract to the block’s state root. A storage proof connects the key and value to that account’s storage root. The proof tells us what the contract stored under that root. The market terms tell us which root matters.

Gaze looks up the registered header by chain and block. The key for a cached slot includes the chain, block, contract and slot. Neither `ResolveFromStateOracle` nor `ResolveFromVerifiedSlot` takes a block number from the person settling the market. If the required observation is missing, neither entry substitutes a newer one.

This leaves a real dependency on the relayers who attest headers. They have to check finality before signing. A valid proof against an incorrectly attested root would establish the wrong fact. A missing header can delay settlement indefinitely.

## Why a payout can use a later block

Suppose a market follows a binary condition in the Polygon ConditionalTokens contract. At creation, nobody knows the block in which the oracle will report the result. Picking one block in advance could leave the market looking forever at an unresolved condition.

The relevant property is in [`reportPayouts`](https://github.com/gnosis/conditional-tokens-contracts/blob/eeefca66eb46c800a9aaab88db2064a99026fde5/contracts/ConditionalTokens.sol#L78-L97). It requires the old denominator to be zero and the new denominator to be positive. Once the result is in place, another call cannot replace it. The [payout post](/blog/polymarket-payouts-conditional-tokens/) shows why Gaze still needs two slots.

For this market the creator sets a minimum block. The resolver accepts a block at or above that minimum only with proofs for both the YES numerator and the denominator at that same block. A zero denominator means the source has yet to answer. Once it does answer, the same ratio persists at later finalized blocks.

That reasoning depends on the contract and its storage layout. A lookalike contract with a mutable result would not satisfy the premise. It also does not generalize to every Polymarket settlement system.

## Why an average needs two blocks

An average needs a start and an end. Gaze fixes both at creation. A verified average for another interval cannot substitute, even for the same pair.

There are two clocks in a Uniswap V2 observation. Ethereum timestamps the block. The pair records the time of its last reserve update. The second clock sets the denominator when we subtract two cumulative prices. If a block arrives without a pair update, the header time can advance while both the counter and the pair time stand still. Two identical observations give an interval of zero, not a price of zero. Our [original proof walkthrough](/blog/storage-proof-settlement/#the-average-window) shows an example where the header interval was 228 seconds and the pair interval was 720 seconds.

## A deadline for a different kind of market

A signed report has no storage proof. The decision here is how long to accept a first report. In Gaze the market and its condition now open together. A later caller cannot add a condition to an existing market. If you open a market directly in the collateral contract, naming the resolver does not register a condition. Use the resolver’s constructor instead.

For a report-based market the grace period is the longer of the dispute window and **3,600 seconds**. Consider a market that closes at 12:00 UTC with a 15-minute dispute window:

- At 12:00, trading ends. A missing report does not yet mean NO.
- At 12:59:59 a registered relayer can still submit a first report. If it does, the 15-minute dispute clock starts at that second. The earliest settlement on that unchanged report is 13:14:59.
- At 13:00, if no report exists, the resolver refuses a first report and allows anyone to request settlement as NO. Settlement still requires a transaction.

The cutoff applies to the **first** report. A relayer can replace an existing report until settlement, which restarts the dispute clock. The one-hour minimum gives relayers time to observe a value at the close even if the creator chose no dispute delay. It does not guarantee that a report will arrive or that corrections will stop.

None of the three proof-based markets expires through this rule. A missing proof is not evidence of a negative result. That choice protects the promised measurement but can leave collateral tied up. The code does not yet provide a general cancellation and refund process for missing source data.
