# Live wallet and RPC boundary

This directory contains browser-safe native Gno adapters. Practice state is not imported here. `bigint` represents asset quantities; decimal strings cross the contract and storage boundaries. Adena's numeric gas fields are converted only after a safe-integer bound.

## Deployment identity

`validateManifest` requires explicit realm paths, collateral denomination, share scale, full protocol/runtime commit IDs, gas fee, gas limit and per-message storage cap. A remote RPC must use HTTPS. A loopback development RPC may use HTTP.

`RpcClient.verifyDeployment` checks the actual chain ID, synchronization state, `vm/qeval_json` primitive decoding and the router's `FrontendVersionJSON()` contract. Its immutable block anchor must match before signing is enabled. Reads can run without an anchor. The launcher must generate a fresh deployment ID and an anchor after package publication and fixture initialization. A reused local chain ID alone is insufficient.

The manifest's commit IDs are deployment provenance; the browser does not independently rebuild packages or attest their source. Publish a manifest only after the matching runtime and protocol pass deployment acceptance.

## Wallet adapter

`getAdenaAdapter()` is called after hydration. One provider event bridge handles account/network changes; React subscribers can unsubscribe without registering additional extension listeners. Focus and visibility changes trigger resynchronization, and stale asynchronous account reads cannot overwrite newer ones.

The adapter uses Adena's injected native API directly. A request contains `/vm.m_call` messages with string arguments, exact `send` and `max_deposit` coin strings, and explicit `networkInfo`. Immediately before `DoContract`, the adapter rechecks account, chain and RPC endpoint. `DoContract` performs signing and broadcasting once; there is no preceding `SignTx` request.

Connection approval alone does not establish readiness. A successful account/network read is required. Explicit user rejection, lock state and an ambiguous broadcast result are distinct. A wallet failure without a transaction hash is treated as unknown, because the browser cannot independently establish whether it was submitted.

## Execution and recovery

The controller snapshots the reviewed calls, rechecks the deployment, enforces expiry and checks the exact available balance against input plus gas and storage caps. Its lifecycle is review, awaiting wallet, submitted, checking execution, refreshing positions, confirmed. Failed execution, rejected requests and unknown results remain separate.

Wallet broadcast success does not confirm execution. The RPC adapter normalizes either base64 or hex hashes into uppercase hex, then sends their byte representation as base64 on TM2's JSON-RPC wire. It checks the included transaction's `tx_result.ResponseBase.Error`, preserves the actual native event objects and exposes gas usage as exact strings. A missing execution result cannot become success.

Only unresolved transaction references and their immutable deployment/account context are retained in browser storage. Neither balances nor positions are stored as authoritative state. Reload recovery calls exact-hash lookup and position refresh; it never calls the wallet. A pending reference blocks another submission for that account until checked. A timeout cannot trigger rebroadcast. If the wallet did not return any hash, the user must inspect wallet activity; the application cannot invent a recoverable reference.

`useLive` validates receipt conservation and its account/recipient/market binding, rechecks a node height at or after inclusion, and rereads complete positions for both sender and recipient. This matters for sales that return unmerged outcome tokens to the sender while paying collateral elsewhere.

## Simulation boundary

`simulateEncodedTransaction` accepts actual protobuf transaction bytes and returns the node's encoded simulation result. The current UI does not encode an unsigned transaction for automatic simulation, and it says so before signing. Its gas limit and maximum storage charge are explicit deployment settings. Do not label a quote as a simulated transaction or a gas estimate. Wiring a tested encoder and execution-result decoder is a separate acceptance item.

## Source references

The wire interfaces were checked against primary source, rather than inferred from generic Cosmos or EVM wallet conventions:

- [Adena native transaction parameters at `ee9dd38d`](https://github.com/onbloc/adena-wallet/blob/ee9dd38d5f3860f085ec636d1f2222aa37591e10/packages/sdk/src/providers/adena-wallet/types/transactions.ts), including `networkInfo`.
- [Adena account/network methods](https://github.com/onbloc/adena-wallet/blob/ee9dd38d5f3860f085ec636d1f2222aa37591e10/packages/sdk/src/providers/adena-wallet/types/general.ts) and [provider implementation](https://github.com/onbloc/adena-wallet/blob/ee9dd38d5f3860f085ec636d1f2222aa37591e10/packages/sdk/src/providers/adena-wallet/adena-wallet.ts).
- [TM2 provider at `0aa57fdb`](https://github.com/gnolang/tm2-js-client/blob/0aa57fdbec90333757a661f01ddeff44a5762bba/src/provider/provider.ts) and [response adapters](https://github.com/gnolang/tm2-js-client/blob/0aa57fdbec90333757a661f01ddeff44a5762bba/src/provider/utility/adapters.ts).
- [Gno RPC result definitions at `a9d308e5`](https://github.com/gnolang/gno/blob/a9d308e52cfb7935e4462b68a004b83edfc394f3/tm2/pkg/bft/rpc/core/types/responses.go).

Focused regression tests cover amount precision, primitive JSON values, bank/transaction decoding, deployment mismatch, context changes, wallet errors, immutable review data, failed execution and reload recovery. Runtime wire probes also decoded actual CLI-signed buy/sell transactions. Those checks do not substitute for the real Adena extension acceptance run or compatibility testing on the selected pinned runtime and Onyx deployment.
