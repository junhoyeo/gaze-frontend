# Gaze: Gnome Tavern BUIDL draft

This is the English text for the Gaze BUIDL on DoraHacks (https://dorahacks.io/hackathon/gnome-tavern). It is a draft: fill every `{{...}}` placeholder before pasting, and paste nothing that is not yet live. The form rules and limits are in [hackathon-notes.md](hackathon-notes.md), and the order of work is in [checklist.md](checklist.md).

Onyx release: private protocol commit `81a2943`, also present unchanged under `p/` and `r/` in `01dc3ad`. The public URL below is the planned filtered repository. Check it while logged out before submission. Do not link the private protocol or frontend repository.

## Before pasting

- Replace `{{DEMO_VIDEO_URL}}` with the verified YouTube link in both Links and Details. Add the logo and screenshots through the form. Label practice screenshots as simulated; include an Onyx market screenshot separately.
- Confirm the owner fields, including `{{TEAM_DESCRIPTION}}`, and the public code URL. Do not commit private contact or identity data here.
- The Onyx package paths and transaction hashes below were checked against `onyx-1`. The production deployment excludes the test-only `mpt/proofs` library. The mainnet instructions at the end do not belong in the initial submission.

## Form fields

### Name

Gaze

### Logo

https://gazeprotocol.org/landing/gaze-logo.png (1000 x 1000 PNG; `public/landing/gaze-logo.png` in this repository)

### Vision (at most 256 characters)

Trade GNOT-backed YES and NO shares on Gno.land. For markets tied to Ethereum or Polygon, Gaze can verify the outcome from a storage proof against a registered block header.

### Short description

Gaze is a prediction market protocol written in Gno for Gno.land. It ports the z-fi/pm prediction market contracts and the ZAMM AMM, so anyone can open a market on a yes-or-no question, trade its GNOT-backed shares through an AMM, a liquidity vault and two order books, and claim after resolution. Gaze adds a cross-chain state oracle: a realm verifies Merkle Patricia Trie proofs of Ethereum or Polygon storage against registered block headers and settles markets on the verified value, with no report at settlement time.

### Links

The form requires a GitHub link and a demo video link.

- https://github.com/junhoyeo/gaze
- {{DEMO_VIDEO_URL}}
- https://gazeprotocol.org

### Tech tags

Pick from the form's list. Suggested: Gno, Go, DeFi, Smart Contracts. If the list allows free tags: prediction markets, oracle, Ethereum, Polygon.

### Team description

{{TEAM_DESCRIPTION}} (owner to write; at most 3,000 characters)

### Organizer questions

| ID | Question | Draft answer |
| --- | --- | --- |
| 1 | Gno.land testnet deployment link (gnoweb URL of your realm or app) | https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/router |
| 2 | Realm or package path | gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/router |
| 4 | New project, or started before Gnome Tavern? | New project. The first commit of the repository is dated December 11, 2026 (UTC+9), after Gnome Tavern opened on November 23. During the program Gaze ported the z-fi/pm contracts and the ZAMM AMM to Gno and added the cross-chain state oracle, the Merkle Patricia Trie proof verifier and the two-block price average. (Owner: confirm that no earlier work exists elsewhere.) |
| 5 | Wallet address for prize payout (optional) | Owner |
| 6 | How did you hear about Gnome Tavern? (optional) | Owner |
| 7 | Country of residence | Owner |
| 8 | Contact for prize verification | Owner |
| 9 | Can one team member complete KYC before payout? | Owner |

### Details

Paste the Markdown inside this block (limit: 30,000 characters). Review the rendered links and screenshots before submitting.

````markdown
Testnet deployment link: https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/router
Testnet realm path: gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/router

# Gaze

Gaze is a prediction market protocol written in Gno. Anyone can open a market on a yes-or-no question, trade shares backed by GNOT, and claim the winning side after resolution. For questions about the state of another blockchain, a Gno realm can check the answer against a registered Ethereum or Polygon block header.

## Try the deployment

The [Onyx router](https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/router) routes orders. The [market realm](https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/pamm) holds collateral. All ten realms and seven production libraries passed [GPAS](https://gpas.onyx.testnets.gno.land/?path=gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/router) and are live on `onyx-1`.

The [demo video]({{DEMO_VIDEO_URL}}) shows two different environments. [Practice](https://gazeprotocol.org/app/) uses a simulated 1,000 GNOT balance stored in the browser. The Onyx portion shows actual testnet transactions through `gnokey`. The separate Live wallet interface requires compatible protocol views that are not part of this deployment.

**The testnet market:** Will Gaze be live on Gno.land mainnet by 2026-12-18 10:00 KST?

- At block 1,884,536, the deployer created the market and seeded its pool with 20 testnet GNOT. Transaction: `q+15t25u5j5dzqcxRPq9V0LvTwgI7u1kWCLc7tq8eTc=`.
- At block 1,884,541, the deployer bought 3.805776 YES shares for 2 testnet GNOT through the [AMM](https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/amm). Transaction: `2v4siojoOW5B/U9vJZOp09pTXJZIIIjcsNFtHx8aGZU=`. After the buy, the market held 22 GNOT of collateral.
- This example uses the deployer as its resolver. It demonstrates trading, not proof-based resolution. The market ID is `1a0eb0a1dd2abf0b4c4dd97f561935981ac9e079b22907bb10c5596a89b486a0`.

You can read the same state without a wallet:

```sh
GAZE=gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze
RPC=https://rpc.onyx.testnets.gno.land:443
gnokey query vm/qrender -data "$GAZE/pamm:" -remote "$RPC"
gnokey query vm/qrender -data "$GAZE/amm:" -remote "$RPC"
```

The [README](https://github.com/junhoyeo/gaze#deployment) shows how to open and trade a market with a funded testnet key. Simulate the buy with `-simulate only` and set a minimum share amount before sending it.

## What Gaze adds

Gaze ports the nine Solidity contracts of [z-fi/pm](https://github.com/z-fi/pm) and the [ZAMM](https://github.com/zammdefi/ZAMM) constant product AMM to Gno. The original resolver can read another EVM contract with `staticcall`. A Gno realm cannot make that call. We built a cross-chain state oracle, a Merkle Patricia Trie verifier in Gno and a two-block price average to let a market settle from a specific value on another chain.

1. A market specifies the source chain, contract, storage slot and block to check.
2. Registered relayers sign a block header with Ed25519. The [state oracle](https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/stateoracle) can require multiple distinct signatures. A single registered header can serve many markets.
3. Anyone can submit the proof for the storage slot. The [verifier](https://onyx.testnets.gno.land/p/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/mpt) checks the account and storage proofs against the registered state root. It distinguishes a valid proof of absence from an invalid proof.
4. The [resolver](https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/resolver) evaluates the market condition. It can use a single slot, a time-weighted price from two blocks or a ConditionalTokens payout on Polygon. Questions without provable chain state can use signed reports with a dispute window.

The trust boundary is the header. Gaze checks proofs against a registered root; it does not verify the other chain's consensus. Proof settlement has no dispute window. It needs registered relayers, a header and a proof. The separate [local demo](https://github.com/junhoyeo/gaze/blob/main/docs/DEMO.md) walks through proof verification and settlement. The [oracle specification](https://github.com/junhoyeo/gaze/blob/main/docs/STATE-ORACLE-SPEC.md) explains the assumptions.

## How trading works

Each unit of locked collateral mints one YES and one NO share. Holders can merge a pair back into collateral. The [share ledger](https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/shares) tracks positions. Before resolution, the router can draw on vault inventory, use the AMM or mint a fresh pair. A vault sale requires 30 minutes of two-sided pool history. The [pooled order book](https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/orderbook) trades fixed price levels, and [limit orders](https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/pmrouter) use escrow. Separate realms handle [parimutuel markets](https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/pm) and [numeric metrics](https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/gaspm).

## Code and evidence

- [Source and tests](https://github.com/junhoyeo/gaze): 662 test functions across 17 packages. The recorded proof fixtures stay in the repository, outside the production upload.
- [Wallet messages](https://github.com/junhoyeo/gaze/blob/main/docs/WALLET-MESSAGES.md) and [proof messages](https://github.com/junhoyeo/gaze/blob/main/docs/PROOF-MESSAGES.md) describe the native calls. A local node run checked 273 conditions, including rollback after failed payments.
- [Research](https://gazeprotocol.org/blog/) covers trading, settlement, and vault accounting. No independent audit is claimed.
- Gaze is licensed under AGPL-3.0-or-later. The [upstream MIT notices](https://github.com/junhoyeo/gaze/blob/main/THIRD-PARTY-NOTICES.md) credit z-fi/pm (2026 zOrg) and ZAMM (2025 z0r0z). Each published package containing derived code includes its own notice.

## Mainnet plan

We plan to publish the same 17 production packages under the same address on Gno.land mainnet (`gnoland-1`). Mainnet deployment is pending. The Onyx links above are for the testnet only.
````

## Step 3: mainnet lines

Only after the mainnet packages are enabled and the links work, add the two lines below at the top of Details, **above** the Onyx links. Save before December 18, 2026 at 01:00 UTC (10:00 KST). Verify the actual mainnet path before pasting.

```text
Mainnet deployment link: https://gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/router
Mainnet realm or package path: gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/router
```

Replace the mainnet plan with verified deployment details. Retain the Onyx labels on the testnet example and transaction hashes.
