# Gaze Live: implementation and release plan

**Date:** December 14, 2026
**Status:** Implemented integration under review; real Adena and Onyx acceptance remain release gates.
**Frontend baseline:** `2bcd9d0c18ccc8eb30dadecac0a14dbbae3eea18`
**Protocol baseline:** `7997f36ca29748120c5982c28d16e46778bbb4a0`
**Companion protocol:** [protocol PR #23](https://github.com/junhoyeo/gazeprotocol/pull/23); native-test revisions and production source digests are retained in the validation evidence.
**Related product specification:** [issue #19](https://github.com/junhoyeo/gazeprotocol/issues/19)

## 1. Objective and completion criterion

Ship a distinct Live application that can explain and execute Gaze’s actual trading and vault behavior. Practice keeps its existing sample catalog, matching engine and local ledger. Live obtains markets, prices, positions and transaction results from the configured Gno node, and Adena signs native contract calls.

The first acceptance scenario remains deliberately concrete:

1. Connect a disposable Adena account to the pinned local deployment.
2. Buy YES with automatic vault mint disabled.
3. Sell part of the position with a minimum collateral output and deadline.
4. Reload the application.
5. Observe the exact remaining YES and NO balances from chain state.
6. Confirm the same transaction hashes, execution results and balances with independent `gnokey` queries.

The broader interface is implemented around that transaction pipeline: route allocation, payout displays, explicit Buy + vault, pooled maker positions, vault inventory and claims, complete-set operations, and settlement/redemption actions. Passing a browser test with an injected wallet is an integration regression. A real extension approval is a separate acceptance requirement.

## 2. Product decisions

### Trade

An ordinary directional purchase calls the new protocol `BuyWithPolicy` entry point with `allowVaultMint=false`. The quote uses the same policy. Book and eligible vault inventory can fill first; a usable AMM consumes the remainder. If the remainder cannot execute, it is refunded to the caller. The aggregate minimum output can still revert a partial fill that no longer meets the reviewed protection.

The book price ceiling or floor applies only to book fills. It is never labeled as a price guarantee for the entire router. The UI uses a separate aggregate minimum output and expiry.

### Buy + vault

This is an explicit complete-set operation through `MintAndVaultWithDeadline`. The selected shares go to the recipient’s wallet; opposite shares enter that recipient’s vault position. This deterministic action is distinct from permitting a conditional mint fallback in an aggregated buy.

The review shows both assets, current and projected unlock times, any extension of an existing cooldown, and the recipient. Signing requires an explicit acknowledgment of the opposite-side position and lock. Unlock timestamps are estimates before execution: the lock starts at execution, with six hours normally or 24 hours in the final 12 hours before close. A quote can cross that boundary; the confirmation explains the rule and the actual receipt supplies the final unlock. The initial position has exposure to both outcomes; it does not receive one directional payout multiple.

### Limit orders

The Live UI models the protocol’s pooled price levels. A bid escrows collateral; an ask escrows existing outcome shares. Remaining escrow, acquired fills and claimable proceeds have different units. The user can claim fills, withdraw remaining inventory, close depleted positions, or move remaining units to another price level.

There is no individual simulator order ID. Unfilled bid estimates remain conditional and do not increase wallet holdings. The native maker calls do not have a deadline parameter; the review states that limitation.

## 3. Issue #19 integration

The implementation follows the actual router’s priority order:

```mermaid
flowchart TD
    Input[Input collateral] --> Book[Pooled orderbook]
    Book --> Vault[Eligible vault inventory]
    Vault --> AMM{Usable AMM route}
    AMM -->|Yes| Swap[AMM consumes remainder]
    AMM -->|No| Policy{Mint permitted and eligible}
    Policy -->|No| Refund[Refund caller]
    Policy -->|Yes| Pair[Mint complete set]
    Pair --> Wallet[Selected wallet shares]
    Pair --> Opposite[Opposite vault shares]
```

The UI renders an accessible allocation bar and branch list from `RouteQuote`. The mint branch splits into wallet and vault outputs. Before signing the heading is **Estimated route**. After successful node execution, it is **Executed route**, and the allocations come exclusively from a `TradeReceipt` emitted by the configured router inside the exact transaction.

For buys, every percentage uses the original collateral input. Refunds remain visible. The decoder enforces:

```
input = book + vault + AMM + mint + refund
desired shares = book shares + vault shares + AMM shares + mint shares
```

For sales, route allocations count consumed selected shares, while unmerged returns are shown separately. Both outcome balances are refreshed. The requested sale size is not treated as the number of tokens necessarily extinguished.

Corrections to the issue’s original specification are deliberate:

| Topic | Implemented interpretation |
| --- | --- |
| Book venue | `BuyWithPolicy` sweeps the pooled orderbook; it does not sweep `pmrouter` as another venue. |
| Route selection | Protocol priority order, without a claim of globally optimal allocation. |
| Mint opt-out | Enforced by an explicit on-chain boolean, not a presentation-only toggle. |
| AMM and mint | A usable AMM consumes the remainder; mint does not receive another remainder afterward. |
| Vault availability | Quotes distinguish missing inventory, immature history, insufficient depth and rounding when the protocol can identify them. |
| Inventory imbalance | The existing gate examines inventory before a proposed mint. No post-mint 2:1 guarantee is advertised. |
| Vault returns | Opposite inventory belongs to the user; all later sale proceeds are not labeled yield. |
| Vault exit pricing | A vault deposit uses protocol pricing. The pooled book is the feature for a user-selected limit price. |
| Claims | One combined proceeds-and-rewards action across both sides. Exact accounting separates sale proceeds and funded rewards; legacy unattributed collateral remains explicitly unknown. |

## 4. Architecture and file ownership

| Layer | Files | Responsibility |
| --- | --- | --- |
| Exact quantities | `src/live/core/amounts.ts` | Decimal parsing, raw `bigint`, int64/uint256 bounds, six-decimal share display, safe gas-field conversion. |
| Deployment identity | `src/live/core/manifest.ts` | Versioned manifest, RPC normalization, realm paths, runtime/protocol revisions, gas/storage budgets and immutable anchor. |
| Wallet | `src/live/core/wallet.ts` | Browser-only Adena detection, establishment, account/network reads and events, explicit network selection and native signing. |
| RPC | `src/live/core/rpc.ts` | JSON-RPC errors, Amino primitive decoding, structured query envelopes, exact bank balances, anchor checks and transaction lookup. |
| Transaction controller | `src/live/core/transactions.ts` | Frozen reviewed intent, durable signing attempts, funds checks, exact-hash polling, failure classification and recovery. |
| Native transaction identity | `src/live/core/native-transaction.ts` | Bounded decoding of actual native calls, memo and signed fees for hash verification and manual recovery. |
| Native simulation | `src/live/core/simulation.ts`, `wallet-public-key.ts`, `budgets.ts` | Native Amino encoding, simulation results, current gas price/consensus limits, exact review binding, gas/storage estimates and new-account public-key proof. |
| Data contract | `src/live/data/types.ts`, `schema.ts` | Strict versioned models, raw amount validation, receipt emitter/binding checks and conservation. |
| Chain queries | `src/live/data/api.ts` | Bounded market discovery, wallet-inclusive portfolio scans, policy-aware buy/sell/mint quotes and public view calls. |
| Native actions | `src/live/data/actions.ts` | Reviewed primitive `MsgCall` builders for trading, maker, vault, complete-set and lifecycle actions. |
| Financial display | `src/live/data/pricing.ts` | Average execution price, gross payout, fee estimates, outcome-dependent value, conditional maker fills and spendable budget. |
| Indexed history | `src/live/history/`, `tools/indexer/` | Read-only block/results scanner, SQLite checkpoints, ownership/history, exact cost allocation, committed price observations and executed fills. |
| Presentation | `src/live/ui/` | Setup, market discovery/detail, trading, route visualization, review, portfolio, transaction status and recovery. |
| Runtime routes | `src/pages/app/live/` | Static shells whose market IDs are resolved from query parameters at runtime. |

The existing `src/app/` stays the Practice implementation. Live imports no practice simulator or ledger. Browser storage holds deployment preferences, reviewed signing instructions and pending references, never authoritative balances. Signing attempts and references include the deployment, chain, account, RPC, protocol revision and immutable block anchor.

## 5. Wallet strategy and source decisions

Desktop Chrome with Adena is the first supported signing target. The browser adapter directly uses the documented injected provider, with a typed native transaction envelope and explicit `networkInfo`. This avoids depending on the current high-level SDK mapper for network binding.

The decision follows these primary-source findings:

- [Adena monorepo](https://github.com/onbloc/adena-wallet/tree/ee9dd38d5f3860f085ec636d1f2222aa37591e10): SDK 0.2.0, provider methods, native call types, account/network events, and the `DoContract` sign-and-send path.
- [SDK transaction mapper](https://github.com/onbloc/adena-wallet/blob/ee9dd38d5f3860f085ec636d1f2222aa37591e10/packages/sdk/src/core/utils/transaction-message.utils.ts): preserves message storage-cap fields; the high-level request mapping needs separate attention for `networkInfo`.
- [Gno JS client](https://github.com/gnolang/gno-js-client/tree/0519c15ef013fe31b4f26477b4372e807f6f4e61): structured query APIs and typed-value decoding behavior.
- [TM2 JS client](https://github.com/gnolang/tm2-js-client/tree/0aa57fdbec90333757a661f01ddeff44a5762bba): exact transaction lookup, wire hash encoding and encoded transaction simulation.
- [GnoSwap interface](https://github.com/gnoswap-labs/gnoswap-interface/tree/834f6013015009fd3bedb770d0bf6fc4ba3dcf4d): an ecosystem implementation reference; its older simulation workarounds are not copied into the adapter.

The integration uses the injected provider directly. `@noble/curves` and `@noble/hashes` are pinned to 2.5.0 in the lockfile for the off-chain public-key proof; no signing key is imported into the application. Provider types and behavior remain isolated so a tested SDK migration can replace this adapter without changing trade or portfolio components.

`broadcastTransaction` on the inspected Adena provider invokes signing and sending; it must not be called after `signTransaction` under the assumption that it broadcasts already signed bytes. The new adapter issues one `DoContract` request for one reviewed native transaction.

Account and network changes invalidate review state. A shared provider bridge avoids accumulating extension listeners. Focus and visibility changes trigger resynchronization. Wallet rejection, execution failure and a request whose outcome is unknown are separate states.

`gnokey` remains the independent verifier and fixture tool. Ledger through Adena is a later compatibility test. Mobile signing, Keplr, Leap, MetaMask and WalletConnect are not advertised as supported without native Gno signing evidence. GnoConnect transaction links/metadata can be added as an interoperability layer after the core wallet flow passes; they are not a replacement wallet connection protocol.

## 6. Protocol integration contract

The companion protocol change exposes `gauge-live-v1` through `FrontendVersionJSON()`. The frontend refuses a different ABI, denomination, share scale or chain. New JSON views return primitive strings through `vm/qeval_json`; the UI does not scrape rendered Markdown or depend on VM struct internals.

| Surface | Contract |
| --- | --- |
| Discovery | `FrontendMarketsJSON(offset, count)`, bounded to 20 markets. |
| Market | `FrontendMarketJSON(id)`, including current liquidity, observed height/time and bounded book levels. |
| Position | `FrontendPositionJSON(id, account)`, including ordinary shares, both vault sides, combined claims, cooldown and pooled maker positions. |
| Vault categories | `FrontendVaultAccountingJSON(id, account)`, exact per-side and combined proceeds/rewards with explicit legacy incompleteness. |
| Explicit-time vault calculation | `FrontendVaultAccountingAtJSON(id, account, blockTime)`, a read-only calculation over compatible stored state. It does not restore historical VM objects. |
| Complete maker discovery | `FrontendBookPositionsJSON(account, after, count)`, opaque cursor pages of at most 100 current positions. |
| Trade quote | `QuoteBuyWithPolicyJSON(...)`, including the same mint policy used at execution. |
| Sell quote | `QuoteSellWithPolicyJSON(...)`, including returned shares of both outcomes. |
| Explicit vault quote | `QuoteMintAndVaultJSON(...)`, including new opposite inventory and cooldown effects. |
| Ordinary buy | `BuyWithPolicy(..., allowVaultMint=false, deadline)`. |
| Sale | Existing primitive `SellWithSweep(...)`, extended with actual receipts. |
| Buy + vault | `MintAndVaultWithDeadline(...)`. |
| Actual route | `TradeReceipt` event containing one versioned JSON receipt, emitted by the configured router. |

All quantities are canonical decimal strings at the wire boundary. The current native payment and share arguments fit signed int64. Display and accounting remain `bigint`; the UI rejects amounts outside the ABI instead of rounding them. Empty or unsupported query results are errors, not zero balances.

The protocol also fixes `pm.ImpliedYesOdds` to report YES pool weighting and includes a 900/100 regression. That parimutuel helper is not used for a routed PAMM order’s average price. Resolver/GasPM creation validation was already merged before this branch and is not duplicated.

## 7. Transaction state and recovery

The user-visible sequence is:

**Quote → Review and native simulation → Awaiting wallet → Submitted → Checking execution → Refreshing positions → Confirmed.**

Before signing, the controller rechecks node identity, the immutable anchor, the expected API, the selected wallet account/network, expiry and exact funds available for attached collateral plus the simulated fee and reviewed storage cap. Transaction inputs are copied so a later form edit cannot mutate the signing request. Every new pending reference retains the exact calls and unique memo, and verifies them against the included native bytes both immediately and after reload. Fee and gas changes in Adena remain allowed; changes to calls, arguments, storage caps or reference memo prevent automatic matching. Legacy hash-only references are explicitly labeled unbound.

Adena’s submission response is not execution evidence. The controller normalizes the returned hash, polls that exact transaction, checks the authoritative execution result and only then refreshes state. HTTP 200 responses can still contain RPC or execution errors.

During submission and reload recovery, the actual receipt must match the configured emitter and reviewed action, market, caller, recipient, outcome, amount, policy, book limit, deadline and minimum-output floor. A missing or ambiguous receipt prevents the UI from inventing a route. The exact reviewed trade identity persists through reload; legacy references without it cannot automatically confirm. The complete quote is not retained as an authoritative balance or executed allocation. Both parties’ affected positions are reread where applicable.

Before opening Adena, the controller writes and reads back a scoped signing-attempt record. A timeout or response without a usable hash remains unknown across reload and blocks another submission. Activity supports checking a hash supplied from wallet activity; the included native transaction must match the saved calls and unique attempt memo. Alternatively, the user can explicitly mark the request as not submitted after checking the wallet. Neither path automatically signs again. A failure detected before `DoContract` dispatch clears the attempt; every hashless result after dispatch retains it.

That includes Adena's `TRANSACTION_REJECTED` response: the inspected 1.24.0 extension uses it when an approval popup is manually closed, which can happen after broadcast has begun. The app cannot infer a failed submission from that response. See the pinned [popup-close handler](https://github.com/onbloc/adena-wallet/blob/1b6d371c9ee72d864e380438e2a6ae5daa5cc5c3/packages/adena-extension/src/inject/message/methods/common.ts#L174-L191), [DoContract fallback](https://github.com/onbloc/adena-wallet/blob/1b6d371c9ee72d864e380438e2a6ae5daa5cc5c3/packages/adena-extension/src/inject/message/methods/transaction.ts#L136-L156), and [broadcast order](https://github.com/onbloc/adena-wallet/blob/1b6d371c9ee72d864e380438e2a6ae5daa5cc5c3/packages/adena-extension/src/pages/popup/wallet/approve-transaction-main/index.tsx#L592-L618).

### Native transaction simulation

Gno supports the native ABCI query `.app/simulate`. The frontend encodes a Gno `std.Tx` containing only its reviewed `MsgCall` messages and a validated public key, then decodes the native Amino `sdk.Result`. It does not send a Cosmos REST simulation envelope. The pinned runtime executes calls against disposable state; a read-only native check compares wallet coins, both share balances, market reserves and account sequence before and after successful and failing simulations.

The first pass uses the configured action ceiling, bounded by the node's consensus maximum gas. The proposal uses measured gas plus 25% and 10,000 units, with a fee rounded up at `auth/gasprice`. For one native call, the storage cap narrows to the lesser of the original cap and twice the measured storage charge plus 10,000 ugnot. Multi-call requests retain separately reviewed caps because a transaction-wide result cannot reliably attribute storage to each message. A second pass simulates the exact proposed gas, fee, memo and storage caps.

The preview expires after 90 seconds and binds the deployment anchor, source/runtime revisions, chain, RPC, caller public key, calls, arguments, coins, memo, gas and caps. The controller reruns that exact request before opening Adena and checks expiry again after balance reads. Unsupported, failed, stale and unavailable simulations never silently fall through to signing. Node operators can disable code-executing RPC queries, so the endpoint's capability is tested rather than assumed.

A newly funded account may have no public key on chain. After an explicit button click, the adapter requests Adena `SignArbitrary` with a simulation-only purpose and an origin/network/account-bound nonce. It verifies the complete signed document, compact low-S secp256k1 signature and derived Gno address, then rereads the wallet context. This off-chain message neither submits a transaction nor charges a fee. Existing on-chain or validated provider public keys need no additional prompt.

Simulation confirms execution against observed state, not future inclusion. The preview records start/end observed heights because the node may advance between queries. Adena can recalculate fee and gas at approval; the user reviews those final wallet values. Actual inclusion is verified afterward, and its included fee is used in the receipt.

Primary references: [Gno RPC queries](https://docs.gno.land/resources/rpc-endpoints/), [Gno gas and simulation](https://docs.gno.land/resources/gas-fees/), and the pinned [native client transaction implementation](https://github.com/gnolang/gno/blob/9956370d367859acac54491ab8b6a57022ed8662/gno.land/pkg/gnoclient/client_txs.go).

## 8. Financial presentation and position completeness

For a directional purchase:

```
actual acquisition cost = collateral input − refund
average price = actual acquisition cost / desired shares
gross payout multiple = gross winning redemption / acquisition cost
```

The estimate uses quote fills; the confirmed view uses actual receipt fills. Best visible ask and pool spot are never substituted for an order's average price. Before simulation, the payout preview labels its configured transaction-fee budget. The signing review uses the simulated fee, and the executed view uses the actual included native fee when decoded. Settlement fees, gas, storage deposits and storage unlock refunds remain distinct. The displayed winning-profit estimate excludes future claim/redemption gas and storage charges.

Buy + vault displays wallet shares, opposite inventory and an outcome-dependent asset table. Current portfolio values include wallet and vault assets and combined claimable collateral; future vault sales and maker fills can change them. No cost basis is reconstructed from current balances alone.

The portfolio queries every bounded market page rather than relying on a vault-only owner index. It includes a scan count and a next-page action. A separate cursor-paginated maker section covers the account's complete pooled position list, including positions beyond the older 100-row summary. Pages read current state and display their observed block range; they do not promise an immutable historical snapshot. New fills or account activity require a refresh. Zero inventory does not automatically mean no position: reward rights, unpaid proceeds and depleted deposits can remain. Combined claim and depleted-deposit retirement actions remain subject to the recorded cooldown.

### Historical prices, ownership and performance

The read-only indexer scans committed `block` and `block_results` data, decodes native transaction bytes, and discovers owners from trusted protocol events and custody snapshots. It includes transactions submitted from other browsers, CLI accounts and other wallets. SQLite commits each block atomically and scopes the database to the deployment anchor, source/runtime revisions, realm paths and backfill boundary. Resume, bounded pagination, reorganization rollback, pruning and missing history are explicit.

Live balances still come from the configured Gno RPC. Index coverage is displayed independently. Market history plots committed AMM spot observations with step transitions and keyboard-accessible exact block selection. Actual routed fills come from execution receipts. Buy + vault receipts show both assets and are not assigned one directional acquisition price or payout multiple.

Cost accounting uses exact raw-unit block-period weighted averages. Internal wallet/vault/book custody changes preserve basis. Complete sets divide collateral cost equally between YES and NO, conserving the integer remainder. Transfers carry an indexed sender's basis. Passive book/vault fills affect the original owner's ledger even when another trader signed the transaction. Sale proceeds, reward income, transaction fees and storage changes remain separate. Missing opening history or ambiguous opposite-side sale returns leave affected basis and realized P&L unavailable instead of assigning zero cost.

Native validation exposed a stronger historical-query limitation in the pinned runtime: VM realm objects use an unversioned base store, while the SDK's historical query wrapper selects a version of the main store and supplies the latest header context. A past ABCI height therefore does not establish past contract balances or pool reserves. The indexer reconstructs historical state from bounded execution events and reconciles against current contract views. It must preserve an explicit history gap when the required event coverage is unavailable. The explicit-time vault view remains useful for deterministic current-state reward calculations; it does not restore historical VM storage.

This finding is specific to Gno `9956370…`, not a claim about every Gno deployment. The pinned [application mounts](https://github.com/gnolang/gno/blob/9956370d367859acac54491ab8b6a57022ed8662/gno.land/pkg/gnoland/app.go) use the B+tree main store and `dbadapter` for the VM base store. The adapter's [`LoadVersion` is a no-op](https://github.com/gnolang/gno/blob/9956370d367859acac54491ab8b6a57022ed8662/tm2/pkg/store/dbadapter/store.go); [VM object reads/writes](https://github.com/gnolang/gno/blob/9956370d367859acac54491ab8b6a57022ed8662/gnovm/pkg/gnolang/store.go) use that base store. Native historical-query diagnostics are retained alongside the event-index validation.

See [HISTORY.md](./HISTORY.md) for the API, accounting policy, limits and service commands. Add `historyUrl` to the deployment manifest after starting its matching service. Without that service, current chain reads and trading remain usable while historical panels state that history is unavailable.

## 9. Reproducible local setup

Use the companion protocol’s launcher, deterministic fixture seeder, manifest generator and independent receipt verifier. The manifest must be produced from the running node. Do not copy an old deployment ID or anchor after a node reset.

Required manifest fields are `schemaVersion`, `deploymentId`, `chainId`, `rpcUrl`, `protocolRevision`, `gnoRevision`, `realms`, `coinDenom`, `shareDecimals`, `gas`, `capabilities` and an immutable `anchor` for signing. Gas fees and storage caps are exact decimal strings. Optional `gas.actions` keys such as `router.BuyWithPolicy` narrow the global ceilings; the local seeder supplies an action profile. `historyUrl` identifies a read-only service and never supplies spendable balances. Remote RPC/history URLs require HTTPS; local loopback development may use HTTP.

The selected runtime is Gno `9956370d367859acac54491ab8b6a57022ed8662`. All three binaries were built from that clean source with Go 1.25.9. The clean-cache suite and real native buy/partial-sale/reload scenario now pass together under that pin; the earlier mixed-runtime v1.8.1 result remains a separate historical record. A two-account native lifecycle run also passed 32 assertions across 31 included transactions, including one expected cooldown rejection. See the protocol’s [pinned evidence](https://github.com/junhoyeo/gazeprotocol/blob/feat/live-wallet-policy-2026-12-14/docs/evidence/2026-12-14-pinned-live-native.json) and [lifecycle acceptance](https://github.com/junhoyeo/gazeprotocol/blob/feat/live-wallet-policy-2026-12-14/docs/LIVE-NATIVE-LIFECYCLE.md).

Frontend commands:

```sh
bun install --frozen-lockfile
bun run check
bun test
bun run build
bun run dev --background
```

Load the generated manifest in Live settings, or place it at `public/deployments/local.json` with `PUBLIC_GAZE_DEPLOYMENT_URL=/deployments/local.json`. Configure the same network in Adena. Fund a disposable account through the fixture tooling. Use an AMM-backed market for the first signing scenario; a newly created vault need not have qualifying historical depth.

## 10. Validation and release sequence

| Gate | Evidence required | Current role |
| --- | --- | --- |
| Protocol correctness | Full suite, policy opt-out, partial fill/refund, three-venue allocation, explicit mint cooldown, sale leftovers, odds regression. | Automated contract tests. |
| Data/runtime compatibility | Actual node status/ABI/bank/qeval/anchor/transaction responses decoded by frontend code; unknown/failed/rejected cases tested. | Automated and native-node checks. |
| Browser integration | Actual UI exercised with a test provider/RPC: buy, partial sale, reload, consent, quote invalidation, recovery, responsive layout and accessibility. | Regression coverage, not extension signing. |
| Uniform runtime | All three binaries built from the selected Gno revision; same suite and direct calls rerun together. | Passed locally; hosted CI remains separate. |
| Real Adena local acceptance | User approves buy and sale in the actual extension; independent CLI reads match the reloaded UI. | Release gate. |
| Full lifecycle | Mature vault depth, real elapsed cooldown, maker claims/withdrawals, recipient account, settlement and redemption. | Two-account native maker/recipient/settlement checks passed; mature-vault and elapsed-time wallet scenarios remain. |
| Onyx | Deployed runtime/API compatibility, HTTPS RPC/CORS, namespace/import review and the same two-account Adena scenario. | Separate release candidate. |

The verified native CLI example bought 19,827,462 raw YES for 10,000,000 ugnot. A requested sale of 9,913,731 raw YES consumed 9,913,730 and returned one raw YES. Fresh position reads and independent CLI balance queries showed **9,913,732 raw YES and zero NO**. This is a useful regression for the UI’s exact accounting, and is explicitly not a wallet-extension signing result.

For every accepted scenario retain source revisions, the generated manifest, binary and wallet versions, SDK/adapter revision, exact transaction hash, inclusion height, execution result, actual receipt, gas and attached-coin records, and before/after balance queries. The UI can export a transaction evidence JSON; the independent verifier supplies the chain-side cross-check.

The accompanying [validation record](./LIVE-VALIDATION.md) separates unit, browser-fixture, actual-node read, and native CLI evidence.

## 11. Remaining release work

The draft is intended for code review and local integration testing. Before a public Live launch:

1. Complete the real Adena reference round trip using the [desktop acceptance runner](../tests/acceptance/README.md). Its official extension archive, pinned-node preflight and read-only collector were checked. Full Chrome could not start in the authoring environment because local IPC sockets are prohibited; no real extension signature is claimed.
2. Exercise two accounts, recipient semantics, network/account switching during review and wallet lock/rejection behavior in the extension.
3. Complete mature-vault and elapsed-time lifecycle acceptance with the protocol's resumable `tools/live-devnet/mature_vault.py` runner. A pending checkpoint is not a successful result. The tool preserves real depth and cooldown durations; unit time manipulation does not replace that evidence.
4. Calibrate the implemented per-action simulation ceilings against the public deployment's runtime and costs. The encoder, two-pass simulation, new-account public-key path, automatic fee/storage proposal and pre-sign recheck are implemented; local policy ceilings are not universal production defaults.
5. Operate the implemented history service with the intended retention/backfill boundary and browser-reachable HTTPS/CORS. Preserve the database outside disposable build storage. Missing historical blocks must remain visible rather than being replaced with opening zero balances.
6. Complete Onyx deployment acceptance. Read-only preflight confirmed `onyx-1`, advertised build `v1.8.1-rc.1`, structured query handling and permissive CORS headers at the [documented RPC](https://docs.gno.land/resources/gnoland-networks/), `https://rpc.onyx.testnets.gno.land:443`. The Gaze router was absent at its trusted path. Simulation, known-transaction lookup and wallet execution still need the deployed package set. Fixed protocol imports require coordinated changes if the namespace changes. See the [Onyx readiness record](https://github.com/junhoyeo/gazeprotocol/blob/feat/live-wallet-policy-2026-12-14/docs/LIVE-ONYX-READINESS.md).
7. Complete hosted CI. Local check, build, browser and native passes remain separate evidence when an Actions job fails before a runner starts.

The [official wallet documentation](https://docs.gno.land/users/wallets/), [Adena documentation](https://docs.adena.app/) and inspected source revisions above are the implementation references. They describe capabilities; actual deployment and browser acceptance evidence determines when the feature is ready to release.
