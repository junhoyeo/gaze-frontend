# Gnome Tavern submission checklist

Status as of 2026-12-16 01:30 KST. All times are KST (UTC+9). "Owner" is Junho Yeo. "Agent" is the Prime Agent session that deploys the packages, or a session it assigns. Agents do not log in to DoraHacks, change repository visibility, send funds or submit the build. Sources for the rules are in [hackathon-notes.md](hackathon-notes.md); the text to paste is in [gnome-tavern-buidl.md](gnome-tavern-buidl.md).

The deployer is `g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl`. The same key must deploy on Onyx and on mainnet, because the GNOT batch goes to the address that deployed on testnet.

## 1. By Wed 12/16 10:00: GNOT cutoff (12/16 01:00 UTC)

The second and final GNOT batch goes to builds that pass GPAS and initial screening by this time. Screening reads the submitted build, and the BUIDL form will not submit without a GitHub link and a demo video link, so items 1.9 to 1.12 belong before this cutoff too.

| # | Item | Who | Status | Notes |
| --- | --- | --- | --- | --- |
| 1.1 | Move the 18 packages to `gno.land/{p,r}/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/...` | Agent | In progress | Branch `chore/onyx-deployer-namespace` (worktree `~/gauge-worktrees/onyx-namespace`) had one commit and uncommitted path changes at 01:20. |
| 1.2 | Run `gno test ./...` on that branch with the gno version Onyx runs; record the test count and result | Agent | Not started | Commit `01acd82` declares 662 test functions in 17 packages. Update the BUIDL if the number changes. |
| 1.3 | Fund the deployer on Onyx at https://faucet.gno.land | Owner | Not started | The faucet uses reCAPTCHA and limits each address. At about 01:20, onyx-1 had no account for the deployer. Onyx allows transfers, so another funded testnet key can top it up. |
| 1.4 | Deploy the 18 packages to `onyx-1` (https://rpc.onyx.testnets.gno.land:443) in dependency order, and keep every receipt | Agent | Not started | Record `STORAGE FEE` and `TX HASH` per package. The sum predicts the mainnet deposit. The largest package, `r/gaze/router`, has 568,076 bytes of files including tests; the chain allows 1,000,000 bytes per transaction. |
| 1.5 | Confirm GPAS shows "passed" for all 18 paths | Agent | Not started | `https://gpas.onyx.testnets.gno.land/?path=<exact path>`. GPAS enables passing packages automatically. |
| 1.6 | Open each realm page on Onyx gnoweb and check that it renders | Agent | Not started | `https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/<realm>`; the 8 packages under `/p/`. |
| 1.7 | Run the "How to use" commands of the BUIDL draft once on Onyx, with a key other than the deployer, and fix any argument or gas value that fails | Agent | Decision | Signs testnet transactions and spends testnet GNOT only. The market it leaves gives judges a live entry on the `pamm` page. |
| 1.8 | Update the protocol README for the deployed paths: Onyx links now, mainnet links later, and a short "Use the live deployment" section | Agent | In progress | The README is changed in the namespace worktree. Also fix section 4.4: its base64 query decodes to `gno.land/r/gauge/stateoracle.Render("")`, the old path. |
| 1.9 | Make `junhoyeo/gazeprotocol` public | Owner | Not started | It was private at 01:20. Check the history for secrets and private notes before the switch. The name Gaze meets the naming rule. |
| 1.10 | Record and upload demo video 1 | Owner | Not started | Required by the form. Use YouTube, Vimeo, Loom or a direct .mp4 link that works without logging in. See the outline below. |
| 1.11 | Fill the placeholders in `gnome-tavern-buidl.md` with verified links | Agent | Not started | Needs 1.4 to 1.6 and 1.10. |
| 1.12 | Submit the BUIDL on DoraHacks, with the organizer questions | Owner | Not started | No public build named Gaze existed at about 01:25. Questions 7, 8 and 9 (country, contact, KYC) need the owner. |
| 1.13 | Draft documents and this checklist | Agent | Done | This draft pull request. |

## 2. By Wed 12/16 22:00: second GNOT batch (12/16 13:00 UTC)

| # | Item | Who | Status | Notes |
| --- | --- | --- | --- | --- |
| 2.1 | Check the deployer's mainnet balance | Agent | Not started | `gnokey query bank/balances/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl -remote https://rpc.gno.land:443`. There is no notice by email or on DoraHacks. |
| 2.2 | If no GNOT arrives, or it does not cover the deposit, decide how to fund the mainnet deployment | Owner | Decision | Mainnet has no faucet; transfers are open. From source size alone the deposit is about 68 GNOT (production files) to 180 GNOT (with tests) at 100 ugnot per byte, before gas. `addpkg` uploads the tests too, and stored size can be larger. Use the Onyx receipts from 1.4 for the real figure. Deploying without `_test.gno` files would lower it. Agents do not send funds. |
| 2.3 | Decide whether to register a relayer and settle one storage-proof market on the live chain | Owner | Decision | This shows the main feature on Gno.land. The relayer key is registered with the deployer key, the realm administrator. |

## 3. By Fri 12/18 10:00: final deadline (12/18 01:00 UTC)

| # | Item | Who | Status | Notes |
| --- | --- | --- | --- | --- |
| 3.1 | Fix the mainnet package paths | Owner and Agent | Decision | Mainnet paths are permanent. The draft assumes the Onyx paths. |
| 3.2 | Deploy the 18 packages to `gnoland-1` (https://rpc.gno.land:443) with the same key, in the same order as on Onyx | Agent | Not started | Cap each deposit with `-max-deposit`. Deploy by 12/17 to leave time for approval. |
| 3.3 | Confirm GPAS mainnet shows "passed" and then enabled, for all 18 paths | Agent | Not started | `https://gpas.gno.land/?path=<exact path>`. On 12/15, mainnet rows read "passed, enabling at" one hour after the verdict. One mainnet package was rejected as "not enough gnot for storage". |
| 3.4 | Open each realm page on https://gno.land and check that it renders | Agent | Not started | `https://gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/<realm>` |
| 3.5 | Edit the BUIDL: paste the two mainnet lines at the top of Details, switch the realm and package links to mainnet, and save | Owner | Not started | "Step 3" block in `gnome-tavern-buidl.md`. |
| 3.6 | Optional: record demo video 2 against mainnet and replace the link | Owner | Decision | Judges review the mainnet deployment as the final version. |
| 3.7 | Check every link in the BUIDL while logged out | Agent | Not started | GitHub, video, Onyx and mainnet gnoweb, website. |

## 4. After the deadline

| # | Item | Who | Status | Notes |
| --- | --- | --- | --- | --- |
| 4.1 | If contacted as a winner on 12/21, complete KYC by 12/22 and give a Gno.land payout address | Owner | Not started | A prize unclaimed 30 days after notice is forfeited. |
| 4.2 | Keep the realms live, ship monthly and post updates for the Builder Retention Prize | Owner | Decision | Usage from team-funded wallets does not count. |

## Demo video outline (suggestion)

The organizers set no length or format. The judging text asks for "a demo that clearly shows what the product does". A plan that uses only what exists:

1. The problem and the approach, with the landing page at https://gazeprotocol.org.
2. The deployed realms on gnoweb: the `pamm`, `router`, `resolver` and `stateoracle` pages, and the GPAS status of the packages.
3. A terminal running the "How to use" commands on the live chain: open a market, simulate and send a buy, then reload the `pamm` page to show the new market and its share supply.
4. Close, resolve and claim, then show the payout in the account balance.
5. `tools/demo_state_oracle.sh` from the protocol repository: it fetches fresh Ethereum and Polygon proofs and settles storage and average markets in a local gnodev node. Say on screen that this part runs on a local node, unless item 2.3 moves it to the live chain.
6. Optional: the practice app at https://gazeprotocol.org/app/, introduced as practice only, with no wallet and no real funds.
