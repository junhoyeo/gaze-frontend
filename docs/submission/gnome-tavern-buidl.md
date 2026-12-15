# Gaze: Gnome Tavern BUIDL draft

This is the English text for the Gaze BUIDL on DoraHacks (https://dorahacks.io/hackathon/gnome-tavern). It is a draft: fill every `{{...}}` placeholder before pasting, and paste nothing that is not yet live. The form rules and limits are in [hackathon-notes.md](hackathon-notes.md), and the order of work is in [checklist.md](checklist.md).

Facts come from the protocol repository [junhoyeo/gazeprotocol](https://github.com/junhoyeo/gazeprotocol) at commit `01acd82` (README and `docs/`), from the deployer namespace branch `chore/onyx-deployer-namespace` for the package paths, and from the live website. Recheck the numbers if the deployed commit differs.

## Placeholders

The expected values come from the `gnomod.toml` files on `chore/onyx-deployer-namespace`, which were not committed when this draft was written. Confirm each value on GPAS and gnoweb after deployment. Mainnet paths are permanent.

| Placeholder | Fill with | Expected value |
| --- | --- | --- |
| `{{ONYX_ROUTER_URL}}` | Onyx gnoweb page of the router realm (form question 1) | `https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/router` |
| `{{ONYX_ROUTER_PATH}}` | Onyx path of the router realm (form question 2) | `gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/router` |
| `{{ONYX_PATH_R}}` | Onyx path prefix of the 10 realms | `gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze` |
| `{{ONYX_PATH_P}}` | Onyx path prefix of the 8 packages | `gno.land/p/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze` |
| `{{ONYX_R}}` | Onyx gnoweb prefix of the realms | `https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze` |
| `{{ONYX_P}}` | Onyx gnoweb prefix of the packages | `https://onyx.testnets.gno.land/p/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze` |
| `{{MAINNET_ROUTER_URL}}` | Mainnet gnoweb page of the router realm | `https://gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/router` |
| `{{MAINNET_ROUTER_PATH}}` | Mainnet path of the router realm | `gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/router` |
| `{{MAINNET_PATH_R}}` | Mainnet path prefix of the realms | `gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze` |
| `{{MAINNET_R}}`, `{{MAINNET_P}}` | Mainnet gnoweb prefixes; at step 3 they replace `{{ONYX_R}}` and `{{ONYX_P}}` in Details | `https://gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze`, `https://gno.land/p/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze` |
| `{{DEMO_VIDEO_URL}}` | YouTube, Vimeo or Loom link, or a direct .mp4 link | None yet |
| `{{TEAM_DESCRIPTION}}` | Owner's description of the team | None yet |

At step 3, once mainnet is live, replace `{{ONYX_R}}` and `{{ONYX_P}}` in Details with `{{MAINNET_R}}` and `{{MAINNET_P}}`, because judges review the mainnet deployment as the final version. Keep the testnet link lines.

## Form fields

### Name

Gaze

### Logo

https://gazeprotocol.org/landing/gaze-logo.png (1000 x 1000 PNG; `public/landing/gaze-logo.png` in this repository)

### Vision (one-line tagline, at most 256 characters; this one has 199)

Predict the future. Verify the past. Prediction markets on Gno.land that settle from storage proofs of Ethereum and Polygon state, and trade before resolution through an AMM, a vault and order books.

### Short description

Gaze is a prediction market protocol written in Gno for Gno.land. It ports the z-fi/pm prediction market contracts and the ZAMM AMM, so anyone can open a market on a yes-or-no question, trade its GNOT-backed shares through an AMM, a liquidity vault and two order books, and claim after resolution. Gaze adds a cross-chain state oracle: a realm verifies Merkle Patricia Trie proofs of Ethereum or Polygon storage against registered block headers and settles markets on the verified value, with no report at settlement time.

### Links

The form requires a GitHub link and a demo video link.

- https://github.com/junhoyeo/gazeprotocol (renamed from junhoyeo/gauge; it opens for judges once the owner makes it public)
- {{DEMO_VIDEO_URL}}
- https://gazeprotocol.org

### Tech tags

Pick from the form's list. Suggested: Gno, Go, DeFi, Smart Contracts. If the list allows free tags: prediction markets, oracle, Ethereum, Polygon.

### Team description

{{TEAM_DESCRIPTION}} (owner to write; at most 3,000 characters)

### Organizer questions

| ID | Question | Draft answer |
| --- | --- | --- |
| 1 | Gno.land testnet deployment link (gnoweb URL of your realm or app) | {{ONYX_ROUTER_URL}} |
| 2 | Realm or package path | {{ONYX_ROUTER_PATH}} |
| 4 | New project, or started before Gnome Tavern? | New project. The first commit of the repository is dated December 11, 2026 (UTC+9), after Gnome Tavern opened on November 23. During the program Gaze ported the z-fi/pm contracts and the ZAMM AMM to Gno and added the cross-chain state oracle, the Merkle Patricia Trie proof verifier and the two-block price average. (Owner: confirm that no earlier work exists elsewhere.) |
| 5 | Wallet address for prize payout (optional) | Owner |
| 6 | How did you hear about Gnome Tavern? (optional) | Owner |
| 7 | Country of residence | Owner |
| 8 | Contact for prize verification | Owner |
| 9 | Can one team member complete KYC before payout? | Owner |

The router realm is the primary link because it is the entry point for trading. All 18 packages are listed in Details.

### Details

Paste the contents of the block below. It is Markdown, 14,524 characters before the placeholders are filled; the limit is 30,000.

````markdown
Testnet deployment link: {{ONYX_ROUTER_URL}}
Testnet realm path: {{ONYX_ROUTER_PATH}}

# Gaze

Predict the future. Verify the past.

Gaze is a prediction market protocol written in Gno for Gno.land. Anyone can open a market on a yes-or-no question with shares backed by GNOT, trade those shares before resolution through an AMM, a liquidity vault and two order books, and settle the market through the resolver it names: an account, a signed report with a dispute window, or a storage proof of Ethereum or Polygon state that the realm verifies itself.

Gaze ports the nine Solidity contracts of [z-fi/pm](https://github.com/z-fi/pm) by z0r0z (Ross Campbell) and the [ZAMM](https://github.com/zammdefi/ZAMM) constant product AMM they depend on, both under the MIT License. On top of the port, Gaze adds a settlement layer that the source does not have: a cross-chain state oracle with a Merkle Patricia Trie proof verifier and a two-block price average.

## Problem

A prediction market is only as reliable as the value it settles on. The source's Solidity resolver reads another contract's state with the EVM's `staticcall`. A Gno realm cannot make that call, and it cannot read another chain. A direct port therefore settles on a signed report, which moves the risk of each market onto its reporters: a reporter that posts a false value settles the market wrongly, and every market pays for its own report.

## Approach

Ethereum, Polygon and other EVM chains commit to their entire state with one 32-byte state root per block. In Gaze, a relayer registers that root once with an Ed25519 signature, and the realm's owner can require a threshold of distinct relayer keys. Anyone can then prove a single storage slot with the trie nodes along its path, and the realm checks the proof against the registered root. A wrong settlement then requires a wrong root in the registry, and one registered header serves every market on that chain and block. Proof settlement has no dispute window. The signed-report path stays available, with a dispute window, for conditions that have no storage slot to prove.

## How it works

**Markets.** A collateralized market in `pamm` mints one YES share and one NO share per unit of collateral. A holder can always merge a YES and NO pair back into collateral, so every share is fully backed, and the winning side claims after resolution. A parimutuel market in `pm` pools collateral and pays the winning side pro rata; when one side is empty it refunds at par. `gaspm` opens markets on a reported numeric metric.

**Trading before resolution.** `router` routes a buy to the vault, the AMM or a fresh mint. The vault keeps each provider's YES and NO inventory and sells only after the pool has 30 minutes of two-sided history, at the highest probability observed for the side bought plus half the spread, capped at par. `amm` holds the constant product pools. `orderbook` runs ask and bid pools at fixed price levels, and `pmrouter` runs escrowed peer-to-peer limit orders.

**Settlement.** `resolver` binds each market to its condition when the market opens. A report market settles on a signed report after its dispute window. A storage market settles on one storage slot at one exact block, an average market on the time-weighted price of a Uniswap V2-style pair between two blocks, and a payout market on the payout that Polymarket's ConditionalTokens contract records on Polygon. `stateoracle` holds the headers, verified slots and averages, and the `mpt` package verifies the proofs.

Realms under `{{ONYX_PATH_R}}`:

- [`router`]({{ONYX_R}}/router): Vault positions and incentives, trade routing across the vault, the AMM and the mint path, quotes and portfolio views.
- [`pamm`]({{ONYX_R}}/pamm): Collateral custody and the lifecycle of collateralized markets: split, merge, buy, sell, resolve and claim.
- [`pm`]({{ONYX_R}}/pm): Parimutuel markets: one pot per market, pro rata payout, refund at par.
- [`amm`]({{ONYX_R}}/amm): Constant product pools, liquidity, swaps, and the price and depth history the vault reads.
- [`orderbook`]({{ONYX_R}}/orderbook): Ask and bid pools at fixed price levels, fills, sweeps and the book views.
- [`pmrouter`]({{ONYX_R}}/pmrouter): Escrowed peer-to-peer limit orders: make, fill, cancel, claim and expiry.
- [`shares`]({{ONYX_R}}/shares): ERC6909-style ledger of every YES, NO and LP share.
- [`resolver`]({{ONYX_R}}/resolver): Market conditions: signed reports with a dispute window, and storage, average and payout markets settled from proofs.
- [`stateoracle`]({{ONYX_R}}/stateoracle): Registry of block headers from other chains, cache of verified storage slots, and recorded price averages.
- [`gaspm`]({{ONYX_R}}/gaspm): Markets on a reported numeric metric, with rolling statistics, ranges and windows.

Packages under `{{ONYX_PATH_P}}`:

- [`math`]({{ONYX_P}}/math): Checked 256-bit arithmetic, mulDiv, square root and decimal parsing.
- [`errors`]({{ONYX_P}}/errors): Shared failure codes; every abort reads `gaze: <CODE> <detail>`.
- [`ledger`]({{ONYX_P}}/ledger): Multi-token ledger data structure and the share id derivation.
- [`amm`]({{ONYX_P}}/amm): Constant product pool engine and swap math.
- [`feehook`]({{ONYX_P}}/feehook): Dynamic fee policy: bootstrap decay, skew, volatility, close window and price impact limit.
- [`router`]({{ONYX_P}}/router): Routing math, including the merge solver and vault quotes.
- [`mpt`]({{ONYX_P}}/mpt): RLP, hex-prefix paths and Merkle Patricia Trie proof verification for `eth_getProof` answers.
- [`mpt/proofs`]({{ONYX_P}}/mpt/proofs): Proofs captured from Ethereum and Polygon nodes, used by the tests.

## What is live

- **Onyx testnet (`onyx-1`):** all 18 packages above, deployed by `g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl`. Primary realm: {{ONYX_ROUTER_URL}}
- **Gno.land mainnet (`gnoland-1`):** the same 18 packages will be deployed with the same key before December 18, 2026 at 01:00 UTC. The links will appear at the top of this page.
- **Website:** [gazeprotocol.org](https://gazeprotocol.org), with research articles at [gazeprotocol.org/blog](https://gazeprotocol.org/blog/).
- **Practice app:** [gazeprotocol.org/app](https://gazeprotocol.org/app/) shows the trading interface with practice money only. It uses example markets with fixed prices and gives each browser 1,000 practice GNOT stored on that device. It has no wallet and does not connect to the realms, so no trade there moves real funds.

## How to use

Set the network once. The examples use the Onyx testnet; get testnet GNOT at [faucet.gno.land](https://faucet.gno.land).

```sh
GAZE={{ONYX_PATH_R}}
CHAIN=onyx-1
RPC=https://rpc.onyx.testnets.gno.land:443
# Mainnet: GAZE={{MAINNET_PATH_R}} CHAIN=gnoland-1 RPC=https://rpc.gno.land:443
```

**Read the state, free and without a key.** Each realm page on gnoweb, such as [`pamm`]({{ONYX_R}}/pamm), shows the same output, its source code, and an Actions tab with a wallet form and a `gnokey` command for each exported function.

```sh
gnokey query vm/qrender -data "$GAZE/pamm:" -remote $RPC         # markets, status, locked collateral, supply
gnokey query vm/qrender -data "$GAZE/router:" -remote $RPC       # vaults and time-weighted prices
gnokey query vm/qrender -data "$GAZE/stateoracle:" -remote $RPC  # headers, verified slots, averages
gnokey query vm/qfuncs -data "$GAZE/router" -remote $RPC         # callable functions and argument types
```

**Open a market, trade it, resolve it and claim.** Every trading call is one MsgCall. A paid call sends exactly the amount it spends.

```sh
ME=g1youraddress     # replace with your address
KEY=yourkey          # replace with your gnokey key name
TX=(-gas-fee 1000000ugnot -gas-wanted 100000000 -broadcast -chainid $CHAIN -remote $RPC)

# 1. Open a market that you resolve yourself, closing in one day, and seed its pool with 1 GNOT.
#    Arguments: description, resolver, close time, can close early, fee tier, seed, LP receiver.
gnokey maketx call -pkgpath $GAZE/router -func BootstrapMarket \
  -args "Will this demo market resolve YES?" -args $ME -args $(( $(date +%s) + 86400 )) \
  -args true -args 30 -args 1000000 -args $ME -send 1000000ugnot "${TX[@]}" $KEY
# The output starts with the market id (the YES share id), then the NO share id.
MARKET=paste-the-market-id

# 2. Buy YES for 0.25 GNOT. The simulation prints the shares the buy delivers;
#    send the real buy with that number as the minimum.
gnokey maketx call -pkgpath $GAZE/router -func Buy -args $MARKET -args true -args 250000 \
  -args 0 -args $ME -send 250000ugnot "${TX[@]}" -simulate only $KEY
MIN=paste-the-share-amount
gnokey maketx call -pkgpath $GAZE/router -func Buy -args $MARKET -args true -args 250000 \
  -args $MIN -args $ME -send 250000ugnot "${TX[@]}" $KEY

# 3. As the resolver, close the market early and resolve it YES.
gnokey maketx call -pkgpath $GAZE/pamm -func CloseMarket -args $MARKET "${TX[@]}" $KEY
gnokey maketx call -pkgpath $GAZE/pamm -func Resolve -args $MARKET -args true "${TX[@]}" $KEY

# 4. Redeem the winning shares for GNOT.
gnokey maketx call -pkgpath $GAZE/pamm -func Claim -args $MARKET -args $ME "${TX[@]}" $KEY
```

Sales (`router.Sell`), merges (`pamm.Merge`), vault deposits, orders and proof settlement are documented in the [README](https://github.com/junhoyeo/gazeprotocol#readme), the [wallet message guide](https://github.com/junhoyeo/gazeprotocol/blob/main/docs/WALLET-MESSAGES.md) and the [proof message guide](https://github.com/junhoyeo/gazeprotocol/blob/main/docs/PROOF-MESSAGES.md).

## Technical highlights

- **Proof verification in Gno.** The `mpt` package decodes RLP in canonical form only, checks the hash of every node it reaches by reference, and returns validity and presence separately, so a valid exclusion proof reads as zero and a tampered proof aborts with the `PROOF` code.
- **Tested against real chain data.** Six captures from public Ethereum and Polygon nodes are checked into the repository, among them a Uniswap V2 USDC/WETH pair at two blocks, a Uniswap V3 pool on Polygon, an absent account and Polymarket ConditionalTokens payouts. The tests verify them offline with the same code a realm runs.
- **End-to-end demo.** `tools/demo_state_oracle.sh` fetches fresh proofs from public nodes, signs the headers with a fresh Ed25519 key, and settles a storage market and two average markets, first in `gno test` and then as transactions on a local gnodev node. In the run recorded on 2026-12-11, the 720-second average was 1456.378436300436851760 USDC per WETH, and the two opposite average markets settled YES and NO.
- **Fits the chain's limits.** On a local node, settling an average market from six proofs took a 30,772-byte transaction and 476,845,952 gas, and a second market on the same range settled from the recorded average for 31,727,141 gas. Onyx and mainnet both allow 1,000,000 bytes per transaction and 3,000,000,000 gas per block.
- **Custody rules.** The market realm's free reserve is zero after every message. A paid entry point requires a send of exactly its amount or spending ceiling and refunds any unused part, so no coins stay behind in a realm. Only the realm that issued a share id can mint or burn it. Views return copies, never pointers into realm storage. A market keeps at most eight fee tiers, so `Resolve` stays within the block gas limit.
- **Wallet-ready messages.** Amounts are `int64` and thresholds are decimal strings, so every trading, liquidity and settlement step is a plain MsgCall, and several of them compose into one atomic transaction.
- **Vault accounting.** The vault follows the product-sum method of "Scalable Reward Distribution with Compounding Stakes" (Liquity, 2020), written from a specification without reference to the Liquity v2 source. `docs/CLEAN-ROOM.md` records the process.
- **Tests.** The repository has 662 test functions in 17 packages, plus node scripts that send real transactions to a local gnodev node to check payment rollback and atomic multi-message transactions.

## Current limits

- The header registry trusts registered relayer keys and does not verify the source chain's consensus. Relayers must wait for finality before they sign. A registered root cannot be replaced, and proofs have no challenge window. A light client, a sync-committee verifier or a zero-knowledge proof can replace the attestation behind the same `HeaderOf` interface, but none is built yet.
- A storage or payout market stays unsettled until its header is registered and someone submits the proof. If that never happens, holders can merge YES and NO pairs back into GNOT, but there is no refund for a single side.
- Payout mirroring works only for Polymarket markets that resolve through ConditionalTokens. Markets created on Polymarket Protocol V2 since November 23, 2026 resolve through a separate oracle and would never settle.
- The vault offers nothing until the pool has 30 minutes of two-sided history, and one short-lived extreme price can keep it expensive or unavailable for up to 30 minutes plus one bucket. The window cannot detect a price that was wrong for its whole duration.
- Paid entry points accept GNOT (`ugnot`) only.
- Six realms record the deploying account as their administrator. On this deployment that account registers relayer keys, sets fee policy, and enables peer-to-peer orders on a market (`pmrouter.Register`).
- The repository records no third-party security audit.

## Mainnet plan

The same 18 packages will be deployed to Gno.land mainnet (`gnoland-1`, https://rpc.gno.land:443) with the key that deployed them on Onyx, before December 18, 2026 at 01:00 UTC. Mainnet package paths are permanent, so the paths stay the ones tested on Onyx. Once the mainnet packages are enabled, their links will be added at the top of this page.

## Links

- Code: https://github.com/junhoyeo/gazeprotocol
- Demo video: {{DEMO_VIDEO_URL}}
- Website: https://gazeprotocol.org
- Research: https://gazeprotocol.org/blog/
- State oracle specification: https://github.com/junhoyeo/gazeprotocol/blob/main/docs/STATE-ORACLE-SPEC.md
- Demo walkthrough and recorded run: https://github.com/junhoyeo/gazeprotocol/blob/main/docs/DEMO.md

## Credit and license

The market design, contract architecture, fee model and test expectations come from z-fi/pm by z0r0z (Ross Campbell), and the AMM core follows ZAMM; both are MIT licensed, and every derived file states this in its header. The state oracle, the trie verifier and the price average are new in Gaze. Gaze is licensed under AGPL-3.0-or-later.
````

## Step 3: mainnet lines

After the mainnet packages are live and enabled, open My BUIDLs, then the Gaze build, then Edit, then Details. Paste these two lines at the very top, above the testnet lines, and save before December 18, 2026 at 01:00 UTC (10:00 KST):

```text
Mainnet deployment link: {{MAINNET_ROUTER_URL}}
Mainnet realm or package path: {{MAINNET_ROUTER_PATH}}
```

Then update the "Gno.land mainnet" line under "What is live" and the realm and package links as described under Placeholders.
