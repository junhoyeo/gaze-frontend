# Gaze Live validation record

**Recorded:** December 14, 2026  
**Frontend baseline:** `2bcd9d0c18ccc8eb30dadecac0a14dbbae3eea18` plus this PR  
**Protocol companion:** [gauge #23](https://github.com/junhoyeo/gauge/pull/23), `88619ac0a2e5b87b8b2f36b5a8d4c3e027a7f9bc`

This record distinguishes the evidence collected for each integration layer. The actual Adena extension buy → partial sale → reload milestone remains open.

## Automated frontend checks

| Check | Recorded result |
| --- | --- |
| `bun test` | 68 tests passed, zero failed, 799 assertions across four test files. |
| `bun run check` | Zero errors and zero warnings; ten informational type-checker hints. |
| `bun run build` | 37 pages generated successfully. |
| Live browser integration | Passed against the built application with a test-only wallet and RPC. |
| Accessibility | Four automated WCAG A/AA audits reported zero violations. This does not replace manual accessibility review. |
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
- Wallet rejection preserves balances.
- An interrupted lookup stays unknown. Reload recovery queries the original hash and does not request another signature.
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

## Actual native CLI round trip

The companion protocol work executed real native contract calls using the available `gnodev` and `gnokey` v1.8.1 binaries. These calls used the integration working tree. Its later JSON-only halted-fee correction was followed by focused tests; the fresh source-verified browser-read capture above uses the published commit.

| Step | Observed state |
| --- | --- |
| Buy | 10,000,000 ugnot spent; 19,827,462 raw YES received. |
| Partial sale | 9,913,731 raw YES requested; 9,913,730 consumed; one raw YES returned. |
| Sale proceeds | 4,975,106 ugnot, before separate chain charges. |
| Reloaded position | **9,913,732 raw YES and zero NO**, matching independent token-balance queries. |

Buy transaction: `184F0432C25F97D6E84EB00EAE56D9DF4CC9C51EAFBDF661A99DFC1F4F53C002`, inclusion height 105.

Sale transaction: `22DF2DC751DB3E113CECA49B908794A5A74546BF431DB1672227F03AB9FA3DF0`, inclusion height 107.

The independent verifier reconciled route input/output, both outcome balances, gas/storage charges and the returned share. The production frontend's RPC and receipt decoders accepted actual node responses, including the large integer and native event encodings. Unmodified examples are retained in `tests/fixtures/live/native/`.

The full chain-side evidence is in [the protocol PR's native record](https://github.com/junhoyeo/gauge/blob/88619ac0a2e5b87b8b2f36b5a8d4c3e027a7f9bc/docs/evidence/2026-12-14-live-native.json).

## Protocol tests and remaining gates

The protocol suite passed under Gno `9956370d367859acac54491ab8b6a57022ed8662`: 18 test packages and three packages without tests. Ten focused Live tests passed after the final halted-fee JSON correction. The two added parimutuel odds regressions also passed.

That suite runtime differs from the available v1.8.1 native node/key binaries. The new builder and CI configuration pin all three binaries to the same source, but this local environment could not download the missing Go modules needed to complete that build. These two successful results do not satisfy the unified-runtime gate.

Release acceptance still requires:

1. A complete build and suite/native-call replay with all three binaries from the selected revision.
2. A real Adena extension buy → partial sale → reload, independently verified through CLI queries.
3. Two-account recipient behavior, wallet/network switching and rejection/lock behavior in the actual extension.
4. Mature vault history, real elapsed cooldown, maker actions, settlement and redemption scenarios.
5. Deployed Onyx runtime, namespace/import, query/simulation and browser-access compatibility checks, then the same wallet scenario there.

See the [implementation and release plan](./LIVE-INTEGRATION.md) for ownership, protocol semantics, source references and deployment sequencing.
