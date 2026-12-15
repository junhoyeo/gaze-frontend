# Gaze Live validation record

**Recorded:** December 14, 2026
**Frontend baseline:** `2bcd9d0c18ccc8eb30dadecac0a14dbbae3eea18` plus this PR
**Protocol companion:** [protocol #23](https://github.com/junhoyeo/gazeprotocol/pull/23). Individual evidence records retain their tested revision and source digest; the earlier `88619ac…` scenarios below are explicitly historical.

This record distinguishes the evidence collected for each integration layer. The actual Adena extension buy → partial sale → reload milestone remains open.

## Automated frontend checks

| Check | Recorded result |
| --- | --- |
| `bun test` | 168 tests passed, zero failed, 1,329 assertions across twelve test files. |
| `bun run check` | 94 files checked: zero errors, zero warnings and 36 informational hints. |
| `bun run build` | 37 pages generated successfully. |
| Live browser integration | 29 checks passed against the built application with a test-only wallet, RPC and history service; 15 screenshots retained. |
| Accessibility | Nine Live and six Practice automated WCAG A/AA audits reported zero violations. This does not replace manual accessibility review. |
| Responsive layout | No horizontal overflow at 1440 px desktop or 390 px mobile; chart-first Live layout also checked at 820 px. |
| Runtime errors | No uncaught browser errors or unexpected query failures in the browser scenarios. |

The [Practice/Live UI unification](./UI-UNIFICATION.md) adds a shared shell, trade card, chart and dialog; a persistent mobile trade sheet; compact exact portfolio summaries; and targeted focus/deep-link regressions. The existing Practice buy, limit/cancel and mobile partial-sale browser suite also passes. See [UI evidence](./evidence/ui-unification-2026-12-14.json) for measurements and final compiled-asset hashes.

The browser runner is `tests/live-browser.ts`. It creates its own static and RPC servers, uses the production UI, and injects a test Adena provider. Run it after building:

```sh
bunx --no-install playwright install --with-deps chromium
bun run test:live:browser
```

Set `CHROMIUM_PATH` to an existing browser executable if needed. Set `LIVE_TEST_ARTIFACTS` to choose the report/screenshot directory. The default output is ignored by Git.

The browser scenarios verified:

- The reviewed native request preserves the exact attached amount, explicit network, storage cap, minimum output and disabled mint policy.
- Failed and unavailable native simulations block signing. Retrying recomputes the preview without broadcasting; the exact proposed calls, memo, fee, gas and storage cap are simulated again before wallet dispatch.
- The committed-price chart supports exact block selection with a keyboard. Account history displays included transactions and fees independently of local pending references.
- Complete acquisition history displays exact cost basis. Ambiguous opposite-side sale residuals leave the affected basis and profit unavailable with a stated reason.
- Maker discovery loads every bounded cursor page and reports the observed block range when the node advances. It does not claim archival VM snapshots.
- Vault sale proceeds and funded rewards have separate exact displays while retaining one cooldown-aware combined claim.
- Editing the trade invalidates the previous quote.
- A 40 GNOT fixture buy acquires 100 YES. A partial sale followed by reload reads **60.000003 YES and 0.000007 NO** from RPC, ignoring the Practice ledger.
- Buy + vault requires explicit opposite-side and cooldown consent. The fixture credits the displayed wallet and opposite vault assets.
- A fixture wallet decline without execution preserves balances and retains the unresolved request until explicit acknowledgment.
- An interrupted lookup stays unknown. Reload recovery queries the original hash and validates the full reviewed receipt identity without requesting another signature.
- A signing attempt is retained before the wallet opens. A hashless or ambiguous wallet response survives reload and blocks another submission.
- A hash pasted from wallet activity must match the included bytes, saved native calls and unique attempt memo. An unrelated same-account transaction cannot clear the request.
- Explicit not-submitted acknowledgment clears only the saved request; it neither cancels nor resubmits a transaction.
- Missing bank-query data is an error instead of an invented zero balance. Pre-dispatch failures are distinguished from hashless post-dispatch responses, including popup-close rejection after a transaction was accepted.
- The executed route is decoded from the transaction receipt; the estimated route is not reused as execution evidence.

These amounts are browser fixtures. They are not results of real wallet signing or Gno execution.

## Final accounting, history and simulation integration

The final production Gno source has **55 files**, with source digest `d6c02366e5b4bd00e0e24ebb25871b64b34927b6e54edc9025b124be21fd80f7`. The disposable native run used the clean local snapshot `3307164730092e21e51a612468b9977621542c6b`, before publication of the review commit. This local snapshot identifier is not a claim that the commit is available on GitHub. The digest binds the tested production content to the companion PR. The runtime remains clean Gno `9956370d367859acac54491ab8b6a57022ed8662` for all three binaries.

The complete final-source protocol gate passed **17 protocol packages and four pinned dependency packages**; one additional protocol package has no tests. Fresh processes release VM caches between modules. The earlier source's full-suite result is retained separately in the [protocol accounting evidence](https://github.com/junhoyeo/gazeprotocol/blob/feat/live-wallet-policy-2026-12-14/docs/evidence/2026-12-14-vault-accounting.json).

### Actual native execution

The final-source seeder repeated the reference buy → partial sale → reload. It bought **19,827,462 raw YES for 10,000,000 ugnot**, then requested a sale of **9,913,731 raw YES**. Execution consumed **9,913,730**, returned one raw YES, and paid **4,975,106 ugnot**. Reload and independent CLI reads agreed on **9,913,732 raw YES and zero NO**.

- Buy: `56F4F4BCF8153A883CAF88DC5CBFBF3CE470F2DCDC09F23C5622E6917626ADB2`, height 5.
- Sale: `418B4006AB1D948551E6C06A1D737500DCB8AF987F0979A84F47BD978A0BABD6`, height 7.

The same deployment repeated the two-account lifecycle: **32 checks, 31 included transactions, 30 successes and one expected cooldown rejection**. This covers pooled makers, a distinct recipient, complete sets, vault accounting, funded rewards, resolution and redemption. The mature-vault runner also initialized a real-time checkpoint and returned its explicit pending result; the 30-minute qualification and six-/24-hour cooldown runs are not complete.

### Native simulation and exact proposed budget

Both buy and sell previews used the real `.app/simulate` endpoint. Before/after queries confirmed that coins, both outcome shares, reserves and account sequence did not change. Aggregate minimum-output failure, expired deadline, a positive but insufficient `1ugnot` storage allowance, and gas exhaustion were all rejected without broadcast.

| Buy simulation field | Measured value |
| --- | ---: |
| Native gas used | 104,624,588 |
| Proposed gas limit | 130,790,723 |
| Proposed flat gas fee | 130,791 ugnot |
| Observed storage deposit | 8,900 ugnot |
| Proposed maximum storage deposit | 27,800 ugnot |

A separate **1 GNOT buy** was then actually signed and submitted with `gnokey` using those exact proposed calls, memo, fee, gas and storage allowance. Transaction `D81C807B3135FAC570FB0872D78FD5E10B48486E087458E69E7C9275D289E351` succeeded at height **89**. Its included calls matched the review and its gas use matched the measured value. This additional acceptance purchase changed the reference account from 9,913,732 to **11,895,472 raw YES**; the earlier round-trip balance and the final history balance refer to these distinct checkpoints.

The [native simulation record](./evidence/native-simulation-2026-12-14.json) retains provenance, state preservation, positive-cap failure and the signed-budget transaction. These values are fixture observations, not universal gas defaults or an Onyx compatibility claim.

### Event history, independent reconciliation and deployment preflight

The indexer processed **90 consecutive blocks, 43 included transactions, three markets and three accounts**, reporting no gaps and caught-up coverage. Its **13 verification checks** compared five account/market positions with current public views and independent outcome-token balances, checked exact-hash transaction bytes/results, and rejected vacuous empty-account acceptance. Current read heights remain separate from the indexed height; no intervening application transaction was observed during reconciliation.

One final indexed position held 11,895,472 raw YES with 6,000,001 ugnot of remaining allocated share cost. Another held 32,000,000 raw shares of each outcome across wallet and vault plus 1,000,000 ugnot of separately attributed reward receivables. Current views independently matched the quantities. The cost figures follow the documented accounting convention; they are not contract balance fields.

Native diagnostics also proved that an old-height `vm/qeval_json` on this pinned runtime returns current realm objects. Historical reconstruction therefore uses bounded successful execution checkpoints, not backdated current balances. Missing creation/checkpoint coverage remains an explicit gap. See [the history contract](./HISTORY.md) and [native history evidence](./evidence/native-history-2026-12-14.json).

The read-only deployment preflight passed **all 11 required/configured checks**, including a known included native transaction, actual simulation, bounded vault/maker views, RPC CORS, history identity/coverage and history CORS. This was the local deployment; it neither published packages nor established a public Onyx deployment. See the [preflight evidence](./evidence/deployment-preflight-2026-12-14.json).

## Earlier actual local-node reads

The built frontend was also rendered against a fresh real Gno node, with no injected wallet and no RPC relay. It loaded the AMM-backed market catalog and market detail directly through browser RPC. Both screenshots show the disconnected Adena state.

| Identity/check | Result |
| --- | --- |
| Protocol source | `88619ac0a2e5b87b8b2f36b5a8d4c3e027a7f9bc` |
| Served-source verification | All 48 production Gno files matched the published source through `vm/qfile`. |
| Node runtime | `gnodev` v1.8.1, source `296f29ac3a70e2110bdc84c0975aa43625b31132` |
| Browser RPC | Direct local HTTP request; CORS succeeded without a relay. |
| Initial AMM reserves | 1,000 YES and 1,000 NO; 50% YES spot and 0.75% swap fee. |
| Wallet/transaction activity | No Adena injection, no wallet signing and no transaction requests. |
| Browser errors | None recorded. |

The compact read report and served-source verification are in [`evidence/live-node-reads.json`](./evidence/live-node-reads.json) and [`evidence/live-node-source.json`](./evidence/live-node-source.json). The report's RPC address and anchor identify that disposable local session; they are not a reusable deployment configuration.

## Earlier uniform pinned runtime and native CLI round trip

The same-source runtime gate is now complete locally. `gno`, `gnodev` and `gnokey` were built together from **`9956370d367859acac54491ab8b6a57022ed8662`**, using Go 1.25.9. Every binary embeds that revision and `vcs.modified=false`; checksums are retained in the companion evidence. The full suite passed: **17 protocol test packages plus four dependency test packages**, with one protocol package containing no tests. The ten focused Live scenarios and both parimutuel odds regressions are included.

A fresh persistent node then served protocol commit `88619ac0a2e5b87b8b2f36b5a8d4c3e027a7f9bc`. All 48 production Gno files matched the clean checkout. Native buy/sell calls, an independent verifier and production frontend wire decoders all ran against this same pinned build.

| Step | Observed state |
| --- | --- |
| Buy | 10,000,000 ugnot spent; 19,827,462 raw YES received. |
| Partial sale | 9,913,731 raw YES requested; 9,913,730 consumed; one raw YES returned. |
| Sale proceeds | 4,975,106 ugnot, before separate chain charges. |
| Reloaded position | **9,913,732 raw YES and zero NO**, matching independent token-balance queries. |
| Buy chain charges | 1,353,100 ugnot, including signed gas fee and storage. |
| Sale chain charges | 1,170,100 ugnot, including signed gas fee and storage. |

Buy transaction: `B2A2ECF7CC5AC4F0DF7431B93AF386D9C21C4DCA92619FCBF4B56A0A5118916E`, inclusion height 5.

Sale transaction: `094A9C72E4E27505202BEACEDC672AE6613F028B12A1330976A6BAB28EF839E6`, inclusion height 7.

The independent verifier fetched the hashes and position again from the running node. It reconciled route input/output, both outcome balances, actual signed gas fees, storage deposits and the returned share. The frontend's production Amino, market/position, quote, transaction, bank and receipt decoders accepted unmodified responses.

The [same-runtime evidence](https://github.com/junhoyeo/gazeprotocol/blob/feat/live-wallet-policy-2026-12-14/docs/evidence/2026-12-14-pinned-live-native.json) supersedes the earlier mixed-runtime result as the local runtime acceptance basis. The earlier v1.8.1 response fixtures remain in `tests/fixtures/live/native/` and the earlier read-only screenshots above retain their original runtime label.

## Earlier two-account native lifecycle

The companion [native lifecycle runner](https://github.com/junhoyeo/gazeprotocol/blob/feat/live-wallet-policy-2026-12-14/tools/live-devnet/lifecycle.py) passed **32 checks across 31 included transactions** on the uniform pinned build. Thirty succeeded; one immediate vault withdrawal deliberately failed on chain because its cooldown had not elapsed, preserving both wallet and vault inventories.

Coverage includes split/merge; pooled ask and bid fills, claims, migration, withdrawal and depleted exit; a distinct recipient; explicit mint-and-vault; existing-share deposits; incentive funding; close, budget settlement, resolution, finalization and redemption. Both accounts' final YES and NO positions agreed with independent RPC and `gnokey` reads. Five bank-delta checks distinguish proceeds from gas, storage deposits and eligible storage unlock refunds. Seven offline verifier tests cover actual signed fees and malformed accounting data.

One observed depleted ask exit returned 900,000 ugnot of sale proceeds and 974,400 ugnot of released storage. After its 1,000,000 ugnot signed fee, the bank balance increased by 874,400 ugnot. A storage refund must not be labeled as trading proceeds or vault yield.

See the [lifecycle record](https://github.com/junhoyeo/gazeprotocol/blob/feat/live-wallet-policy-2026-12-14/docs/LIVE-NATIVE-LIFECYCLE.md) and its linked raw evidence. This run exercises actual native execution, but does not establish elapsed-time vault acceptance or real wallet approvals.

## Real Adena desktop acceptance

The opt-in [desktop acceptance runner](../tests/acceptance/README.md) loads the production UI and official Adena extension, requires human approval, captures observed extension-origin broadcasts and verifies the resulting native transactions and independent balances. It preserves the exact frontend/protocol revisions, manifest, binary hashes, extension version/hash, native calls, memo, fees, receipts and reloaded UI positions. No test provider or RPC relay is injected into that run.

The official **Adena 1.24.0** release archive was downloaded and its SHA-256 verified. The actual extension release and a full Chrome 159 build are available. Read-only preflight succeeded against a fresh pinned node, including manifest, source, toolchain and release-archive checks. The container then prevented full Chrome startup because AF_UNIX process-singleton sockets are forbidden (`socket() failed: Operation not permitted`). The extension could not be loaded, so no real Adena signature or completed desktop round trip is claimed.

The recorded frontend result includes the six acceptance-evidence helper tests available at the time. The current runner checks the exact address-qualified realm paths in the [local acceptance instructions](../tests/acceptance/README.md#1-start-the-pinned-devnet). These helper tests and the browser fixture run do not replace the unexecuted human-approved extension flow. Follow the README on a desktop host with normal Chrome IPC support; the runner supplies the concrete remaining acceptance procedure.

## Onyx preflight and remaining gates

A read-only preflight confirmed `onyx-1`, HTTPS status/application responses and an advertised `v1.8.1-rc.1` runtime. CORS headers allowed the preview origin's request shape. `vm/qeval_json` reached the VM, but the configured `gno.land/r/gaze/router` package was absent. Exact-hash lookup accepted a nonexistent hash; a known included lookup and native simulation are still unverified. No package or transaction was submitted. See the [Onyx readiness record](https://github.com/junhoyeo/gazeprotocol/blob/feat/live-wallet-policy-2026-12-14/docs/LIVE-ONYX-READINESS.md).

Release acceptance still requires:

1. A real Adena extension buy → partial sale → reload, with independent CLI evidence from the desktop runner.
2. Two-wallet recipient behavior, account/network switching and extension lock/rejection cases.
3. Mature vault history/depth and actual elapsed cooldown coverage, followed by the applicable wallet lifecycle scenarios.
4. Calibrate the implemented per-action ceilings and simulation margin on the intended deployed runtime; local native simulation evidence does not establish public-network capability.
5. Onyx namespace/publication rights, deployed-runtime compatibility, known-hash lookup, simulation and browser access, then the same two-account wallet flow there.
6. Hosted CI execution. The original Actions jobs failed before runner assignment and before any workflow step; their specific startup cause was unavailable through the connector. Local passes do not establish hosted CI success.

See the [implementation and release plan](./LIVE-INTEGRATION.md) for ownership, protocol semantics, source references and deployment sequencing.
