---
title: "Settling markets from Ethereum and Polygon storage proofs"
description: "How a Gaze market settles from the state root of another chain: header registry, proof walk, slot cache, average record and payout markets. Four review findings, their fixes, and the numbers from a live run."
pubDate: 2026-12-12
order: 4
---

> **Update (2026-12-16).** The [Onyx resolver](https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/v2/resolver) checks proofs against roots in the [header registry](https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/stateoracle). A storage market fixes the block at creation. The runs below used public source-chain data and local Gno nodes. [One header, many markets](/blog/one-header-many-markets/) measures how much work a second market can reuse.

The Solidity resolver that Gaze ports reads foreign state with `staticcall`, which a Gno realm cannot do. Our first port replaced the read with a signed report and a dispute window. That puts the risk on the relayers, and every market pays for its own report.

The state oracle takes the report out of settlement. A foreign chain commits to all of its state with one 32-byte root per block. A relayer submits that root once. Then any caller can prove a single storage value with a Merkle Patricia Trie (MPT) proof, and the realm checks the proof itself. The verifier establishes the value under the attested root. The relayers still choose which root to attest, and the market terms still determine which fact to read.

This post covers the design, four review findings and their fixes, three details that are easy to get wrong, and a live run on 2026-12-11.

## How the pieces fit

```text
relayer            SubmitHeader(chain, block, timestamp, stateRoot, signature)
                   |
                   v
header registry    (chain, block) -> (timestamp, stateRoot)
                   |
caller             eth_getProof nodes for one account and its slots
                   |
                   v
proof walk         stateRoot -> account -> storageRoot -> slot value
                   |
                   v
slot cache         (chain, block, contract, slot) -> value
average record     (chain, contract, two slots, two blocks) -> average, seconds
                   |
                   v
resolver           compare with threshold -> resolve market -> claim
```

**Header registry.** `r/gaze/stateoracle` maps a chain and a block to a timestamp and a state root. A registered relayer signs `<chainId>|<blockNumber>|<timestamp>|<stateRoot>` with Ed25519, and the owner can require several relayers per header. The registry refuses a second, different root for the same block. The header is the only trust anchor, so relayers must apply the source chain's finality rules before they sign. An exact block number or a payout market’s lower bound says nothing about how many confirmations the relayers waited for.

**Proof walk.** `p/gaze/mpt` checks the answer of `eth_getProof`. It accepts only canonical RLP, recomputes the hash of every node that it reaches by hash, and follows the key from the state root through branch, extension and leaf nodes. The account trie, keyed by the Keccak-256 hash of the address, gives the storage root. The storage trie is keyed by the hash of the 32-byte slot word. A valid proof that a slot is empty reads as 0. A hash mismatch aborts with `PROOF`.

**Slot cache.** The first caller pays for a proof, and the realm caches the value. Later markets on the same chain, block, contract and slot can call `ResolveFromVerifiedSlot` without submitting the proof again. A cached value at a different block cannot substitute.

**Average record.** A price market settles on a time-weighted average from a Uniswap V2 pair. `ResolveTwapFromStateOracle` verifies six proofs: the account, the cumulative price slot and the timestamp slot, at each of two blocks. It records the average under the chain, the contract, both slots and both blocks. Later markets on the same range settle with `ResolveTwapFromVerifiedAverage` and no proof.

**Payout markets.** For markets that use ConditionalTokens on Polygon, the payout is written once, as an [earlier post](/blog/polymarket-payouts-conditional-tokens/) explains. `CreatePayoutMarket` binds both the YES numerator and the denominator of one condition. `ResolvePayoutFromStateOracle` proves both at the same block and refuses a denominator of 0.

## Four findings from review

### 1. The demo failed on a correct NO

The live demo test required the WETH average market to resolve YES. So a run in which WETH averaged below 1400 USDC failed, although the market settled NO correctly. Commit `23c3f25` derives the expected outcome from the verified price. Commit `12fd867` checks the storage market against the verified liquidity in the same way. No market in the demo assumes a side.

### 2. The documented gas for cached settlement was wrong

When commit `85afc96` added `ResolveTwapFromVerifiedAverage`, `gno test` measured 416,821,443 gas for the first market on a range, from six proofs, and 9,220,393 gas for a later market from the record, about 45 times less.

The spec and README claimed that a repeated proof settlement of an average costs about 9.3 million gas. It does not. The proof entry, `ResolveTwapFromStateOracle`, verifies all six proofs on every call, even when the average is already recorded. Only `ResolveTwapFromVerifiedAverage` skips them. Commit `cf1d152` corrected the docs with new measurements, and the live run added node numbers:

| Settlement | Measured in | Gas |
| --- | --- | ---: |
| First market on a range, from six proofs | `gno test` | 415,087,819 |
| Second market, through the proof entry again | `gno test` | 410,676,220 |
| Third market, from the recorded average | `gno test` | 9,241,565 |
| Relayer, three headers, storage market from its proof | node transaction | 234,843,945 |
| Average market, from six proofs | node transaction | 517,525,451 |
| Opposite average market from the record, including its creation | node transaction | 44,615,061 |

### 3. The node never held the settled markets

The demo settled markets only inside `gno test`. The separate gnodev node that it queried showed zero markets. Commit `23c3f25` makes the script start its own gnodev node and send three `gnokey maketx run` transactions: the headers and a storage market settled from its proof, an average market settled from six proofs, and the opposite average market on the same range settled from the record. The script then reads the views back from the node.

Three more commits made that check strict. `12fd867` fails the run on a failed transaction or an RPC error. Before, the node stage exited 0 even when a query returned an error. `749f4aa` requires `r/gaze/pamm` and `r/gaze/resolver` to hold the same market ids and outcomes, and both average markets to carry the one recorded average. `0f650fd` checks each average market against the record on its own, because a market that lost its average could still match through the other market.

### 4. Proof markets must not expire to NO

The original `ResolveExpiredFalse` allowed settlement as NO at the close if no report existed. Proof markets never take reports. That meant an expiry transaction could settle such a market as NO before the source chain reported. In a test, a fixed-term mirror of a market whose source resolved YES settled NO this way.

Commit `3fe6761` makes `ResolveExpiredFalse` refuse any market with a proof binding. The close time now only ends trading, and the market waits for a proof. A test settles all three kinds from valid proofs after their close.

For signed reports the current resolver waits until the close plus a grace period. The grace lasts as long as the dispute window, with a minimum of one hour. At that cutoff the resolver refuses a first report and allows expiry as NO if no report exists. A proof market never uses this deadline.

Waiting has a cost. A market with a binding that settlement always rejects would now stay pending for good. Commit `390cc7b` refuses such bindings when the market opens: a zero chain, a malformed contract or slot, the same slot twice in two spellings, and decimals outside 0 to 36. A cancellation and refund path for markets whose source never reports is open design work.

## Three details

### Slot keys

The proof walk reads a slot as a 32-byte word, padded on the left. The slot cache, the average record and `sameSlot` keyed slots by their hex spelling. So `0xa` and its padded form were two different keys. An average recorded under the padded slots was not found under `0xa` and `0x8`, and `ReadSlot` missed in the same way. Commit `ba10d19` keys every slot by its 32-byte word, the same word that the walk reads.

Commit `b177a09` also refuses an empty slot and a bare `0x`. Both padded to the zero word, so a market could open on slot zero without naming it.

### 50-50 payouts

A payout market resolves YES when the YES share of the payout, scaled by 1e18, is at or above its threshold. The UMA adapter reports `[1, 1]` for a 50-50 split. The live capture holds only `[1, 0]` and `[0, 1]`, so commit `0eae7ad` adds `TestPayoutOutcomeAtTheSplit`. A `[1, 1]` payout resolves YES at a threshold of 5e17, NO at 5e17 + 1, and NO at 1e18.

A payout market is therefore binary on the payout ratio. It does not copy the Polymarket position. On a split, Polymarket YES and NO tokens each redeem for half, while the Gaze market pays one side in full.

### The average window

For two verified blocks A and B, the average is

$$
\text{average} = \frac{\text{cumulative}_B - \text{cumulative}_A}{\text{timestamp}_B - \text{timestamp}_A}
$$

The timestamps are the pair's own update times from slot 8, not the header times. The counter advances only when the pair updates. With header times, two headers five minutes apart with no trade between them would give a price of zero. The pair's timestamp also moves only on an update, so the divisor is exactly the time that the counter covers. If the pair did not update between the blocks, the realm refuses the average with `STATE`.

The window therefore runs from the last pair update at or before block A to the last one at or before block B. In the live run, the blocks were 228 seconds apart and the window was 720 seconds.

A price moved by $\Delta P$ for $\Delta t$ seconds of a $W$-second window moves the average by

$$
\Delta\text{TWAP} = \frac{\Delta P \cdot \Delta t}{W}
$$

A longer window dilutes a short distortion, but it does not bound it. A large enough move held for one block still shifts the average. Our docs had said that one block moves the average by at most its share of the window, and in places that one block cannot move it at all. Commits `f47749c` and `3bf402c` corrected both claims. We recommend a window of at least 30 minutes, but the realm does not enforce it. It records the window in seconds next to the average, and a client should check it before trading.

## The live run

The run on 2026-12-11 used `GAP_SECONDS=75`. One fresh Ed25519 key signed three headers.

- Polygon block 98853696: slot 4 of the Uniswap V3 USDC/WETH pool, the active liquidity, is 7420371570418134. Slot 6 is empty, and the run proves that too.
- Ethereum blocks 26606467 and 26606486 of the Uniswap V2 USDC/WETH pair: the average is 7561949179640622834754697 in Q112.112, which decodes to 1456.378436300436851760 USDC per WETH.

An excerpt of the node stage:

```text
headers_and_storage
   storage market 0324aaa7...78afb7c0 value 7420371570418134 outcome true
average_from_proofs
   average market 35dc3e14...c55eadda price 1456378436300436851760 outcome true
average_from_record
   average market fb29ea62...d535546e2 settled from the record, outcome false
VerifyHex -> ("7420371570418134" string) (true bool)
node state checked: 3 resolved markets, opposite average outcomes, 1 recorded average
```

The storage market (liquidity at least one unit) and the first average market (at or above 1400 USDC) resolved YES. The opposite market settled NO from the record. The gas of each transaction is in the table above.

## Update (2026-12-14): a live run with the block fixed

We ran the changed resolver with public Ethereum and Polygon proofs and three transactions on a fresh local Gno node. The first run sampled the pair every 45 seconds. Six attempts returned unchanged values, so the script stopped without reporting an average. We ran it again with a 120-second sampling interval. The first four comparisons were unchanged. The fifth gave us an update.

| Measurement | Result |
| --- | ---: |
| Polygon block | [98,995,785](https://polygonscan.com/block/98995785) |
| Slot 4, active liquidity | 7,434,640,244,077,257 |
| Ethereum blocks | [26,624,185](https://etherscan.io/block/26624185) and [26,624,235](https://etherscan.io/block/26624235) |
| Time between block headers | 600 seconds |
| Time between the pair’s observations | 1,776 seconds |
| Raw cumulative-price average | 7,661,426,870,878,953,026,327,217 |
| Decoded price | 1,475.537142735877640274 USDC per WETH |

The comparison with 1,400 USDC settled YES. The opposite comparison settled NO from the same average record. The node had three resolved markets, including the storage market, and one recorded average. The three transactions used 248,781,844, 527,207,446 and 55,224,325 gas respectively, in the same order as the node rows above. These are totals for those transactions on a local node, not a comparison of verifier costs in isolation.

The pair’s elapsed time exceeded the header interval by 1,176 seconds. The first observation was 1,212 seconds old at its block, and the second was 36 seconds old. The difference in those ages adds 1,176 seconds to the 600-second header interval. Waiting longer between requests gave the pair a chance to update. It did not set the averaging window or make the observed blocks final.

## Update (2026-12-14): proof arguments in wallet messages

The node runs above used Gno scripts. The Onyx interface accepts each proof as a string in a direct wallet message. Scripts that settle a market must also use the new string arguments instead of lists. A message cannot carry a list of strings, so the wallet joins the hex nodes of each proof with commas. It keeps the order returned by `eth_getProof`. The [wallet examples](/blog/what-a-wallet-sends/#each-proof-travels-as-one-string) show the arguments and a local storage settlement.

To measure the extra work, we repeated three average settlements with the same Gno test setup on either side of the change. Each measurement excludes the common setup. The last column is the difference between string and list inputs. The first two calls submit all six proofs. The last reads a recorded average.

| Settlement | List arguments | String arguments | Extra gas |
| --- | ---: | ---: | ---: |
| First market from proofs | 414,324,953 | 446,411,637 | 32,086,684 |
| Second market from proofs | 409,949,477 | 442,036,161 | 32,086,684 |
| Third market from the record | 8,472,578 | 8,472,578 | 0 |

The two proof calls cost 7.74 and 7.83 percent more in these tests. Each account proof is split twice because it is used for two storage slots. The last call does not parse a proof. The earlier table in this post used a different test setup. Comparing its numbers directly with the new ones would include a difference in setup cost. None of these test gas figures is the fee a user paid.

For a separate [test of direct wallet messages](/blog/what-a-wallet-sends/#direct-settlement-from-a-wallet), we used recorded proofs at Ethereum blocks 26,603,408 and 26,603,418. Those inputs gave an average of about 1,449.20 USDC per WETH. The live run above used blocks 26,624,185 and 26,624,235 and gave about 1,475.54 USDC per WETH. One market settled from six proofs for 476,845,952 gas. A second market with the same comparison settled from the record for 31,727,141 gas. Both reported YES. These are transactions from a separate run at `79af81d`, with market creation in earlier blocks. They are not the `gno test` numbers above.

## Not verified

- A breakdown of the node transaction gas. The live script and the direct-message runs used different proofs. Some script transactions also included market creation, which the direct settlement measurements exclude. Their gas difference does not isolate the cost of the message format.
- Finality of the blocks in the live run. The registry leaves finality to the relayers.
