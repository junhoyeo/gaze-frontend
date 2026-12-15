# Gnome Tavern submission checklist

Status after the Onyx demo, December 16, 2026. Times are KST (UTC+9). [Source notes](hackathon-notes.md) record the earlier research; this checklist and the [BUIDL draft](gnome-tavern-buidl.md) reflect the actual Onyx deployment.

## 1. By Wed 12/16 10:00: GNOT cutoff (12/16 01:00 UTC)

Both GPAS and the organizers' initial screening must pass by this cutoff for the second grant batch. Publishing a package does not submit a BUIDL or guarantee screening.

- [x] Move all 18 source modules to the deployer namespace. Gno v1.8.1 lint passed; 17 packages with tests passed. The proof fixture module has no tests of its own.
- [x] Fund `g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl` on Onyx with 300 testnet GNOT. Use the same key for mainnet. Never include key material in the submission.
- [x] Publish seven libraries and ten realms, in dependency order. Keep test files and `mpt/proofs` off chain. Include the applicable MIT notices.
- [x] Verify all 17 paths: GPAS passed, `vm/qpkgmeta_json` live, gnoweb reachable, and all ten realm renders returned data. Latest check at Onyx block 1,884,672. The [router](https://gpas.onyx.testnets.gno.land/?path=gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/router) is the primary link.
- [x] Run the Onyx demo. `BootstrapMarket` seeded the pool with 20 GNOT; `Buy` acquired 3.805776 YES shares for 2 GNOT. Check both hashes against the chain. This did not use the browser wallet.
- [x] Update the protocol README with live links, commands, transaction receipts and the corrected local oracle query.
- [ ] Verify https://github.com/junhoyeo/gaze without authentication. Keep the source repository with restricted historical data private.
- [ ] Verify the frontend merges and production pages. Do not present the separate Live wallet interface as connected to these realms.
- [ ] Upload the demo to YouTube and verify the player without a login. Include practice and on-chain screenshots and the Gaze logo in the BUIDL.
- [ ] Replace the placeholders in the form, confirm answers with the owner and submit. Confirm the actual hackathon entry, not just a saved build.

## 2. By Wed 12/16 22:00: second GNOT batch (12/16 13:00 UTC)

| # | Item | Who | Status | Notes |
| --- | --- | --- | --- | --- |
| 2.1 | Check the deployer's mainnet balance | Agent | Not started | `gnokey query bank/balances/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl -remote https://rpc.gno.land:443`. There is no notice by email or on DoraHacks. |
| 2.2 | If no GNOT arrives, or it does not cover the deposit, decide how to fund the mainnet deployment | Owner | Decision | Mainnet has no faucet; transfers are open. Onyx publication used 107.094644 GNOT, including fees, before demo transactions. Recheck mainnet storage pricing, current gas and available unlocked funds; this is not a mainnet quote. |
| 2.3 | Decide whether to register a relayer and settle one storage-proof market on the live chain | Owner | Decision | This shows the main feature on Gno.land. The relayer key is registered with the deployer key, the realm administrator. |

## 3. By Fri 12/18 10:00: final deadline (12/18 01:00 UTC)

| # | Item | Who | Status | Notes |
| --- | --- | --- | --- | --- |
| 3.1 | Confirm permanent mainnet paths and approval to publish | Owner and Agent | Decision | Mainnet paths are permanent. The draft assumes the Onyx paths. |
| 3.2 | Deploy the 17 production packages to `gnoland-1` (https://rpc.gno.land:443) with the same key, in the same order as on Onyx | Agent | Not started | Cap each deposit with `-max-deposit`. Deploy by 12/17 to leave time for approval. |
| 3.3 | Confirm GPAS mainnet shows "passed" and then enabled, for all 17 paths | Agent | Not started | `https://gpas.gno.land/?path=<exact path>`. On 12/15, mainnet rows read "passed, enabling at" one hour after the verdict. One mainnet package was rejected as "not enough gnot for storage". |
| 3.4 | Open each realm page on https://gno.land and check that it renders | Agent | Not started | `https://gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/<realm>` |
| 3.5 | Edit the BUIDL: paste the two mainnet lines at the top of Details, switch the realm and package links to mainnet, and save | Owner | Not started | "Step 3" block in `gnome-tavern-buidl.md`. |
| 3.6 | Optional: record demo video 2 against mainnet and replace the link | Owner | Decision | Judges review the mainnet deployment as the final version. |
| 3.7 | Check every link in the BUIDL while logged out | Agent | Not started | GitHub, video, Onyx and mainnet gnoweb, website. |

## 4. After the deadline

| # | Item | Who | Status | Notes |
| --- | --- | --- | --- | --- |
| 4.1 | If contacted as a winner on 12/21, complete KYC by 12/22 and give a Gno.land payout address | Owner | Not started | A prize unclaimed 30 days after notice is forfeited. |
| 4.2 | Keep the realms live, ship monthly and post updates for the Builder Retention Prize | Owner | Decision | Usage from team-funded wallets does not count. |
