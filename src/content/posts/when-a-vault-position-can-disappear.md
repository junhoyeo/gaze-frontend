---
title: "When a vault position can disappear"
description: "Nine providers deposited in each market. Six collected everything. Why the router kept three records, how their owners returned after 400 simulated days, and what still grows after everyone leaves."
pubDate: 2026-12-14
order: 6
---

A provider takes back every share on Tuesday. The market closes on Friday. On Wednesday someone adds to the incentive budget. Should the provider who left on Tuesday get anything?

In Gaze the answer depends on how many shares the provider supplied and for how long. Those share-seconds already happened. The provider can earn a share of a budget that did not exist when they withdrew. Deleting the position on Tuesday would erase that claim.

Now suppose the owner has collected the shares, the sale proceeds and the incentive. Keeping that record forever costs space and pays nobody. We let the owner's final collection remove it, then ran the same market histories with and without that change and compared what every account held.

## What a zero balance can mean

The [vault rules](/blog/vault-offers-and-share-time/) keep YES and NO deposits separate. A single account record holds the owner's interests in both. A screen showing zero whole shares on one side does not tell us whether the account is finished.

| What remains | Why the record stays |
| --- | --- |
| A fraction of a deposited share | A whole-share display rounds it away. The vault still accounts for it. |
| Proceeds from sales | A withdrawal can put collateral into the amount owed. The owner still has to claim it. |
| Time supplied before a full exit | A later budget payment can reward that time. The final amount depends on the market's actual close. |
| An uncollected share of the incentive budget | The owner has not yet accounted for their share of the pot, even if the payment rounds to zero. |
| A deposit or claim on the other side | Completing YES cannot remove an unfinished NO position. |

That fourth case needs some explanation. Suppose a pot contains one coin and three providers earned equal shares. Each individual reward rounds down to zero. There is still one coin left in the pot. The vault has to distinguish the participants whose portions have been accounted for from those who have not yet settled through a claim or withdrawal. Only after all participants have accounted for their portions can the vault release the remainder to the treasury. The last claimant does not get the extra coin.

This makes two questions useful to a wallet after the close:

- `RewardOf` asks how much incentive the account can still receive on each side.
- `HasUnrealizedReward` asks whether the account still has to settle a share of the incentive on either side. It can return true even when both amounts are zero.

The second answer is available as soon as trading ends. No one has to send a transaction first to freeze the budget. Before the close it returns false, even if the account has accumulated share-time. It does not tell the owner that the withdrawal cooldown has ended. And a zero-paying transaction can still cost a fee.

A list of active positions is useful for finding balances, but it can omit a provider whose only remaining step pays zero. A wallet that remembers where its user deposited can check the new view for those markets.

## The last operation belongs to the owner

At the end of a successful claim or withdrawal, the router checks both sides of the caller's position. If neither has a deposit, pending collateral or remaining participation, the router removes that one record. It does not search the other accounts in the market.

`VaultPositionClosed` records the market, the provider and the two final share-time scores. It does not transfer money. Afterward `ScoreOf` returns zero for that position. An indexer that needs the old scores should keep the event. The lifetime totals for the market do not fall when the record disappears.

The router does not delete anything on a timer. Closing the market does not do it. Finalizing a market does not do it either. In particular, the market can finish settlement with a provider absent, and the provider can still collect afterward.

## Who gets the shares and who gets the money?

Suppose a provider asks the router to send shares to one person and collateral to another. Paying the provider instead would leave the same balance in the router. A test that used one account for all three roles would miss the mistake.

We ran a Gno test with six accounts: the resolver, the provider, the buyer, two recipients and the treasury. The provider deposited 100,000 YES. Here is what happened on the simulated clock:

- **After 30 minutes**, the buyer paid 26,510 ugnot for 50,000 YES from the vault. The resolver closed the market early, resolved it to YES and finalized it. The treasury received nothing. The provider earned the entire 90,000 ugnot incentive budget.
- **Five seconds before the six-hour mark**, the router refused both the withdrawal and the claim. It still owed the provider 50,000 YES and 116,510 ugnot.
- **At six hours**, the provider withdrew the remaining 50,000 YES. Only the first recipient received the shares. The withdrawal accounted for the incentive, so `HasUnrealizedReward` returned false. The provider still had **116,510 ugnot to collect**. A wallet that checked only that flag would have missed the entire payment.
- **In the same block**, the provider claimed the collateral. Only the second recipient received the 116,510 ugnot. The router then removed the record.

As a final check, `TestCollectedPositionFlowWithSeparateAccounts` called `FinalizeMarket` again. It returned zero, and the balances of the router and all six accounts stayed the same.

We advanced the test clock in five-second blocks and modeled incoming payments by crediting the router. We did not measure debits to a paying wallet or transaction fees. The [separate timed run](/blog/vault-offers-and-share-time/) used signed transactions and a single development account.

## Eight markets, 72 positions

We compared two development revisions, `f08a8a4` before removal and `5cc89f9` with it. These were Gno tests, not a production deployment. The test opened eight markets. Each had nine providers, an initial pool seed of 10,000,000 ugnot, an incentive budget of 1,000,003 ugnot and 16 rounds in which a provider replenished the YES side and the vault sold all but one share. We used the same accounts, amounts, descriptions, calls and block times on the earlier code and the version with removal.

We counted stored positions after the close, resolution, a first finalization, six providers finishing collection and a second finalization. Three providers per market still had a reason to come back:

1. One had left a YES deposit in place.
2. Another had withdrawn NO after the close but had not claimed the collateral.
3. The third had withdrawn NO before the close and still had a share of the incentive to settle.

| Closed markets | Positions created | Stored before the change | Stored with removal |
| ---: | ---: | ---: | ---: |
| 1 | 9 | 9 | 3 |
| 2 | 18 | 18 | 6 |
| 4 | 36 | 36 | 12 |
| 8 | 72 | 72 | 24 |

Each position was created once. None was created again. So at eight markets, $72-24=48$ records disappeared when their owners finished. The remaining 24 stayed through another **400 days on the test clock**. Advancing that clock did not remove any of them. We did not run a node for 400 days.

We then brought the three providers back to each market and finalized again. The earlier code still held all 72 records. The version with removal held none.

## Did anyone receive less?

We compared collateral and YES, NO and pool shares for 14 accounts: the nine providers, the buyer, the treasury and three protocol accounts. We did this at two points in the market history and once at the end of a separate activity test. All 42 account comparisons matched between versions.

Here are the totals for the three returning providers across the eight markets, after they collected. The amounts received are in base units and are not investment returns.

| Reason for returning | Collateral received | YES held | NO held |
| --- | ---: | ---: | ---: |
| Deposit still on record | 30,360 | 0 | 8,000 |
| Pending proceeds | 526,280 | 16,000 | 16,000 |
| Incentive after an earlier exit | 710,488 | 24,000 | 24,000 |

The router held no collateral at the end. It did hold four YES shares: the one-share floor in each of the four markets in which YES lost. They have no redemption value. The treasury received 172 ugnot from finalization across the eight markets. Those numbers were the same before and after the change.

## What still grows

Removing the last position does not erase a market. The outcome, share issuers and pool still exist. The history that records how deposits shrink is another source of storage.

Imagine a vault that sells nearly all of one side, then receives another large deposit. A provider who has not returned now owns a small fraction of the shares they deposited. The rest were sold, and the provider is owed the proceeds. Repeating this process makes that fraction smaller still. The vault rescales the running product to preserve precision, keeping separate records of earnings and time for each scale. A position can read a bounded part of this history even while the stored history keeps growing.

In a second test we held the number of markets at one and increased the number of refill rounds. Three provider records remained at the first count in each run.

| Refill rounds | Earnings and time records before the last three collect | Records after they collect | Occupied volatility snapshots |
| ---: | ---: | ---: | ---: |
| 0 | 4 | 4 | 0 |
| 8 | 16 | 4 | 8 |
| 16 | 28 | 4 | 10 |
| 32 | 52 | 4 | 10 |

The last column is a fixed ring of ten slots per pool. Filling a slot does not allocate a new ring. The vault's earnings and time histories, by contrast, can grow while an old deposit remains. After the final exits, each of the two sides has a starting record for each of the two histories, four records in all.

We counted records and occupied slots. We did not measure bytes on disk, storage fees or the cost of migrating a populated deployment. The comparison covers these account histories, not every possible sequence. It also assumes the three providers eventually come back. If an owner never returns, the router keeps the record. There is no date at which someone else gets to decide that a claim no longer matters.

A reader of the [Onyx router](https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/v2/router) can encounter an empty position after a final claim. The `VaultPositionClosed` event preserves the final scores. The empty position alone cannot distinguish that account from one that never deposited. [Reconstructing a position from events](/blog/reconstructing-a-position-from-events/) describes which records a reader needs to make that distinction.
