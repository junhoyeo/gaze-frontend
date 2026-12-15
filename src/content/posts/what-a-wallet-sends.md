---
title: "What a wallet sends"
description: "How a Gno wallet passes coins, arguments and storage proofs to a realm. A comparison of the local messages with the deployed Onyx router and its buy policy."
pubDate: 2026-12-14
order: 5
---

A wallet on gno.land usually calls a realm with a MsgCall: a package path, a function name and the function's arguments, each written as a string. The chain converts every string to the type that the function declares. In Gaze, a wallet can send each trading operation as a message of its own. The router's batch call, `Multicall`, is gone.

We followed trades, vault withdrawals and storage proofs through the message interface. A wallet also needs to know whose address determines the market ID and which operations still take structured arguments.

The function count and our first local node run describe development snapshot `b595804`. A second run at `f08a8a4` checked an extra coin send and transactions containing two messages. The first direct storage check used `29ab4e4`. A later run at `79af81d` covered storage, average and payout proofs. Our local `gnodev` binary reports gnolang/gno revision `a9d308e`.

## Addressing the Onyx router

On December 15 we published a second set of realms on the Onyx testnet. The example messages below retain their original local paths so the byte counts can be reproduced. For a live read, use the [Onyx v2 router](https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/v2/router):

```text
gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/v2/router
```

The other trading realms share that prefix. The [state oracle](https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/stateoracle) remains at the original unversioned path under the same deployer address. The package path participates in the market ID calculation. Changing the path in an old message without changing its market ID addresses a different registry.

For an ordinary buy, the client reads `QuoteBuyWithPolicyJSON` and sends `BuyWithPolicy`. The seventh message argument, `allowVaultMint`, determines whether a remainder may create a [second position](/blog/when-a-buy-creates-a-second-position/). The book price ceiling applies only to the book. The minimum applies to the total selected shares across all venues. [A simulation of that exact call](/blog/what-a-trade-simulation-can-tell-you/) also measures gas and storage.

## Terms

- **Realm.** A Gno package with its own state, published at a path. The historical examples use `gno.land/r/gaze/`. The router handles trades and the vault. The pamm realm holds collateralized YES and NO markets, and the pm realm holds parimutuel markets. The resolver settles markets, and the stateoracle realm checks block headers and storage proofs.
- **Transaction.** One or more messages that a wallet signs together. A transaction sets one gas limit and pays one fee. If any message fails, the chain undoes all of the transaction's messages and still charges the fee.
- **MsgCall.** A message that calls one exported function of one realm. Its arguments are strings, in order. A MsgCall can also carry coins, and a paid call receives its payment this way.
- **MsgRun.** A message that runs a short Gno program, a script, which can call several functions.
- **Crossing function.** An exported function whose first parameter is `cur realm`. A call to it runs in that realm's context. The chain supplies `cur`, so a wallet sends only the parameters after it.
- **Signer.** The account whose key signs the transaction. In a MsgCall, the realm sees the signer as its caller.
- **Shares and collateral.** A pamm market has YES and NO shares. One base unit of YES and one of NO merge into one base unit of collateral, one ugnot here.
- **Base unit.** The smallest unit of an amount. Collateral in these examples is `ugnot`, the base unit of the chain's coin.

## A message is a function and a list of strings

Here is the vault deposit from our development notes. It deposits 100 YES shares for the signer:

| Field | Value |
| --- | --- |
| Package path | `gno.land/r/gaze/router` |
| Function | `DepositToVault` |
| Arguments, in order | market id, `true` for YES, `100`, the signer's address |
| Coins sent | none |

The function's first parameter, `cur realm`, is absent from the list because the chain fills it in. A MsgCall converts its strings only into primitive types such as `string`, `bool`, `int64` and `uint64`, byte slices and byte arrays. A list of strings or a structured value cannot be a MsgCall argument.

A paid call carries the payment as coins, separate from its arguments. A buy with a budget of 250,000 ugnot sends 250,000 ugnot with the message, even when part of that budget may come back as a refund. The deposit above moves shares, not coins. Omit the coin send on an unpaid call. In the Gno version we tested, the VM rejects a message carrying coins if the call never reads the payment. In the second node run we attached one ugnot to an approval. The transaction failed, the allowance and the realm's coin balance stayed at zero, and the signer paid the fee.

## Amounts, large numbers and other arguments

**Amounts** are signed 64-bit integers (`int64`). They cover coin and share amounts in a single operation, slippage bounds and spending ceilings. A valid amount runs from 0 to 9,223,372,036,854,775,807. A wallet sends it in base units, as digits only: `250000`, never `250,000` or `250000ugnot`. The realms reject a negative amount instead of converting it into a large unsigned number. The chain rejects an out-of-range integer when it converts the argument.

**Large values** are unsigned 256-bit integers sent as decimal strings. They include market thresholds and bounds, metric observations, report values and the allowance in `shares.Approve`. The largest is $2^{256} - 1$, a 78-digit number:

```text
115792089237316195423570985008687907853269984665640564039457584007913129639935
```

Take the metric `123456789012345678901234567890`. It has 30 digits, and the largest `int64` has 19. A 64-bit floating-point number keeps about 16 significant digits. Stored in one, as a JavaScript client might do by accident, this metric becomes `123456789012345677877719597056`, the nearest value that format can hold. Keep such values as strings from input to message, with no type suffix and no quotes inside the value. In the local node run, gaspm, the realm for markets on reported metrics, stored this 30-digit metric exactly, and the resolver opened a numeric market with the same number as its threshold.

An allowance of `0` revokes an earlier allowance, and $2^{256} - 1$ written out in decimal selects an unlimited one. The node run set an allowance of 100 and then revoked it with `0`.

**Other arguments** have string, integer or boolean base types. An address goes in its canonical lower-case spelling, an enumeration as its number, and a boolean as `true` or `false`. In the node run, a `pm.CreateMarket` call with `ugnot` in place of the resolver's address failed with "invalid resolver".

**Zero** has no single meaning across Gaze:

| Argument | Effect of zero |
| --- | --- |
| Withdrawal or migration at a pooled order book price | Selects all the caller's whole shares at that ask or whole coins at that bid. |
| Amount of a vault withdrawal | Invalid |
| Price limit | Skips the pooled order book. On a route through individual orders, it sets no price limit. |
| Minimum output | Sets no minimum |

A call also has no deadline unless its entry point takes one. A caller that needs a deadline must choose an entry point with that parameter.

## Trades

A buy is a paid call to `router.Buy`. The coins sent must match the `collateralIn` budget argument. The buyer also sets `minSharesOut`, the smallest number of shares the buyer accepts. A sale is an unpaid call to `router.Sell`, which takes a minimum output, `minOut`. A minimum of zero accepts any result.

Quote functions such as `QuoteBuy` return typed values. A wallet reads a quote with a query and uses it to choose arguments. The quote itself never goes into a transaction.

The local node run shows the minimum at work. For 250,000 ugnot, `QuoteBuy` reported 448,798 shares, none of them from the vault. A buy that demanded 448,799 failed with "insufficient output". The router's ugnot balance stayed at 0, and the buyer paid only the fee. The same buy with a minimum of 448,798 received exactly 448,798 YES shares from the pool of Gaze's automated market maker (AMM), and the vault's 100,000 YES stayed in place.

The same run sent a script (MsgRun) that tried to pay `router.Buy`. The router refused it with "collateral can only be paid by a direct user call" and received nothing. A wallet pays with a MsgCall from the paying account.

The run also sent paid MsgCalls to pamm, pm, both order books (orderbook and pmrouter), the resolver and gaspm. Each paid call moved exactly the coins sent with it.

## Vault deposits and withdrawals

Gaze's vault holds outcome shares that liquidity providers deposit, and it sells them to buyers. A deposit is the unpaid `router.DepositToVault` call shown above. It uses shares the caller already holds. Each deposit starts a cooldown, and a further deposit can extend it. [Vault offers and share-time incentives](/blog/vault-offers-and-share-time/) gives the lengths: six hours, or 24 hours for a deposit that lands within 12 hours of the scheduled close.

A withdrawal is a call to `router.WithdrawFromVault`. Its amount is an upper bound, which must be positive, and the named recipient gets up to that many of the caller's shares. An empty recipient here means the caller. Sales shrink every deposit on a side, so the bound caps the withdrawal instead of fixing its size. The collateral a deposit earned from sales stays behind. The provider collects it with `router.ClaimProceeds`, which waits for the same cooldown.

`pamm.Claim` is a separate call. It redeems winning shares after a market resolves and has nothing to do with vault proceeds.

In the local node run, a deposit of 100 YES moved 100 shares from the depositor to the router. A withdrawal sent right after it failed with `WITHDRAWAL_TOO_SOON`, and the router's YES balance did not change.

## One transaction instead of a batch

The router used to offer `Multicall`, one function that ran a list of operations. [Multicall ran as the router](/blog/multicall-ran-as-the-router/) described that function and a fix to how it identified its caller. The router no longer accepts a list of operations.

A gno.land transaction can hold several messages, so the chain itself provides the grouping that `Multicall` used to provide. A wallet builds one MsgCall per operation and, when the operations must succeed together, signs them as one transaction:

```text
one transaction: one signature, one gas limit, one fee
  message 1   MsgCall   gno.land/r/gaze/router   Sell
  message 2   MsgCall   gno.land/r/gaze/router   DepositToVault
```

If message 2 fails, the chain also undoes message 1, and the fee is still charged. Two separate transactions give no such guarantee: the first can succeed while the second fails. Each message calls its realm directly, so every realm sees the signer as its caller.

The first node run checked rollback with a script. It opened a market, paid the router and then panicked. Afterwards the router held no coins, its rendered page was unchanged, and the signer had paid only the fee. A plain call that sent 250,000 ugnot and then aborted left the same result.

The wallet code at `f08a8a4` also ran a two-message test on a fresh local node. The account started with no NO shares in a parimutuel market. At block 119 it paid 500 ugnot to buy 500 NO and sold 200 of them in the same transaction. The sale could succeed only because the first message had already credited the shares. The account ended with 300 NO and the pot held 30,230 ugnot.

At block 121 it repeated the purchase but asked to sell 801. The first message would have raised the balance to 800. The second failed, and the chain undid the first. The balance stayed at 300 NO, the supply stayed at 300 and the pot stayed at 30,230. The signer paid only the 1,000,000 ugnot transaction fee. This was one signer and two calls in one realm. It does not establish the gas budget for a longer transaction.

Earlier versions of `Multicall` also accepted paid buys. A purchase is now a separate paid [buy message](#trades). To place a bid with coins, call `orderbook.CreateBidPool`. To fill an ask, call `orderbook.FillAsk`. Both are paid messages.

The final version of the batch accepted only the unpaid operations in this table:

| `Multicall` operation | Message instead | What differs |
| --- | --- | --- |
| `sell` | `router.Sell` | Set `minOut` on the sale. |
| `deposit` | `router.DepositToVault` | Uses shares the caller holds. A further deposit can extend the cooldown. |
| `withdraw` | `router.WithdrawFromVault` | Takes a positive upper bound. Collateral comes through `router.ClaimProceeds`. |
| `merge` | `pamm.Merge` | Merges the smallest of the requested amount, the caller's YES balance and the caller's NO balance. The batch required enough of each for the full amount. Name a receiver. |
| `claim` | `pamm.Claim` or `pamm.ClaimAmount` | Redeems the whole winning balance, or a given positive amount. Name a receiver. |
| `ask` | `orderbook.DepositShares` | Lists shares the caller already owns. |
| `sellBid` | `orderbook.SellToBid` | The sale must fit the bid level and reach the given minimum. |

Grouped claims need one extra step. The batch helper `pamm.ClaimMany` skips markets without winnings, and `pamm.Claim` does not. A wallet that puts several claims in one transaction should first select the markets with winnings.

## Who creates a market

Market ids now include the market's creator. The creator is the immediate caller of the entry point that opened the market, and the realm reads it from `cur`:

- In a MsgCall, the creator is the signer.
- In a MsgRun script, it is the script's address, which is the signer's address.
- When a realm calls the entry point, it is that realm, even when a user signed the transaction.

A user never passes the creator as an argument, and the realm never takes it from the transaction's origin.

**Factories.** Three realms open pamm markets for their own callers: the router through `router.BootstrapMarket`, gaspm through each of its market constructors, and the resolver through each of its constructors. Each passes its immediate caller to `pamm.CreateMarketFor`. That function accepts a creator only from these three realms, identified by package path. Any other caller, including a user, a script or another Gaze realm, fails with `UNAUTHORIZED caller is not a market factory`. The creator must also be a canonical address, so one account has one spelling and one set of ids.

| How the market is opened | Creator that pamm records |
| --- | --- |
| The signer calls `pamm.CreateMarket` in a MsgCall | The signer |
| The signer calls a resolver constructor in a MsgCall | The signer, passed on by the resolver |
| The signer's script calls a gaspm constructor | The signer's address, passed on by gaspm |
| Realm X calls `router.BootstrapMarket` | Realm X, passed on by the router |

A market that a factory opens for a creator is the market that the creator would open directly with the same fields. The factory appears in the id only when it is the market's resolver. The gaspm and resolver realms name themselves as the resolver of their markets, and the router passes on the resolver that its caller chose.

**Ids.** The pamm realm computes a YES id with keccak256, the hash function Ethereum uses, over its package path, the tag `YES`, and the creator, description, resolver and collateral. Each field is written as its length in bytes in decimal, a colon and its bytes. The NO id hashes the package path, the tag `NO` and the YES id. The pm realm does the same without the collateral. Four rules follow:

1. Two creators who use the same fields get distinct market ids. Opening a market does not reserve the same description and resolver for everyone else. Any associated pools, vaults and conditions are separate.
2. One creator gets one id from the same fields through any entry point. Opening it again fails with `STATE market exists`, even with a different close time or early-close flag, because neither is part of the id.
3. A client can compute the id before the market opens. `pamm.GetMarketId` and `pm.GetMarketId` take the creator as a new first argument, and the client passes the account it will call from. For gaspm and resolver markets, the resolver field is that realm's address. Router, gaspm and resolver markets use `ugnot` as collateral.
4. Old ids do not carry over. The scheme needs a fresh deployment, and an id derived without a creator names no market in it.

**No new role.** The creator gains no permission that other accounts lack. Only the resolver closes and resolves a market, in pamm and in pm. The pamm fee administrator, the pmrouter admin and the gaspm owner keep their existing roles. The creator is information only. The market views and the `Created` event report it, and so does the market page of each realm's `Render` output, which gno.land's web viewer displays.

In the local node run, markets opened through the router, through gaspm and through the resolver each recorded the signer as their creator.

## Each proof travels as one string

[Settling markets from Ethereum and Polygon storage proofs](/blog/storage-proof-settlement/) explains how a Gaze market settles from a value stored on another chain. The proof is the list of trie nodes that `eth_getProof` returns ([EIP-1186](https://eips.ethereum.org/EIPS/eip-1186)), and the realm checks those nodes against the state root of a registered block header. A state root is the 32-byte hash that commits to all of a chain's state at one block. A MsgCall cannot carry a list of strings, and the proof entry points used to take lists, so the live run in that post sent its proofs from scripts. The entry points that verify a proof and change state now take each proof as one string.

**The string.** A wallet takes the nodes of one proof, either `accountProof` or the `proof` list of one `storageProof` entry, in the order `eth_getProof` returned them, and joins them with commas. Nothing else goes in: no spaces, brackets, quotes or extra commas. An abridged account proof looks like this:

```text
0xf90211a0d705...,0xf90211a0367c...,0xf8b180a083...
```

Each item is one trie node in RLP, Ethereum's binary encoding, written in hex. The prefix `0xf90211` opens a full branch node of 532 bytes, which takes 1,066 characters with the `0x`. That was the largest node in our recorded proofs. The empty string is a proof with no nodes, which is the form the storage proof of an account without storage takes.

A string that does not verify fails with `gaze: PROOF storage proof does not verify against the header`, and nothing is cached. In the local run at `29ab4e4`, joining the same proof with a comma and a space failed in the transaction simulation, before broadcast. So did an empty storage proof for a slot that holds a value.

**The entry points.** After the implicit `cur`, a wallet sends these arguments:

| Function | Arguments, in order |
| --- | --- |
| `stateoracle.VerifyAndStoreSlot` | chain id, block number, contract, slot, account proof, storage proof |
| `stateoracle.VerifyAndComputeTwap` | chain id, block A, block B, contract, cumulative-price slot, timestamp slot, then six proofs: the account, cumulative-price and timestamp proofs at block A, and the same three at block B |
| `resolver.ResolveFromStateOracle` | market id, account proof, storage proof |
| `resolver.ResolveTwapFromStateOracle` | market id, then the six proofs in the same order |
| `resolver.ResolvePayoutFromStateOracle` | market id, block number, account proof, YES numerator proof, denominator proof |

Settling a storage market takes no block number, because the market fixed its block when it opened. A payout settlement names a block at or above the market's minimum. [Which block decides the market?](/blog/which-block-decides-the-market/) explains why the two differ. A complete settlement message from our notes looks like this:

| Field | Value |
| --- | --- |
| Package path | `gno.land/r/gaze/resolver` |
| Function | `ResolveFromStateOracle` |
| Arguments, in order | market id, account proof string, storage proof string |
| Coins sent | none |

The read-only `VerifySlot` and `VerifyHex` in stateoracle keep their list arguments. A client calls them with `vm/qeval`, a node query that evaluates a Gno expression without changing state. The expression can contain a list literal.

**Size and gas.** Proof strings are long:

| Settlement, from recorded proofs | Proof arguments (characters) |
| --- | ---: |
| Storage value: one slot of a pool contract on Polygon | 12,449 |
| Payout: one YES condition in ConditionalTokens on Polygon | 22,296 |
| Average: a pair contract on Ethereum at two blocks | 30,420 |

At commit `a9d308e`, the default genesis of `gnoland start` allows 1,000,000 bytes per transaction and 3,000,000,000 gas per block, and it charges 10 gas per transaction byte. The six-proof average transactions below were about 31,000 bytes. In the earlier local run at `29ab4e4`, `VerifyAndStoreSlot` with the Polygon proof was a 12,842-byte transaction that used 130,457,589 gas. `ResolveFromStateOracle` with the same proof was 12,782 bytes and used 142,590,267 gas, 4.75 percent of the default `gnoland start` block limit. At 10 gas per byte, the size charge for that transaction was 127,820 gas. The local development node allows 10 billion gas per block.

Splitting each string back into nodes costs the realm about 700 gas per character. That adds about 9 million gas to a storage settlement and about 32 million to a six-proof average. In [two tests of the average](/blog/storage-proof-settlement/#update-2026-12-14-proof-arguments-in-wallet-messages) the increase was 7.74 and 7.83 percent. The average costs more than its 30,420 characters suggest because each account proof is split once for each of the two slots it proves. The split is a single `range` loop over the string. In the Gno VM, `strings.Split` costs about twelve times as much, because it scans the string twice by index.

## Direct settlement from a wallet

A wallet might have enough room for six proofs in a signed transaction but still run out of gas before the market settles. We checked both on a fresh local `gnodev` chain at `79af81d`. We sent **23 direct messages** including setup, each in its own transaction. The node included all 23. Twenty-two succeeded. The remaining one tried to settle a market whose source had not reported a result. We checked 53 values against the recorded proofs and fresh reads from the local chain.

Here are the nine verification and settlement transactions in order. The byte counts are for the signed transactions read back from the blocks. The gas column excludes separate transactions that registered the headers or opened the markets.

| Local block | What the message did | Bytes | Gas used |
| ---: | --- | ---: | ---: |
| 19 | Settled an average-price market from six proofs | 30,772 | 476,845,952 |
| 21 | Verified those six proofs again | 30,906 | 451,834,859 |
| 25 | Settled the same comparison from the recorded average | 335 | 31,727,141 |
| 29 | Settled the opposite comparison from the record | 335 | 32,317,589 |
| 33 | Settled a reported YES payout | 22,650 | 314,628,210 |
| 37 | Settled a reported NO payout | 22,190 | 310,183,835 |
| 41 | Refused an unreported payout | 22,217 | 157,543,858 |
| 45 | Settled a storage market from a slot proof | 12,782 | 147,311,951 |
| 47 | Verified that slot again | 12,842 | 129,401,707 |

**Why the same slot cost different amounts.** In the earlier run at `29ab4e4`, `VerifyAndStoreSlot` stored the slot before `ResolveFromStateOracle` ran. In the run at `79af81d`, the settlement at block 45 stored it first. The two settlement transactions were both 12,782 bytes and both checked the proof, but used 142,590,267 and 147,311,951 gas, respectively. These runs differed in both revision and call order, so the difference is not a measurement of the storage write alone.

The largest transaction by size and the most expensive by gas were different. The verification at block 21 used 3.09 percent of the default transaction size limit. The settlement at block 19 used 15.89 percent of the default block gas limit. Neither percentage estimates the fee on a public network.

**The same question, two ways.** Was the average at least 1,400 USDC per WETH? The first settlement verified the cumulative price and timestamp at Ethereum blocks 26,603,408 and 26,603,418. The headers were 120 seconds apart. The pair's own timestamps were 180 seconds apart. The resulting average was 1,449.200760480787426257 USDC per WETH. The first market settled YES. A second market reading that record also settled YES and used about one fifteenth as much gas. A third asked whether the price was below 1,400 and settled NO. Resending the proofs at block 21 still did the verification work. The saving came from using the record, not just from its existence.

**A refusal is not a NO.** The [three payout conditions](/blog/polymarket-payouts-conditional-tokens/#a-wallet-test-of-three-conditions) were all read at Polygon block 98,850,642. Two had a denominator of one. Their YES numerators were one and zero. The third had a denominator of zero. Only the first two markets settled. The unsuccessful call still used gas.

**What we trusted.** These were recorded public proofs, not live readings. The local registry required a signature on each header. It used the recorded signatures for the two Ethereum headers and the Polygon pool header. The ConditionalTokens capture did not include a relayer signature, so a fresh local test relayer signed that captured header. This checks how Gaze handles the submitted header and proofs. It does not independently establish finality. None of these seven markets held funded positions, so this exercise did not pay out coins to holders.

## Calls an ordinary message cannot make

We listed the crossing functions of the ten Gaze realms with `vm/qfuncs`, a node query that reports each exported function with the base types of its parameters. After dropping the implicit `cur`, 144 of the 154 functions take only `string`, `bool`, `int`, `int64` and `uint64`, all of which a MsgCall can encode. The other ten take structured arguments:

| Purpose | Functions | What a wallet does instead |
| --- | --- | --- |
| Fee configuration | `amm.OpenMarket`, `amm.SetPolicy`, `pamm.SetDefaultFeeConfig`, `pamm.SetMarketFeeConfig` | Nothing. These are realm or administrator operations that take a typed policy, and traders do not send them. |
| Internal custody | `pamm.Credit`, `shares.Mint`, `shares.Burn`, `shares.Move` | Calls the market, liquidity or transfer entry points. Only authorized realms may call these four. |
| Batch helpers | `gaspm.BatchCreate`, `pamm.ClaimMany` | Sends one creation or claim message per market. |

An argument list that a MsgCall can encode does not open a function to every caller. `pamm.CreateMarketFor` takes only primitive arguments, and it still accepts calls from the three factory realms alone. The count tells which functions a MsgCall can express. It does not tell who may call them or which inputs succeed.

## Three kinds of evidence

Each kind of evidence in this post supports a different claim.

| Evidence | Source | What it shows | What it does not show |
| --- | --- | --- | --- |
| Typed API coverage | Function signatures, read with `vm/qfuncs` | Which functions a MsgCall can express: 144 of 154 | Who may call them, or which inputs succeed |
| Transaction evidence | The 258 checks at `b595804`, the 273 checks at `f08a8a4` and the proof calls at `29ab4e4` and `79af81d` | What those transactions did: payments, rollbacks, refusals, creators, and the cost of submitting proofs and using recorded results | Public networks, other wallets, and functions no transaction called |
| Model outcomes | Values computed from the rules | What the rules imply for one input | Whether the code does the same, until a transaction check compares the two |

**Transaction evidence.** Each node check starts a fresh `gnodev` development chain, deploys the realms, sends transactions and reads the results back. A check compares one result, such as a balance, a position or an event count, with an expected value. The first run passed 258 checks over 57 transactions in blocks and one simulation. Six transactions were expected to fail and did. The second passed 273 checks over 60 transactions in blocks and one simulation. Eight transactions were expected to fail and did. The proof gas figures come from separate measurements.

**Model outcomes.** The node check computes some of its expected values from the rules. In the first run, one market was open for trading for three seconds: 60,000 YES shares were supplied for all three, and 40,000 NO shares for the last two. For that history, the share-time rule from [Vault offers and share-time incentives](/blog/vault-offers-and-share-time/) splits a 90,000 ugnot budget into pots of 62,307 and 27,693. The node reported the same pots. In the second run, the deposits lasted four and three seconds, respectively. The deposits therefore supplied 240,000 and 120,000 share-seconds. Both the calculation and the recorded pots came to 60,000 and 30,000 ugnot. The computed pots alone are a model outcome: they show what the rules imply for this input. The node's matching numbers are transaction evidence that the code followed the rules for this one market. Neither covers other inputs.

## If you build a wallet or client

- Send amounts as base-unit integers within the `int64` range, digits only.
- Keep 256-bit values as decimal strings from input to message, and never parse them into floating-point numbers.
- Attach coins only to paid calls, and pay with a MsgCall from the paying account.
- Put operations that must succeed together into one transaction.
- Set a minimum output on every trade, because zero sets none.
- Compute market ids with the creator first. For a market opened through a factory, the creator is the account that calls the factory.
- Join the nodes of each proof with commas, in the order `eth_getProof` returned them, and add nothing else.

## Not verified

- A direct MsgCall withdrawal after the full cooldown on a real clock. The [six-hour experiment](/blog/vault-offers-and-share-time/) used a MsgRun to withdraw and a MsgCall to claim on the earlier interface. The [six-account test](/blog/when-a-vault-position-can-disappear/) exercised the newer entry points with a simulated clock.
- Redemption by funded holders after the direct storage, average and payout settlements. The proof run checked the settlement outcomes only.
- The original node runs used `gnokey`. They did not exercise browser wallet approval. The later Onyx simulation measured the buy path before signing.
