# Live browser transport fixtures

`node.ts` implements a deterministic **test double**, outside the application
bundle. The Playwright test serves the real static frontend and injects a fake
Adena provider that sends native messages to this fixture. It verifies hydration,
request serialization, account and network binding, receipt decoding, position
refresh, reload recovery, quote invalidation, explicit vault consent, and failure
states across the actual browser components.

The wire shapes come from `gauge-live-v1` views and receipts in the companion
protocol change, Gno `vm/qeval_json` primitive TypedValues, native RPC
`ResponseBase`, and Adena's documented `DoContract` response envelope. It includes
sale leftovers on both outcomes specifically to detect a client that decrements
the requested quantity instead of querying the ledger.

This test does **not** sign a transaction, execute Gno code, prove arithmetic in
the protocol, or establish compatibility with an installed Adena extension or
Onyx. Real browser-wallet and independent CLI acceptance are separate gates in
the integration plan. Never use these fixtures as a live deployment manifest.

## Native transport samples

The six JSON files under `native/` are unmodified RPC response envelopes captured
on December 14, 2026 from the companion protocol working tree's local-node smoke
check, using native `gnokey` calls. They are independent of the browser test
double. The observed reference flow spent 10,000,000 ugnot for 19,827,462 YES raw
units, sold a requested 9,913,731 raw units with 1 YES raw unit returned, and
requeried 9,913,732 YES raw units and 0 NO. The data regression test decodes the
actual Amino typed-string query results and exact-hash execution events.

These samples establish compatibility of the frontend decoder with those local
node responses. They do not establish a browser-wallet signature or close the
separate requirement to validate all tooling on one pinned runtime.
