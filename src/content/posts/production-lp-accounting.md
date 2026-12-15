---
title: "How production prediction markets account for LP inventory"
description: "FPMM pools, the Azuro and Zeitgeist trees, Overtime rounds, today's order books with off-chain rewards, and the DeFi consensus on indexes, remainders, empty pools and deposits for others."
pubDate: 2026-12-11
order: 2
---

> **Update (2026-12-14).** This survey is dated 2026-12-11, and the text below is kept as written. We adopted the product-sum model it recommends; see [the redesign decisions](/blog/vault-redesign-decisions/). Since 2026-12-14, the vault also pays incentives by share-time, measured on-chain, and its finalization no longer waits for every provider. [Vault offers and share-time incentives](/blog/vault-offers-and-share-time/) describes the current design, and a [note under the recommendations](#update-2026-12-14-where-the-recommendations-stand) maps each recommendation to it.

Our pro-rata vault broke under dust and under ordinary turnover, as the [previous post](/blog/lp-vault-last-one-out/) describes. Before we redesigned it, we read how production prediction markets and DeFi protocols handle the same problems. Code links below are pinned to commits.

We tracked five problems:

- **P1.** A dust refill inflates units.
- **P2.** The per-unit index rounds a sale to 0.
- **P3.** The remainder goes to whoever exits last.
- **P4.** A ratio rule closes healthy baskets.
- **P5.** A deposit made for someone else changes the receiver's state.

## The FPMM family: Polymarket's AMM era, Limitless and Omen

Every production fixed product market maker (FPMM) we found runs the 2020 Gnosis code unchanged. A token-level diff of the verified source found 0 differences for Polymarket's Polygon AMM ([Sourcify](https://sourcify.dev/server/v2/contract/137/0x0b8a853ad2e8984a429f36dabc75f0cbdd5534f8?fields=sources)) and for Limitless's live AMM on Base ([Sourcify](https://sourcify.dev/server/v2/contract/8453/0x2adcfe87176c0e4437a7ccd6a806cf19147f9ce3?fields=sources)). Omen and Presagio use the same interface, but their bytecode identity is not verified. None of these deployments added share caps, dust guards or extra precision.

Three properties keep the FPMM clear of P1, P2 and P4.

**Mints are priced against the largest balance.** A later funder gets `addedFunds * totalSupply / poolWeight` shares, where `poolWeight = max(poolBalances)`. The pool keeps `addedFunds * balance_i / poolWeight` of each outcome and sends the rest back to the funder ([L156-L171](https://github.com/gnosis/conditional-tokens-market-makers/blob/6814c0247c745680bb13298d4f0dd7f5b574d0db/contracts/FixedProductMarketMaker.sol#L156-L171)). A dust balance on one side cannot inflate shares.

**A side never reaches 0 while shares exist.** A buy must leave a positive balance ([L279-L281](https://github.com/gnosis/conditional-tokens-market-makers/blob/6814c0247c745680bb13298d4f0dd7f5b574d0db/contracts/FixedProductMarketMaker.sol#L279-L281)), and a partial burn leaves at least 1 ([L217](https://github.com/gnosis/conditional-tokens-market-makers/blob/6814c0247c745680bb13298d4f0dd7f5b574d0db/contracts/FixedProductMarketMaker.sol#L217-L217)). We derived this from the code; it was not tested on-chain.

**Fees use no per-unit index.** A holder's entitlement is `feePoolWeight * balance / totalSupply - withdrawnFees[holder]` ([L105-L122](https://github.com/gnosis/conditional-tokens-market-makers/blob/6814c0247c745680bb13298d4f0dd7f5b574d0db/contracts/FixedProductMarketMaker.sol#L105-L122)). The formula multiplies first and divides second, so it needs no scale constant, and a claim loses at most 1 wei.

Our integer model of these lines agreed. With a supply of 4e30, 1,000 fees of 1 wei left 999 wei claimable. Exit order changed payouts by at most 1 wei. 20 rounds of drain-to-dust and refill grew the supply from 1e18 to 1.002e18. 20 rounds of buy-half and refill kept supply over max balance at 0.21.

The underlying reason is structural. An FPMM LP share is a claim on a basket of all outcomes. Buy proceeds are split into complete sets and stay in the pool. Only the fee leaves, through the fee ledger ([L312-L314](https://github.com/gnosis/conditional-tokens-market-makers/blob/6814c0247c745680bb13298d4f0dd7f5b574d0db/contracts/FixedProductMarketMaker.sol#L312-L314)). Our per-side vault paid proceeds out through the index, so after a sell-down a unit became a claim on dust. The FPMM's answer depends on holding every outcome, and a per-side vault holds only one.

### The fee ledger bug (Omen #1593)

The FPMM fee ledger has a known bug that can block exits. Floor rounding on mint can leave `withdrawnFees` above the holder's entitlement. Then `withdrawFees` reverts on a SafeMath underflow, and so do `removeFunding` and transfers ([L115-L116](https://github.com/gnosis/conditional-tokens-market-makers/blob/6814c0247c745680bb13298d4f0dd7f5b574d0db/contracts/FixedProductMarketMaker.sol#L115-L116)).

A minimal sequence in our model shows it: `mint A 8; fee 10; mint A 3; mint B 11; mint A 19` leaves `pending(B) = -1`. In a fuzz of the model with 4 LPs, 40 operations and 1e18-scale amounts, 21% of runs left some LP unable to exit. That percentage comes from an integer model, not from on-chain runs. The bug was reported to Omen as [#1593](https://github.com/protofire/omen-exchange/issues/1593) in 2021 and is still open.

Polkamarkets and Myriad re-implement the same ledger in `PredictionMarketV3_4` and clamp the claim: `if (claimed > rawAmount) return 0` ([L1214-L1223](https://github.com/Polkamarkets/polkamarkets-js/blob/6148a8a6ac7b7d8e91b8ab1bf1430f27732ecea8/contracts/PredictionMarketV3_4.sol#L1214-L1223)). If we ever adopt this ledger, we will adopt the clamp with it.

## Azuro, Zeitgeist and Overtime: no units to inflate

None of these three systems mints units as `amount * totalUnits / balance` against one side that can run dry. P1, P2 and P4 do not appear in their designs.

**Azuro V2 stores absolute amounts in a tree.** Each deposit becomes one leaf of a segment tree, and the LP gets an ERC-721 for it. Nodes store absolute collateral amounts, not shares ([LiquidityTree.sol L10-L13](https://github.com/Azuro-protocol/Azuro-v2-public/blob/dea1cc2d3fb53c19795b3925fc8ffd657e13ef65/contracts/utils/LiquidityTree.sol#L10-L13)). A push splits a parent amount between its children as `left = floor(amount * lAmount / (lAmount + rAmount))` and `right = amount - left` ([L191-L222](https://github.com/Azuro-protocol/Azuro-v2-public/blob/dea1cc2d3fb53c19795b3925fc8ffd657e13ef65/contracts/utils/LiquidityTree.sol#L191-L222)). Every split conserves the parent total exactly, so no remainder is handed to the last withdrawer. Profit from a market goes only to leaves that existed when the market was created (`lastDepositId`), while losses come off all current leaves ([LP.sol L470-L510](https://github.com/Azuro-protocol/Azuro-v2-public/blob/dea1cc2d3fb53c19795b3925fc8ffd657e13ef65/contracts/LP.sol#L470-L510)).

**Zeitgeist shares are a fraction of the whole reserve.** In neo-swaps, a share is `stake / total_shares` of every outcome reserve, and trade proceeds stay in the pool. A tree tracks only swap fees, and at each split the right child gets the exact remainder ([liquidity_tree.rs L269-L316](https://github.com/zeitgeistpm/zeitgeist/blob/39ad8d60aa2f7af0a465d58c5e87dcc509602df5/zrml/neo-swaps/src/liquidity_tree/types/liquidity_tree.rs#L269-L316)). Joins round up what the LP pays and exits round down what the LP gets, so dust accrues to the pool ([lib.rs L1066-L1080](https://github.com/zeitgeistpm/zeitgeist/blob/39ad8d60aa2f7af0a465d58c5e87dcc509602df5/zrml/neo-swaps/src/lib.rs#L1066-L1080)). When the last share exits, the leftover balances are burned and the pool is deleted ([L1142-L1162](https://github.com/zeitgeistpm/zeitgeist/blob/39ad8d60aa2f7af0a465d58c5e87dcc509602df5/zrml/neo-swaps/src/lib.rs#L1142-L1162)). A new LP must bring at least 1.39098411% of total shares ([L113-L115](https://github.com/zeitgeistpm/zeitgeist/blob/39ad8d60aa2f7af0a465d58c5e87dcc509602df5/zrml/neo-swaps/src/lib.rs#L113-L115)), and a pool holds at most 1023 LPs.

**Overtime resets balances every round.** Rounds are weekly, and deposits always enter the next round ([TIP-99](https://github.com/thales-markets/overtime-improvement-proposals/blob/12ddfa06823988d0fa92273884ac1e85fd7a9412/OIPs/TIP-99.md)). At round close, one ratio `profitAndLossPerRound = currentBalance * 1e18 / allocation` applies to every LP ([L305-L336](https://github.com/topsmart0201/Thales-markets-contract/blob/8602241a78891cff2602095076b89c25e840ac38/contracts/SportMarkets/LiquidityPool/SportAMMLiquidityPool.sol#L305-L336)), and each LP gets the floor of `balance * pnl / 1e18` ([L340-L381](https://github.com/topsmart0201/Thales-markets-contract/blob/8602241a78891cff2602095076b89c25e840ac38/contracts/SportMarkets/LiquidityPool/SportAMMLiquidityPool.sol#L340-L381)). The floor dust stays in the old round's pool and rolls into the next round's allocation, owned by no one ([L385-L422](https://github.com/topsmart0201/Thales-markets-contract/blob/8602241a78891cff2602095076b89c25e840ac38/contracts/SportMarkets/LiquidityPool/SportAMMLiquidityPool.sol#L385-L422)). Payouts therefore do not depend on processing order. We read the v1 pool from a public third-party copy, because the official repository is no longer public. Overtime has since ended public LP: [OIP-265](https://github.com/thales-markets/overtime-improvement-proposals/blob/12ddfa06823988d0fa92273884ac1e85fd7a9412/OIPs/OIP-265.md) is still marked "Draft", but the [docs](https://docs.overtime.io/learn-about-overtime/overtime-amm-and-liquidity-mechanics) say it passed and that the treasury is now the sole LP.

For P5, none of the three lets a third party change another LP's position or timers. Azuro mints to `msg.sender` and keeps one timer per deposit. Its only third-party write, `donateLiquidity`, can only add value ([L284-L292](https://github.com/Azuro-protocol/Azuro-v2-public/blob/dea1cc2d3fb53c19795b3925fc8ffd657e13ef65/contracts/LP.sol#L284-L292)).

## Polymarket and Limitless today: order books with off-chain rewards

Polymarket and Limitless now run central limit order books (CLOBs), and the order books have no LP vault. Both reward liquidity off-chain.

- Polymarket's [Liquidity Rewards](https://docs.polymarket.com/programs/liquidity-rewards.md) count resting orders inside a maximum spread and above a minimum size. The book is sampled once per minute at a random offset. Each order scores `((v-s)/v)^2 * size`, where `v` is the maximum spread and `s` is the order's spread. Two-sided quoting takes `min(Q_one, Q_two)`. One-sided quotes score at 1/3, and only when the midpoint is in [0.10, 0.90]. Scores are normalized per sample and per day, then multiplied by the market's daily budget. Rewards are paid daily, and payouts under $1 are not paid.
- Polymarket's [Maker Rebates](https://docs.polymarket.com/programs/maker-rebates.md) return 0 to 15% of the taker fees from a maker's fills, by 30-day volume tier, paid daily.
- In the AMM era, Polymarket also paid LP incentives off-chain. It computed each LP's share of pool value at sampled blocks from the subgraph ([fpmm.ts L19-L42](https://github.com/Polymarket/polymarket-liq-mining/blob/57d2271285e1421a40cd1bd21a1c6a6beb268e05/snapshots/src/fpmm.ts#L19-L42)) and paid through an owner-set Merkle root ([MerkleDistributor.sol L43-L105](https://github.com/Polymarket/polymarket-liq-mining/blob/57d2271285e1421a40cd1bd21a1c6a6beb268e05/merkle-distributor/contracts/MerkleDistributor.sol#L43-L105)).
- Limitless uses the same scheme. One-sided quotes score only between 5% and 95% ([LP Rewards](https://docs.limitless.exchange/user-guide/lp-rewards.md)). Its sampling details are not verified.

## The DeFi consensus

We also read share and reward accounting across DeFi: ERC-4626 vaults, reward accumulators, and audit findings that match P1 to P5.

### Make the index scale at least the largest supply

An index whose scale is at least the largest possible unit supply moves on any payout of 1 base unit or more. Uniswap v3 follows this rule. Pool `liquidity` is a uint128, and the fee index uses Q128 = $2^{128}$ ([FixedPoint128.sol L7](https://github.com/Uniswap/v3-core/blob/5ea68a77cb541c6b3812df783be71ba8c081e25f/contracts/libraries/FixedPoint128.sol#L7), [UniswapV3Pool.sol L688-L690](https://github.com/Uniswap/v3-core/blob/5ea68a77cb541c6b3812df783be71ba8c081e25f/contracts/UniswapV3Pool.sol#L688-L690)). By our derivation, `fee * 2^128 / L >= fee` whenever `L < 2^128`, so no fee is lost to index precision. UniStaker uses 1e36 ([L137-L139](https://github.com/uniswapfoundation/UniStaker/blob/887d7dc0c1db3f17227d13af4d8a791a66912d42/src/UniStaker.sol#L137-L139)).

MasterChef (1e12) and Synthetix (1e18) do not follow the rule. Their increment is 0 whenever `reward * scale < supply`, which is our P2. It has caused real findings. In Sherlock's 2025 review of Symm.io staking (H-1, [#575](https://github.com/sherlock-audit/2025-03-symm-io-stacking-judging/issues/575)), with 1,000,000e18 staked, one block of USDC added `4000*1e18/1e24 = 0` to the index. Anyone could update every block and stop all USDC rewards.

### Round in the pool's favor

Shares issued and assets paid out round down. Shares burned and assets required round up ([ERC-4626 L599-L605](https://github.com/ethereum/ERCs/blob/5e3b94f9487900962002d7daa7b3310e799a78e3/ERCS/erc-4626.md#L599-L605)).

### Never give the remainder to the last holder

There are three accepted homes for a rounding remainder:

1. Leave it in the pool, unowned, as Uniswap v3, MasterChef and Synthetix do.
2. Carry it into the next index update, as Liquity v1 does, or keep it on the user's scaled balance, as UniStaker does.
3. Send it to a protocol bucket, as the upstream z-fi/pm rebalance budget does.

With any of the three, a holder's payout is `units * (index_now - index_snapshot)`, so by our derivation it cannot depend on exit order. Audits show what happens otherwise. In Wildcat H-01 ([#64](https://github.com/code-423n4/2024-08-wildcat-findings/issues/64)), rounding let earlier users take more, and the last user's withdrawal failed. In LoopFi M-19 ([#186](https://github.com/code-423n4/2024-07-loopfi-findings/issues/186)), shares redeemed 1:1, so after a loss the last user to withdraw took the whole loss.

Our later check of Liquity found a limit on option 2. Carrying the error is only correct when the total stays the same between updates, and Liquity removed it in v2. The [Liquity post](/blog/liquity-stability-pool-check/) has the details.

### Do not mint against an empty pool

When assets reach 0 while shares exist, there are two accepted answers.

- **Block deposits.** solmate reverts on a zero denominator ([FixedPointMathLib.sol L36-L44](https://github.com/transmissions11/solmate/blob/89365b880c4f3c786bdd453d4b8e8fe410344a69/src/utils/FixedPointMathLib.sol#L36-L44)), Yearn V3 asserts "cannot mint zero" ([L683-L684](https://github.com/yearn/yearn-vaults-v3/blob/f449264ff4f8bebe9a6bf72e43095304fdf101b8/contracts/VaultV3.vy#L683-L684)), and upstream z-fi/pm reverts with `VaultDepleted`.
- **Make the state unreachable.** Uniswap v2 requires `amountOut < reserve` ([L162](https://github.com/Uniswap/v2-core/blob/6a9e7c97860676e0992f22a49665760444c1cdf5/contracts/UniswapV2Pair.sol#L162)), and Liquity keeps a minimum in its Stability Pool.

OpenZeppelin and Morpho virtual shares allow minting against an empty vault. Morpho's audit shows where that ends. In Cantina's managed review, finding 3.1.4 (High), repeated borrows for 0 assets inflated `totalBorrowShares` until a normal borrow reverted with "max uint128 exceeded" ([PDF](https://github.com/morpho-org/morpho-blue/blob/a4e7e59d1260200a3e40ada6de1a4414d151ac25/audits/2023-11-13-morpho-blue-cantina-managed-review.pdf)). That is the same failure as upstream's `VaultSharesOverflow`. Liquity v1 used epochs to wipe a fully drained pool and later replaced them with a floor.

A minimum should be enforced in code, once, at a level the pool can never go below. Uniswap v2 burns 1000 units at the first mint. Liquity keeps a floor of 1e18 that sales and withdrawals cannot cross. A "supply must be 0 or at least MIN" check on every withdrawal is a known griefing vector (LoopFi M-10, [#228](https://github.com/code-423n4/2024-07-loopfi-findings/issues/228); Ethena M-04, [#88](https://github.com/code-423n4/2023-10-ethena-findings/issues/88)).

### Let deposits credit only the caller

Three audit findings rated High came from deposits made on behalf of someone else:

- **QuickSwap H-01** ([#70](https://github.com/code-423n4/2022-09-quickswap-findings/issues/70)). `mint(recipient)` sets the recipient's `lastLiquidityAddTimestamp`. Dust mints for a victim keep them in the liquidity cooldown indefinitely. The judge kept High: "leads to locking of funds".
- **Munchables H-01** ([#165](https://github.com/code-423n4/2024-05-munchables-findings/issues/165)). `lockOnBehalf`, even with quantity 0, resets the receiver's `unlockTime`.
- **Velocimeter H-1** ([#20](https://github.com/sherlock-audit/2024-06-velocimeter-judging/issues/20)). `exerciseLp` deposits with a lock for a recipient, and an attacker extends the victim's lock for 3 wei. Sherlock says it was fixed in Velocimeter/v4-contracts PR #9. That is not verified: the PR link returned 404.

Our reading of the three fixes: a deposit made for someone else must not touch the receiver's cooldown or claim state, or it must not be allowed. Liquity's Stability Pool, the FPMM and Azuro all credit only the caller.

## The comparison table

| Problem | Upstream z-fi/pm | FPMM (Polymarket AMM era, Limitless, Omen) | Azuro / Zeitgeist / Overtime | Liquity Stability Pool | Consensus |
| --- | --- | --- | --- | --- | --- |
| Units inflate (dust, turnover) | Caps units at uint112; reverts `VaultSharesOverflow` (dust: round 4; half turnover: round 89) | Impossible: a side never reaches 0, and a mint is priced against the largest balance | Impossible: absolute amounts (Azuro tree), rounds (Overtime), whole-reserve shares (Zeitgeist) | No units: running product P per deposit; rescale by 1e9 when P gets small | Do not re-mint units against a shrinking side |
| Index precision | 1e18; a whole sale rounds to 0 after 60 half-turnover rounds | No per-unit index | No index | v2: P at 1e36, floors everything toward the pool, no carry (v1 carried errors; removed after over-claim bugs) | Scale >= max supply (Uniswap v3 Q128), carry the error |
| Remainder | To the rebalance budget | Stays in the pool | Exact split down the tree; dust rolls into the next round | Carried forward | Never to the last holder |
| Empty side | Blocks deposits (`VaultDepleted`) | Unreachable | No baskets | Floor of 1 BOLD; epochs removed | Floor or block; never close on a ratio |
| Deposit for someone else | Weighted cooldown; third party can extend it | `msg.sender` only | `msg.sender` only; timer per deposit | `msg.sender` only | Must not touch the receiver's state (3 Highs: QuickSwap, Munchables, Velocimeter) |

Two cells need a caveat from our later Liquity check. "Carried forward" describes Liquity v1. In v2 the rounding dust stays in the pool, owned by nobody. "Carry the error" is only sound when the total stays the same between updates, which is why Liquity removed it in v2.

## What we took from this

We recommended the Liquity product-sum model for each side of our vault:

- Each LP stores a deposit `d` and snapshots of `P`, `S` and the scale.
- A sale multiplies `P` by `(1 - sold/total)` and adds `P * proceeds / total` to `S[scale]`.
- A deposit snapshots the current values and never changes anyone else's state.
- `P` is rescaled by 1e9 when it gets small.
- A minimum inventory floor keeps a side from emptying while it has depositors.
- Payouts are `d * deltaS / P_snapshot`, so they do not depend on exit order.
- Deposits credit only the caller.
- Basket closing goes away.

The [next post](/blog/liquity-stability-pool-check/) checks that model before we adopt it.

### Update (2026-12-14): where the recommendations stand

We compared the December 11 recommendations with the [vault on Onyx](https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/v2/router). Two separate questions matter for liquidity providers: how much inventory survives a sale, and when the owner can collect its value.

- **Deposit, snapshots and a running product and sum.** Adopted. Deposits are recorded in units of 10^-36 share, so settling never cuts them to whole shares.
- **Rescaling `P` by 1e9.** Adopted, with the check that `P > 0` after the rescale.
- **A minimum inventory floor.** The vault reserves one raw share unit against sales. The floor does not reduce what an owner may withdraw once the deposit cooldown expires.
- **Payouts independent of exit order.** A withdrawal changes neither `P` nor `S`, and a claim changes nothing but the collateral already earned.
- **Deposits credit only the caller.** Adopted in part. A deposit for another account is allowed only while the receiver holds nothing in the vault: no deposit, no unclaimed collateral and no share-time that can still earn a reward.
- **Closing the market.** Settlement leaves the two inventories separate. A provider who still owns shares can withdraw them after the cooldown, even after finalization.

The survey's reward programs also bear on the current vault. Polymarket samples its book once per minute and pays liquidity rewards off-chain, as described above. The vault instead measures each deposit's share-time exactly between state changes, on-chain, and fixes each side's allocation at the close. A provider collects the [funded reward](/blog/what-a-vault-claim-pays/) through a claim. Azuro gives a market's profit only to liquidity that was present when the market was created. Similarly, a deposit in the vault earns nothing for the time before it arrived.

## Not verified

- Omen's Gnosis-chain implementation `0x907e5e6e…bec52`. The selectors match, but the source is not on Sourcify, so byte identity with Gnosis was not checked.
- When Polymarket stopped creating FPMM markets.
- Any audit of Polkamarkets/Myriad V3_4 or of Limitless's AMM deployment.
- Limitless's reward sampling details.
- Audit reports for Zeitgeist neo-swaps. We found none.
- Overtime's v2 LP contracts. The Thales code cited above is v1, read from a third-party copy.
- The Velocimeter fix in Velocimeter/v4-contracts PR #9.
