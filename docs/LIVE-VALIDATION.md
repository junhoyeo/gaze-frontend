# Gaze Live validation record

**Recorded:** December 14, 2026  
**Frontend baseline:** `2bcd9d0c18ccc8eb30dadecac0a14dbbae3eea18` plus this PR  
**Protocol companion:** [gauge #23](https://github.com/junhoyeo/gauge/pull/23), `88619ac0a2e5b87b8b2f36b5a8d4c3e027a7f9bc`

This record distinguishes the evidence collected for each integration layer. The actual Adena extension buy → partial sale → reload milestone remains open.

## Automated frontend checks

| Check | Recorded result |
| --- | --- |
| `bun test` | 92 tests passed, zero failed, 947 assertions across five test files. |
| `bun run check` | 60 files checked: zero errors, zero warnings and 18 informational hints. |
| `bun run build` | 37 pages generated successfully. |
| Live browser integration | Passed against the built application with a test-only wallet and RPC. |
| Accessibility | Five automated WCAG A/AA audits reported zero violations. This does not replace manual accessibility review. |
| Responsive layout | No horizontal overflow at 1440 px desktop or 390 px mobile. |
| Runtime errors | No uncaught browser errors or unexpected query failures in the browser scenarios. |

The browser runner is `tests/live-browser.ts`. It creates its own static and RPC servers, uses the production UI, and injects a test Adena provider. Run it after building:

```sh
bunx --no-install playwright install --with-deps chromium
bun run test:live:browser
```

Set `CHROMIUM_PATH` to an existing browser executable if needed. Set `LIVE_TEST_ARTIFACTS` to choose the report/screenshot directory. The default output is ignored by Git.

The browser scenarios verified:

- The reviewed native request preserves the exact attached amount, explicit network, storage cap, minimum output and disabled mint policy.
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

## Actual local-node reads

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

## Uniform pinned runtime and actual native CLI round trip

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

The [same-runtime evidence](https://github.com/junhoyeo/gauge/blob/feat/live-wallet-policy-2026-12-14/docs/evidence/2026-12-14-pinned-live-native.json) supersedes the earlier mixed-runtime result as the local runtime acceptance basis. The earlier v1.8.1 response fixtures remain in `tests/fixtures/live/native/` and the earlier read-only screenshots above retain their original runtime label.

## Two-account native lifecycle

The companion [native lifecycle runner](https://github.com/junhoyeo/gauge/blob/feat/live-wallet-policy-2026-12-14/tools/live-devnet/lifecycle.py) passed **32 checks across 31 included transactions** on the uniform pinned build. Thirty succeeded; one immediate vault withdrawal deliberately failed on chain because its cooldown had not elapsed, preserving both wallet and vault inventories.

Coverage includes split/merge; pooled ask and bid fills, claims, migration, withdrawal and depleted exit; a distinct recipient; explicit mint-and-vault; existing-share deposits; incentive funding; close, budget settlement, resolution, finalization and redemption. Both accounts' final YES and NO positions agreed with independent RPC and `gnokey` reads. Five bank-delta checks distinguish proceeds from gas, storage deposits and eligible storage unlock refunds. Seven offline verifier tests cover actual signed fees and malformed accounting data.

One observed depleted ask exit returned 900,000 ugnot of sale proceeds and 974,400 ugnot of released storage. After its 1,000,000 ugnot signed fee, the bank balance increased by 874,400 ugnot. A storage refund must not be labeled as trading proceeds or vault yield.

See the [lifecycle record](https://github.com/junhoyeo/gauge/blob/feat/live-wallet-policy-2026-12-14/docs/LIVE-NATIVE-LIFECYCLE.md) and its linked raw evidence. This run exercises actual native execution, but does not establish elapsed-time vault acceptance or real wallet approvals.

## Real Adena desktop acceptance

The opt-in [desktop acceptance runner](../tests/acceptance/README.md) loads the production UI and official Adena extension, requires human approval, captures observed extension-origin broadcasts and verifies the resulting native transactions and independent balances. It preserves the exact frontend/protocol revisions, manifest, binary hashes, extension version/hash, native calls, memo, fees, receipts and reloaded UI positions. No test provider or RPC relay is injected into that run.

The official **Adena 1.24.0** release archive was downloaded and its SHA-256 verified. The actual extension release and a full Chrome 159 build are available. Read-only preflight succeeded against a fresh pinned node, including manifest, source, toolchain and release-archive checks. The container then prevented full Chrome startup because AF_UNIX process-singleton sockets are forbidden (`socket() failed: Operation not permitted`). The extension could not be loaded, so no real Adena signature or completed desktop round trip is claimed.

The six acceptance-evidence helper tests are included in the 92-test frontend result. These helper tests and the browser fixture run do not replace the unexecuted human-approved extension flow. Follow the README on a desktop host with normal Chrome IPC support; the runner supplies the concrete remaining acceptance procedure.

## Onyx preflight and remaining gates

A read-only preflight confirmed `onyx-1`, HTTPS status/application responses and an advertised `v1.8.1-rc.1` runtime. CORS headers allowed the preview origin's request shape. `vm/qeval_json` reached the VM, but the configured `gno.land/r/gauge/router` package was absent. Exact-hash lookup accepted a nonexistent hash; a known included lookup and native simulation are still unverified. No package or transaction was submitted. See the [Onyx readiness record](https://github.com/junhoyeo/gauge/blob/feat/live-wallet-policy-2026-12-14/docs/LIVE-ONYX-READINESS.md).

Release acceptance still requires:

1. A real Adena extension buy → partial sale → reload, with independent CLI evidence from the desktop runner.
2. Two-wallet recipient behavior, account/network switching and extension lock/rejection cases.
3. Mature vault history/depth and actual elapsed cooldown coverage, followed by the applicable wallet lifecycle scenarios.
4. Review of per-action gas/storage budgets and a tested unsigned encoder before claiming automatic transaction simulation.
5. Onyx namespace/publication rights, deployed-runtime compatibility, known-hash lookup, simulation and browser access, then the same two-account wallet flow there.
6. Hosted CI execution. The original Actions jobs failed before runner assignment and before any workflow step; their specific startup cause was unavailable through the connector. Local passes do not establish hosted CI success.

See the [implementation and release plan](./LIVE-INTEGRATION.md) for ownership, protocol semantics, source references and deployment sequencing.
