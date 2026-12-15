---
title: "Multicall ran as the router"
description: "In Gno, a realm that calls its own crossing function becomes its own caller. Our Multicall did that, so a caller with no shares could take tokens the router held for others. The cause, the fix, the tests and a test-harness quirk."
pubDate: 2026-12-12
order: 1
---

> **Update (2026-12-16).** The [Onyx router](https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/v2/router) has no `Multicall` entry point. A wallet can put several native messages in a single transaction when they must all succeed together. [What a wallet sends](/blog/what-a-wallet-sends/#one-transaction-instead-of-a-batch) lists the calls and their receiver rules. The listings and tests below document the retired interface.

Gaze's router has a `Multicall` entry point. It runs a list of typed operations in one transaction: buys, sells, vault deposits and withdrawals, orderbook asks and bids. A review of pull request #1 found that several of these operations did not act for the user who called `Multicall`. They acted for the router itself. A caller who held no shares could deposit, list and sell tokens that the router held for other users. The review rated it P0.

The flaw was older than the pull request. It was already present at `3285cb2`, our first port. The same review found the vault bug in [Why our LP vault paid the last one out](/blog/lp-vault-last-one-out/). The fix is in commits `6ed13ec` and `56d3d8d`.

## How a realm becomes its own caller

Router functions such as `Multicall` and `Sell` take `cur realm` as their first parameter. The call site decides how the call runs:

- `Sell(cross(cur), ...)` makes a crossing call.
- `sellHeld(cur, ...)` passes the current realm along. It does not cross.

Our helper `callerAddr()` reads `unsafe.PreviousRealm()`. When a user calls `Multicall`, `callerAddr()` in the `Multicall` frame is that user.

The trap is a crossing call from a realm into itself. When the router calls its own `Sell(cross(cur), ...)` from inside `Multicall`, the call still runs as a crossing call. Inside `Sell`, `unsafe.PreviousRealm()` is the router realm, not the user who called `Multicall`.

```text
Dave calls Multicall                  callerAddr() in Multicall = Dave
  Multicall calls Sell(cross(cur))    callerAddr() in Sell      = router
    shares.Move(router, router, ...)  from == to: returns silently
    sellHeld(...)                     sells shares the router already holds
```

This is the old `Multicall`, abridged:

```go
		case "sell":
			collateralOut, _ := Sell(cross(cur), op.MarketId, op.BuyYes, op.Amount, op.MinOut, to)
			totalCollateral = math.Add(totalCollateral, collateralOut)
		case "deposit":
			DepositToVault(cross(cur), op.MarketId, op.BuyYes, op.Amount, to)
		case "withdraw":
			WithdrawFromVault(cross(cur), op.MarketId, op.BuyYes, op.Amount, to)
```

And this is the old `Sell`, which read the caller in its own frame:

```go
	caller := callerAddr()
	sellId := marketId
	if !sellYes {
		sellId = pamm.GetMarket(marketId).NoId
	}
	// Pull the position into the router.
	shares.Move(cross(cur), caller, thisAddr(), sellId, sharesIn)
	return sellHeld(cur, marketId, sellYes, sharesIn, minOut, to)
```

Called from `Multicall`, `caller` and `thisAddr()` were both the router. `shares.Move(from, to, ...)` returns silently when `from == to`, so the pull from the caller did nothing and did not abort. `sellHeld` then sold shares that the router already held, which were the vault's inventory. The collateral went to `to`, an address the caller chose.

## Five operations and a refund

The reviewer reproduced the cases below. The fix turns them into tests. In each case, Bob has deposited 100,000 shares into the vault. Dave, who holds no shares, calls `Multicall`. Five operations took shares or a position from the router instead of from Dave:

- **deposit.** `DepositToVault` asked `shares.Move` to move shares from the router to the router, which did nothing. It then credited vault units to `to`. Dave got 100,000 NO vault units without any NO. He then withdrew 100,000 real NO that belonged to Bob.
- **ask.** The orderbook takes the listed shares from the router. Dave listed 100,000 of the vault's NO as his own ask and withdrew them in the same block. The router's NO balance went to 0, while the vault still booked 100,000 for Bob.
- **sell.** As shown above, Dave sold router NO that he never held, for 24,593 collateral.
- **sellBid.** As with `ask`, the orderbook took the shares from the router. We did not record what Dave could receive in this case (not verified).
- **withdraw.** `WithdrawFromVault` redeemed the router's own vault position, which was empty. A user's `Multicall` withdrawal always aborted.

The sixth problem was the refund. `Buy` sent collateral that no venue took back to `callerAddr()`. Inside a call from `Multicall`, that was the router, so the refund went to the router instead of the user.

## The fix: read the caller once and pass it down

The fix reads the caller once, in the entry point's own frame. Internal helpers receive the owner or payer as an argument. `Multicall` now calls them with `cur` instead of `cross(cur)`:

```go
func Multicall(cur realm, ops []Op, to address) (*uint256.Uint, *uint256.Uint) {
	caller := callerAddr()
	// ...
		case "sell":
			collateralOut, _ := sellFrom(cur, op.MarketId, op.BuyYes, op.Amount, op.MinOut, caller, to)
		case "deposit":
			depositFrom(cur, op.MarketId, op.BuyYes, op.Amount, caller, to, 0)
		case "withdraw":
			withdrawFor(cur, op.MarketId, op.BuyYes, op.Amount, caller, to, 0)
		// ...
		case "ask":
			pullShares(cur, caller, op.MarketId, op.BuyYes, op.Amount)
			orderbook.DepositShares(cross(cur), op.MarketId, op.BuyYes, op.Amount, op.PriceBps, to)
```

The public entry points keep their signatures. Each one passes `callerAddr()` from its own frame:

```go
func Sell(cur realm, marketId string, sellYes bool, sharesIn, minOut *uint256.Uint, to address) (*uint256.Uint, string) {
	return sellFrom(cur, marketId, sellYes, sharesIn, minOut, callerAddr(), to)
}

// sellFrom pulls a position from the seller and sells it.
func sellFrom(cur realm, marketId string, sellYes bool, sharesIn, minOut *uint256.Uint,
	seller, to address) (*uint256.Uint, string) {
	// ...
	pullShares(cur, seller, marketId, sellYes, sharesIn)
	return sellHeld(cur, marketId, sellYes, sharesIn, minOut, seller, to)
}

// pullShares moves shares of the owner into the router.
func pullShares(cur realm, owner address, marketId string, isYes bool, amount *uint256.Uint) {
	id := marketId
	if !isYes {
		id = pamm.GetMarket(marketId).NoId
	}
	shares.Move(cross(cur), owner, thisAddr(), id, amount)
}
```

`shares.Move` is still a crossing call, because `shares` is another realm. What changed is its `from` argument. It is now the owner that the entry point passed in.

The same pattern covers the other paths:

- `depositFrom`, `withdrawFor`, `buyFor` and `sellFrom` take the owner or payer as a parameter.
- `withdrawFor` checks the withdrawal cooldown of `owner` and redeems the position of `owner`.
- `buyWithCollateral` sends its refund to `payer`, and `sellHeld` returns unmerged shares to `seller`.
- `ask` and `sellBid` first pull the caller's shares into the router, because the orderbook takes shares from the router.
- `BuyWithSweep`, `SellWithSweep` and `MintAndSellOther` also pass the caller to the helpers they share with `Buy` and `Sell`.

The porting notes now state the contract: every operation acts for the caller of `Multicall`.

The fix is two commits. `6ed13ec` passes the share owner and payer to the router's order helpers. `56d3d8d` makes every `Multicall` operation act for the caller, adds the tests below, and documents the contract.

## The tests

The fix adds six tests in `r/gaze/router/multicall_test.gno`: deposit, withdraw, ask, sell, sellBid and the buy refund. All six fail on the old code and pass on the fix.

Four of them follow the same script:

1. Bob deposits 100,000 shares into the vault.
2. Dave, who holds no shares, tries the operation through `Multicall`. It must abort, and Dave must gain nothing.
3. `checkProvider` confirms that the router still holds the 100,000, the vault still books 100,000, and Bob still has 100,000 units.
4. Carol gets her own shares from a split and runs the same operation. It must take her shares.
5. Bob withdraws and must receive his full 100,000.

The deposit test, abridged:

```go
	testing.SetRealm(testing.NewUserRealm(dave()))
	mustAbort(t, "deposit without shares", func() {
		Multicall(cross(cur), []Op{{Kind: "deposit", MarketId: market, Amount: math.I64(100_000)}}, dave())
	})
	_, daveUnits, _ := PositionOf(market, dave())
	eqUint(t, "attacker units", daveUnits, 0)
	eqUint(t, "attacker shares", shares.BalanceOf(dave(), noId), 0)
	checkProvider(t, market, false, 100_000)
```

The withdraw test has no Carol. Instead, Bob's own withdrawal through `Multicall` must abort before the cooldown and succeed after it, and he must get his 100,000 NO back. The buy test has no attacker. A buy that no venue can fill must return all 100,000 collateral to Bob, and the router must keep none of it.

## A quirk in gno test after revive

Our negative tests catch aborts with the test builtin `revive`. A panic that crosses a realm boundary ends the transaction, so `defer` and `recover` cannot catch it.

In `gno test`, after an abort that `revive` caught, the next crossing call in the same test still saw the aborted user as its caller. This lasted until the test called `testing.SetRealm` again. The new tests set the realm before each user's next call. This is a quirk of the test harness. Production code is not affected. Its cause is not verified.

## If you build on Gno

- Do not reuse your realm's public crossing functions by calling them with `cross(cur)` from inside the realm. Inside such a call, `unsafe.PreviousRealm()` is your own realm.
- Read the caller once, in the entry point's own frame. Pass the owner or payer to internal helpers as an argument.
- Check what your transfers do when `from == to`. Our `shares.Move` returned silently, so a pull from the wrong account looked like a success. Assert balances, not only the absence of an abort.
- For each operation in a batch, test a caller who holds nothing. Assert that the caller gains nothing and that other users' positions do not change.
- In `gno test`, call `testing.SetRealm` again after an abort that `revive` caught, before the next crossing call.
