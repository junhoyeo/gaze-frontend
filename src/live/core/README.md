# Live wallet and RPC boundary

This directory contains browser-safe native Gno adapters. Practice state is not imported here. `bigint` represents asset quantities; decimal strings cross the contract and storage boundaries. Adena's numeric gas fields are converted only after a safe-integer bound.

## Deployment identity

`validateManifest` requires explicit realm paths, collateral denomination, share scale, full protocol/runtime commit IDs, gas fee, gas limit and per-message storage cap. Optional `gas.actions` profiles narrow those transaction-wide ceilings for specific exported calls. A remote RPC must use HTTPS. A loopback development RPC may use HTTP. An optional `historyUrl` identifies a matching read-only index; it never supplies spendable balances.

`RpcClient.verifyDeployment` checks the actual chain ID, synchronization state, `vm/qeval_json` primitive decoding and the router's `FrontendVersionJSON()` contract. Its immutable block anchor must match before signing is enabled. Reads can run without an anchor. The launcher must generate a fresh deployment ID and an anchor after package publication and fixture initialization. A reused local chain ID alone is insufficient.

The manifest's commit IDs are deployment provenance; the browser does not independently rebuild packages or attest their source. Publish a manifest only after the matching runtime and protocol pass deployment acceptance.

## Wallet adapter

`getAdenaAdapter()` is called after hydration. One provider event bridge handles account/network changes; React subscribers can unsubscribe without registering additional extension listeners. Focus and visibility changes trigger resynchronization, and stale asynchronous account reads cannot overwrite newer ones.

The adapter uses Adena's injected native API directly. A request contains `/vm.m_call` messages with string arguments, exact `send` and `max_deposit` coin strings, and explicit `networkInfo`. Immediately before `DoContract`, the adapter rechecks account, chain and RPC endpoint. `DoContract` performs signing and broadcasting once; there is no preceding `SignTx` request.

Connection approval alone does not establish readiness. A successful account/network read is required. Explicit user rejection, lock state and an ambiguous broadcast result are distinct. A wallet failure without a transaction hash is treated as unknown, because the browser cannot independently establish whether it was submitted.

## Execution and recovery

The controller snapshots the reviewed calls, rechecks the deployment, enforces expiry and checks the exact available balance against input plus gas and storage caps. Its lifecycle is review, awaiting wallet, submitted, checking execution, refreshing positions, confirmed. Failed execution, rejected requests and unknown results remain separate.

Wallet broadcast success does not confirm execution. The RPC adapter normalizes either base64 or hex hashes into uppercase hex, then sends their byte representation as base64 on TM2's JSON-RPC wire. It checks the included transaction's `tx_result.ResponseBase.Error`, preserves the actual native event objects and exposes gas usage as exact strings. A missing execution result cannot become success.

Before opening Adena, the controller writes a signing-attempt record and reads it back. This record contains the reviewed native calls, a unique attempt memo, complete receipt expectations and immutable deployment/account context. If durable storage fails, the wallet is not opened. A returned hash promotes the attempt to a pending transaction; a failure detected before `DoContract` dispatch clears it. Every hashless result after dispatch retains the attempt across reloads and blocks another submission for that account, including an extension rejection response.

Adena 1.24.0 uses `TRANSACTION_REJECTED` as its approval popup's close response. A user can close that popup after broadcast has begun, so this response alone cannot establish that no transaction was sent. The implementation treats it as unresolved and offers the same query-only recovery or explicit wallet-inspection acknowledgment. This is based on the pinned extension's [popup-close handler](https://github.com/onbloc/adena-wallet/blob/1b6d371c9ee72d864e380438e2a6ae5daa5cc5c3/packages/adena-extension/src/inject/message/methods/common.ts#L174-L191), [DoContract fallback](https://github.com/onbloc/adena-wallet/blob/1b6d371c9ee72d864e380438e2a6ae5daa5cc5c3/packages/adena-extension/src/inject/message/methods/transaction.ts#L136-L156) and [approval broadcast order](https://github.com/onbloc/adena-wallet/blob/1b6d371c9ee72d864e380438e2a6ae5daa5cc5c3/packages/adena-extension/src/pages/popup/wallet/approve-transaction-main/index.tsx#L592-L618).

Activity offers query-only recovery with a hash obtained from wallet activity, or an explicit acknowledgment that the request was not submitted. Every new pending reference, including a hash immediately returned by Adena, must match the included transaction bytes, saved native calls and unique memo. The narrow bounded `native-transaction.ts` decoder supports the native `MsgCall` envelope this application emits. It rejects unsupported messages and malformed encodings. Adena may recalculate its gas fee during approval, so recovery compares the reviewed calls and storage caps while reporting the actual included fee separately. A user-edited memo cannot be silently matched to another attempt. Legacy hash-only references are explicitly labeled unbound rather than inheriting this stronger identity claim.

Neither balances nor positions are stored as authoritative state. Reload recovery calls exact-hash lookup and position refresh; it never calls the wallet. A pending reference blocks another submission for that account until checked. A timeout cannot trigger rebroadcast. Legacy trade references missing complete receipt expectations remain unresolved instead of being accepted with weaker checks.

`useLive` validates receipt conservation and the exact account, recipient, market, action, outcome, input, execution policy, minimum output, book limit and deadline. The same checks apply after reload. It rechecks a node height at or after inclusion and rereads complete positions for both sender and recipient. This matters for sales that return unmerged outcome tokens to the sender while paying collateral elsewhere. An omitted bank-query payload is an error; it does not become a zero balance.

## Simulation boundary

`simulateEncodedTransaction` calls Gno's native `.app/simulate` path. `simulation.ts` encodes the actual `std.Tx` and decodes its native Amino execution result, gas and storage events. This is separate from the router's economic quote. No private signing key is handled by the app, and simulation never broadcasts.

The review probes within the configured action and consensus gas ceilings, obtains the current `auth/gasprice`, and proposes measured gas plus 25% and 10,000 units. It rounds the corresponding fee up. A single-call storage cap narrows to the lesser of its reviewed ceiling and twice the measured deposit plus 10,000 ugnot. A second pass executes that exact proposed payload in temporary state. Multi-call caps remain separately reviewed because transaction-wide storage events do not reliably attribute costs to each message. Empty and zero native storage caps are rejected: empty selects the runtime default, while `0ugnot` is invalid.

A preview lasts 90 seconds and binds the deployment identity/anchor, runtime and protocol revisions, caller public key, calls, amounts, memo, fee, gas and caps. The controller requires a successful current preview, simulates the exact request again immediately before opening Adena, rechecks changing gas constraints, and checks expiry after balance reads. Failed, unavailable, expired or changed previews block signing.

A funded account may have no on-chain public key until its first transaction. The explicit **Verify public key with Adena** action requests an off-chain `SignArbitrary` challenge bound to origin, account, chain, purpose and a fresh nonce. The app verifies the exact document, secp256k1 signature and derived account address with pinned cryptographic dependencies. Wallet connection alone never triggers this signature request.

Observed start/end block heights are recorded because simulation queries can span blocks. A successful simulation is not a guarantee of future execution. Adena can also recalculate its final gas fee or limit during approval; included bytes remain the authority for actual charges. The local native probe checks successful and failing simulations without changes to coin balances, both shares, reserves or account sequence. See [deployment preflight](../../../docs/DEPLOYMENT-PREFLIGHT.md) for the separate checks needed on each public deployment.

## Historical reads

The pinned runtime's VM base-object store is not versioned by an ABCI query height. Current views are used for current balances; a requested past height must not be described as a historical balance proof. The history service replays bounded execution events, retains gaps and unknown accounting, and reconciles against current RPC state. [History accounting](../../../docs/HISTORY.md) documents its exact method and coverage limits.

## Source references

The wire interfaces were checked against primary source, rather than inferred from generic Cosmos or EVM wallet conventions:

- [Adena native transaction parameters at `ee9dd38d`](https://github.com/onbloc/adena-wallet/blob/ee9dd38d5f3860f085ec636d1f2222aa37591e10/packages/sdk/src/providers/adena-wallet/types/transactions.ts), including `networkInfo`.
- [Adena account/network methods](https://github.com/onbloc/adena-wallet/blob/ee9dd38d5f3860f085ec636d1f2222aa37591e10/packages/sdk/src/providers/adena-wallet/types/general.ts) and [provider implementation](https://github.com/onbloc/adena-wallet/blob/ee9dd38d5f3860f085ec636d1f2222aa37591e10/packages/sdk/src/providers/adena-wallet/adena-wallet.ts).
- [TM2 provider at `0aa57fdb`](https://github.com/gnolang/tm2-js-client/blob/0aa57fdbec90333757a661f01ddeff44a5762bba/src/provider/provider.ts) and [response adapters](https://github.com/gnolang/tm2-js-client/blob/0aa57fdbec90333757a661f01ddeff44a5762bba/src/provider/utility/adapters.ts).
- [Gno RPC result definitions at `a9d308e5`](https://github.com/gnolang/gno/blob/a9d308e52cfb7935e4462b68a004b83edfc394f3/tm2/pkg/bft/rpc/core/types/responses.go).

Focused regression tests cover amount precision, primitive JSON values, bank/transaction decoding, deployment mismatch, context changes, wallet errors, immutable review data, failed execution, durable signing attempts and reload recovery. Runtime wire probes decoded actual CLI-signed buy/sell transactions, and the full suite plus native round trip passed with all three Gno binaries built from the same pinned revision. These checks do not substitute for the [real Adena extension acceptance run](../../../tests/acceptance/README.md) or compatibility testing on a deployed Onyx instance.
