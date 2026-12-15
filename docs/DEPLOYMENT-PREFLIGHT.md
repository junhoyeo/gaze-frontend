# Read-only deployment preflight

`tools/deployment-preflight.ts` checks an **already deployed** Gaze manifest with the same RPC, market, history and native simulation adapters used by Live mode. It writes a reviewable JSON report. It does not connect Adena, request signatures, publish packages or broadcast transactions.

This is a capability check before browser acceptance. A full preflight pass requires representative successful native execution, native transaction simulation and CORS for the intended frontend origin. A status response or a transaction-not-found response cannot satisfy those checks.

## Run it

Install the locked frontend dependencies, then supply the manifest generated from the running deployment:

```sh
bun install --frozen-lockfile
bun tools/deployment-preflight.ts \
  --manifest /absolute/path/deployment.json \
  --output test-results/deployment-preflight.json
```

This first command records the checks it can perform, and exits with code **2** if the representative transaction, simulation request and browser origin are missing. It does not report a full pass.

For complete capability coverage:

```sh
bun tools/deployment-preflight.ts \
  --manifest /absolute/path/deployment.json \
  --output test-results/deployment-preflight.json \
  --known-tx ACTUAL_INCLUDED_TRANSACTION_HASH \
  --simulation-request /absolute/path/fresh-native-review.json \
  --origin https://your-frontend.example
```

`--known-tx` must identify an included, successfully executed native MsgCall transaction that calls a realm configured in this deployment. A pending hash, an invented hash, a failed execution or an unrelated bank transfer does not complete the representative execution check.

`--origin` is the exact browser origin, including a nondefault port where applicable. Use an origin such as `http://localhost:4321` for local development, without a trailing slash or URL path.

The tool derives a representative account and market from the known transaction's caller and first market argument. If that transaction does not identify a market, supply `--account PUBLIC_GNO_ADDRESS --market ON_CHAIN_MARKET_ID`. These arguments only select bounded public reads. They do not request control of the account. The position, vault-accounting and maker-position APIs must all respond correctly; a matching generic ABI version alone cannot pass that check.

`--simulation-request` contains:

```ts
{
  request: WalletTransactionRequest,
  publicKey?: {
    typeUrl: '/tm.PubKeySecp256k1' | '/tm.PubKeyEd25519',
    value: string // base64 public-key bytes
  }
}
```

Use an actual native review request with a current deadline and positive, explicit storage allowances. A fresh `buy-preview.json` produced by `tools/live-simulation-check.ts` already contains these fields and can be supplied directly. If `publicKey` is absent, the tool queries the caller's on-chain public key. A newly funded account with no published public key requires the public metadata to be supplied; the tool does not open a wallet to obtain it.

The simulation adapter probes within the configured action and consensus gas limits, computes the fee using `auth/gasprice`, narrows a single-call storage allowance where possible, then simulates the exact proposed request. The report retains the resulting request fingerprint and simulation preview. It does not broadcast those unsigned native bytes.

## What each check establishes

| Check | Required for a pass | Evidence |
| --- | --- | --- |
| Manifest | Yes | Schema, fixed revisions, native asset scale, allowed RPC URL and immutable anchor. |
| Deployment, ABI and anchor | Yes | Chain ID, synchronized node, structured Gno query, frontend ABI and matching anchor block hash. |
| Consensus gas limit | Yes | Current native transaction gas ceiling; an unlimited consensus setting remains bounded by the manifest's own budgets. |
| Native gas price | Yes | Exact current `auth/gasprice` numerator and denominator. |
| Bounded market views | Yes | One market page with a maximum count of one, and the corresponding structured market detail. |
| Position, vault accounting and maker views | Yes | A structured public position, explicit vault proceeds/rewards accounting, and one cursor-paginated maker-position page limited to one row. |
| Known included native transaction | Yes | Exact-hash lookup, successful execution, native MsgCall decoding and a SHA-256 match between the returned bytes and hash. |
| Native transaction simulation | Yes | A representative successful `.app/simulate` result, including gas and storage data. Quotes do not substitute for this check. |
| Browser RPC CORS | Yes | An OPTIONS request and JSON POST `status` request with the supplied origin; both must expose the necessary allow-origin headers. |
| Configured history service | When configured | Matching deployment identity, supported accounting contract, continuous coverage and a caught-up status. |
| Browser history-service CORS | When configured | The status GET response must allow the intended frontend origin. A simple GET needs no OPTIONS request. |

Only named read methods are permitted through the tool's RPC transport. Transaction broadcast methods are rejected before a network request is made. HTTP requests omit credentials. Market queries remain bounded; the tool does not scan every market or account.

The native storage allowance must be positive and explicit. In the pinned Gno runtime, an empty `MaxDeposit` selects the runtime's default allowance, while `0ugnot` is an invalid coin list. The application therefore rejects both forms instead of describing them as a zero-charge cap. See the [pinned storage-deposit implementation](https://github.com/gnolang/gno/blob/9956370d367859acac54491ab8b6a57022ed8662/gno.land/pkg/sdk/vm/keeper.go#L2506-L2524).

## Report status and exit codes

Every check has one of `passed`, `failed` or `not_checked`, its required/optional designation, and the observed data or error. The report also includes the manifest identity, start/completion times and explicit limitations.

| Exit code | Overall status | Meaning |
| --- | --- | --- |
| `0` | `passed` | All required representative capability checks passed. Any configured history service also passed. |
| `1` | `failed` | A supplied input or observed capability failed a check. Review the individual error and fix the deployment or request. |
| `2` | `not_checked` | No observed check failed, but required evidence is missing. Supply the missing representative inputs and rerun. |

The tool can still save a useful failure report when a valid manifest points to an incompatible or unavailable deployment. Invalid command-line arguments fail before RPC access; `--help` performs no network requests.

## Scope of a pass

A preflight pass establishes observed API compatibility. Manifest revision strings and the node's advertised version do not independently attest the remote executable or served source. Package source verification and the deployment evidence bundle remain necessary.

CORS header checks do not exercise browser extension permissions, Adena account/network changes, approval prompts or actual wallet signing. Run the desktop Adena buy → partial sale → reload acceptance flow and verify both outcome-token balances independently. Simulation is temporary execution at observed state; a successful preview does not prove future inclusion or execution.

The history service is optional. If configured, it must report complete, caught-up coverage to pass its preflight check. The tool does not infer historical VM state from a requested query height: the pinned runtime's base VM object store is not a versioned historical object database. The indexer's history provenance and bounded event replay are separate from current RPC balances.

Elapsed vault cooldown tests, resolver/treasury configuration, namespace publication rights and production approval remain separate release gates.

## Verified local capability run

The shared native run on December 14, 2026 passed all **11 required checks**, including the current position/vault/maker views, an actual included transaction, native simulation, RPC CORS and the configured history service's status and GET CORS. The [complete preflight report](./evidence/deployment-preflight-2026-12-14.json) retains each response and its deployment identity. The companion [native simulation evidence](./evidence/native-simulation-2026-12-14.json) records unchanged committed state, the four rejected simulation cases, and the exact estimated-budget CLI transaction.

That run used Gno `9956370d367859acac54491ab8b6a57022ed8662` and clean local protocol snapshot `3307164730092e21e51a612468b9977621542c6b`. Its 55 production source files have digest `d6c02366e5b4bd00e0e24ebb25871b64b34927b6e54edc9025b124be21fd80f7`, retained for comparison with the published PR head. The local HTTP endpoints and block anchor identify a disposable fixture deployment. These observations do not establish a real Adena approval or public Onyx execution.

## Onyx

Start with the protocol's [Onyx readiness and deployment record](https://github.com/junhoyeo/gazeprotocol/blob/feat/live-wallet-policy-2026-12-14/docs/LIVE-ONYX-READINESS.md) and its linked raw evidence. That record distinguishes endpoint health from an executable Gaze deployment. Run this tool after the reviewed package set is published and a deployment manifest is generated.

The protocol realms live at `gno.land/p/gaze` and `gno.land/r/gaze` after the coordinated rename. A further namespace relocation still requires coordinated protocol changes; frontend manifest edits alone cannot move the deployment.

Gno's native simulation implementation is documented in the [pinned BaseApp query handler](https://github.com/gnolang/gno/blob/9956370d367859acac54491ab8b6a57022ed8662/tm2/pkg/sdk/baseapp.go#L494-L516) and [native client simulation API](https://github.com/gnolang/gno/blob/9956370d367859acac54491ab8b6a57022ed8662/gno.land/pkg/gnoclient/client_txs.go#L478-L550). Compatibility must still be demonstrated against the actual deployed public runtime.
