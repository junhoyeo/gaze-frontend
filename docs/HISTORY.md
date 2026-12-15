# Live transaction history, ownership, charts, and P&L

The optional history service indexes the configured Gno deployment independently of the browser. It reads every included block and transaction result, including calls initiated through gnokey, another frontend, or another account. It persists raw included transaction bytes, executed protocol events, execution-checkpoint observations, owner discovery, and accounting checkpoints in SQLite. Live spendable balances, quotes, transaction success, and signing readiness continue to come directly from the configured RPC.

## Run

Use the same anchored deployment manifest as the frontend and the pinned protocol with the versioned accounting and AMM checkpoint events.

```sh
# Catch up to a fixed head captured at process start, then exit.
bun tools/indexer/index.ts \
  --manifest ../gazeprotocol/build/live/deployment.json \
  --db ./build/history.sqlite \
  --once

# Persistently follow the node and expose the read-only API.
bun tools/indexer/index.ts \
  --manifest ../gazeprotocol/build/live/deployment.json \
  --db ./build/history.sqlite \
  --listen 127.0.0.1:8788 \
  --cors http://localhost:4321,http://127.0.0.1:4321
```

Set `historyUrl` in the frontend deployment manifest to `http://127.0.0.1:8788`, or to a browser-reachable HTTPS service for a shared deployment. The protocol fixture seeder supports `--history-url`. No wallet keys, signing API, broadcast method, third-party database, or cloud service is needed by the indexer.

The service defaults to a scan from block 1. `--from-height` explicitly chooses a later backfill boundary. A later start does not establish an older acquisition basis; a preexisting market without its creation/checkpoints stops coverage with an explicit backfill gap. Increasing `--batch-size`, `--max-markets`, `--max-owners` adjusts explicit resource budgets. Exceeding a budget stops the contiguous scan with an exposed gap instead of omitting positions. The HTTP page limit is 1–100, response budget is 4 MB, and CORS is restricted to configured exact origins. Start behind a reverse proxy when remote HTTPS is needed.

## Source and runtime contract

The pinned Gno runtime is `9956370d367859acac54491ab8b6a57022ed8662`. Its [RPC route registry](https://github.com/gnolang/gno/blob/9956370d367859acac54491ab8b6a57022ed8662/tm2/pkg/bft/rpc/core/routes.go) provides `block`, `block_results`, and exact-hash `tx`. The indexer does not require `tx_search`, subscriptions, or a browser-stored transaction list. The [`ABCIResponses` representation](https://github.com/gnolang/gno/blob/9956370d367859acac54491ab8b6a57022ed8662/tm2/pkg/bft/state/store.go) supplies `deliver_tx` results in block transaction order.

For each block, the implementation verifies the chain ID, height, parent hash, block hash, transaction/result count, and native execution result. Transaction hashes are recomputed from included native bytes with SHA-256. A failed transaction remains visible with its error and native fee; its business events do not change the accounting ledger. Events are accepted only from manifest realms. Native envelopes are decoded without assuming all messages are MsgCall: MsgRun, package publication, bank sends, and unknown message types remain represented. Unsupported messages never invent a caller or acquisition cost.

### Historical contract queries are not an archive on this runtime

The native integration run established a stronger limitation than header metadata alone. A `vm/qeval_json` request for an earlier height returns the **current** realm objects on this pinned build. The SDK provides versioned main-store reads, but Gno realm objects use a separate base store. [`gnoland/app.go`](https://github.com/gnolang/gno/blob/9956370d367859acac54491ab8b6a57022ed8662/gno.land/pkg/gnoland/app.go) mounts that base store using `dbadapter`; its [`LoadVersion`](https://github.com/gnolang/gno/blob/9956370d367859acac54491ab8b6a57022ed8662/tm2/pkg/store/dbadapter/store.go) does not restore an older version. [`gnolang/store.go`](https://github.com/gnolang/gno/blob/9956370d367859acac54491ab8b6a57022ed8662/gnovm/pkg/gnolang/store.go) loads and replaces realm objects through this base store. [`handleQueryCustom`](https://github.com/gnolang/gno/blob/9956370d367859acac54491ab8b6a57022ed8662/tm2/pkg/sdk/baseapp.go) also uses the latest block header for query execution context.

The failed first native backfill preserved the evidence: historical requests for two different earlier heights returned identical latest wallet shares and reserves; an earlier lifecycle market query already showed the later resolved state. The explicit-time vault read correctly rejected a timestamp older than its stored clock. Relaxing that check or trusting the returned `observedHeight` would fabricate history.

The production index therefore reconstructs historical positions from successful execution events, with **no historical qeval dependency**. Versioned share ownership events supply wallet quantities. Bounded book global/cycle/owner checkpoints and vault global/owner checkpoints supply the exact product-sum accounting state. Changed scale entries are merged into the persisted replay state; reset markers clear obsolete indices. The read-only formulas preserve the protocol's rounding, cycle and unpaid-payout caps. No on-chain holder iteration is required.

AMM `PoolSnapshot` events supply actual reserves, the selected fee lane, price accumulators, close state and observed block. Historical marks require the router's explicit pool selection; an arbitrary first-created AMM pool is not a canonical market price. Vault reward awards follow recorded pot/exposure state. Before a natural close is frozen, the recorded accumulator, share-time indices and actual block time reconstruct the same closed-market award as the protocol.

Current-only views remain the independent reconciliation source. The verifier compares replayed positions to fresh wallet, complete paginated maker and vault reads, and rejects intervening application transactions. A missing checkpoint, unavailable block/result, reset or incompatible schema leaves a visible gap; the service does not backfill with latest balances. The bounded `FrontendVaultAccountingAtJSON` helper cannot make current-only realm storage historical.

The default scan begins at block 1. The [Gno RPC documentation](https://docs.gno.land/resources/rpc-endpoints/) identifies genesis transaction results separately at `block_results` height 0; this implementation does not assume that a height-1 scan includes genesis actions or that `block(0)` has equivalent semantics. A witnessed post-genesis market creation establishes its zero opening share supply. A preexisting/genesis market lacks that evidence and must not receive a fabricated opening basis. Every catch-up pass compares the current catalogue with witnessed market creations, including untouched markets; missing creation evidence leaves incomplete coverage even if no later trade touches the market. Whole-chain fee completeness is accordingly conservative, while indexed interval fees remain exact where attribution is known.

## Deployment identity, restart, and rollback

The database binds its schema, exact protocol and Gno revisions, realm set, deployment ID, chain ID, immutable anchor height/hash, and scan start. Opening it with a different binding fails. The scanner verifies the deployment anchor before reading new blocks. A local reset that reuses the chain ID cannot reuse an old database unnoticed.

Blocks, transactions, participant links, market observations, fee totals, and account checkpoints commit atomically. On a parent/hash change after the immutable anchor, the scanner finds a common ancestor within its configured rollback budget and removes later block-dependent records using foreign-key cascades. A restart resumes from the last complete block. A change to the immutable anchor preserves the database and stops; use the new deployment manifest and a separate database.

`continuous` means every block in the declared scan interval has been processed. `caughtUp` compares the scan head with the node head observed during that pass. Neither flag guarantees a known opening acquisition cost, a complete pre-boundary history, or independent verification of the RPC provider. Per-position basis and provenance remain separate.

## Ownership discovery and complete positions

Versioned `ShareMint`, `ShareBurn`, and `ShareTransfer` events from the configured shares realm discover ordinary wallet holders. NO token IDs are mapped from actual market metadata. Router and pooled book events identify source owners, recipients, sides, and pools. The scanner excludes the protocol's custody realm accounts from user positions.

Each affected market reconstructs all previously discovered owners as well as newly observed participants from execution checkpoints. That captures passive fills and settlement affecting a maker or vault depositor who did not sign the taker transaction. Maker history retains each observed pooled position and its cycle. Independent current-state reconciliation uses cursor-paginated `FrontendBookPositionsJSON`; the older global 100-entry view is not treated as a complete inventory. Page-budget exhaustion is an error, not a silently truncated portfolio.

The accounting share totals are:

- Wallet outcome shares.
- Vault outcome inventory owned by the account.
- Remaining ask inventory.
- Shares acquired by bid positions but not yet claimed.

Separate collateral is the sum of pending vault proceeds/rewards, pending ask proceeds, and unspent bid collateral. That amount is an asset, not automatically profit. Wallet GNOT is intentionally outside market share valuation. The latest wallet, vault, and book balances still come from the frontend's independent chain reads.

The economic portfolio scope is the outcome-share, book, and vault position model. An AMM liquidity-provider token is a different asset class and is not valued as a directional outcome position. Unrecognized economic mutations remain in transaction history and cause quantity/provenance reconciliation to make affected accounting unknown where necessary.

## Accounting policy

The method identifier is `block-weighted-average-v1`. It is an explicit investment display convention, not a tax calculation. All quantities and costs use arbitrary-precision integers. Public APIs use canonical decimal strings; neither SQLite floating-point sums nor JavaScript `number` represent asset amounts.

1. Start with the preceding account/market inventory and remaining acquisition cost.
2. Add all observed acquisitions in a block. Compute the period's weighted-average inventory cost.
3. Carry proportional cost for ownership transfers in execution-event order.
4. Remove cost proportionally for disposals; disposing the entire remainder removes its exact remaining cost, conserving rounding.
5. Compare the resulting economic quantities against independent event-reconstructed wallet/vault/book snapshots. A mismatch does not create an invented balancing trade. Affected basis and lifetime realized P&L become unknown, with a reason.

A complete-set split allocates half the collateral cost to each outcome; an odd raw unit goes to YES. The two costs always sum to the original input. An ordinary buy assigns actual spent input, after refund, to the desired shares. A mixed buy with a mint leg assigns the mint leg's opposite-side half to the opposite vault asset and the rest of the cost to the desired shares. Recipients of a funded buy or split receive the actual acquisition basis; an ordinary ownership transfer carries the sender's known proportional basis without treating the transfer as a sale.

### Custody, passive fills, and claims

Moving shares into a book or vault changes custody, not economic ownership. Deposit, withdrawal, migration, and claim events supply container flows. Comparing those flows with before/after execution-checkpoint state reconstructs passive trading:

| Container | Quantity acquired/disposed | Collateral recognized |
| --- | --- | --- |
| Ask | Previous remaining + deposits − withdrawals − new remaining | New pending + claims − previous pending |
| Bid | New acquired shares + share claims − previous acquired shares | Previous collateral + deposits − withdrawals − new collateral |
| Vault side | Previous shares + deposits − withdrawals − new shares | New exact sale pending + sale claims − previous exact sale pending |

Vault reward income uses its separately attributed per-side reward accumulator and claimed reward amounts. It is never labeled trading sale profit. Claiming proceeds already recognized at a fill does not recognize the profit a second time. Unspent bid collateral is never charged as acquisition cost until a fill consumes it. Maker migration preserves the position's acquisition history.

Redemption disposes winning shares at the actual net payout from the executed event. Losing shares can remain held at a zero settlement mark; their remaining acquisition cost remains an unrealized loss until disposal. Finalizing vault winning inventory attributes sale/redemption proceeds through the exact vault accounting change. Settlement claims and rewards remain distinct.

### Unknown means unknown

An incoming transfer with unknown sender basis cannot receive a fabricated zero acquisition cost. A scan beginning with existing inventory does not infer past trades from the current balance. A legacy vault claim without a sale/reward split does not become exact reward income. Direct operations whose existing events cannot unambiguously allocate cost also retain an explicit reason.

The AMM merge solver can return opposite-side residual shares on a routed sale. The receipt proves their quantity but does not establish a separate observed acquisition-cost allocation for that residual. The index marks both that residual basis and the sale's realized P&L attribution unknown. Returned selected-side shares stay held; the requested sale amount is never assumed to have been extinguished in full.

Current remaining basis can become known again after all unknown inventory on a side is disposed and a later known acquisition is made. Lifetime realized P&L remains unavailable if a historical disposal had unknown basis. A known current basis therefore does not imply a known lifetime P&L.

### Fees and valuation

Realized trading P&L equals attributed disposal proceeds minus allocated acquisition cost. Rewards are a separate accumulated field. Native gas fee, storage deposit, and actual non-withheld storage refund are separately reported. Multi-market transaction costs are not arbitrarily split among markets; the market flag exposes incomplete attribution while the account's identified fee-payer totals remain exact. Fee-payer attribution requires the first native message's known caller. Storage events do not identify a payer per message; a transaction with different or unknown callers makes account storage attribution incomplete, and those ambiguous amounts are not assigned arbitrarily.

Unrealized P&L compares remaining acquisition cost with a committed pool spot valuation, or gross winning settlement value after resolution. It is an indicative mark. It excludes the cost of moving through liquidity, future settlement fees, and future gas/storage. No spot is invented when the market has no usable price. `markedPositionValueRaw` adds the separately identified collateral assets to the share mark without calling that collateral profit.

## Historical charts

`points` are committed execution-event pool spot observations with the actual block timestamp, reserves, and resolved outcome. The series is sampled only when the selected pool emits a checkpoint. The intended interpolation is a step series. It is not an OHLC candle stream, an interpolation of missing trades, or a reproduction of the practice simulator.

`trades` come from actual validated router execution receipts. Their collateral, shares, aggregate ratio, height, hash, account, and recipient are preserved. `priceKind: "directional-execution"` identifies a directional execution ratio. A receipt that also creates opposite vault inventory has `priceKind: "combined-input-ratio"` and `oppositeVaultSharesRaw`; its input/desired-share ratio must not be plotted or marketed as a directional acquisition price or payout multiple. The market spot series remains available independently.

## HTTP and frontend interfaces

| Resource | Parameters | Purpose |
| --- | --- | --- |
| `GET /v1/status` | — | Bound identity, coverage, index counts, accounting method |
| `GET /v1/accounts/:address` | `market`, `cursor`, `positionsCursor`, `limit` | Transactions, market positions, provenance, fee totals |
| `GET /v1/markets/:id` | `cursor`, `tradesCursor`, `limit` | Committed spot series and actual receipt observations |

Account transaction cursors are exclusive `height:index` pairs; positions have their own market-ID cursor. Market prices move backward by observed block. Receipts have an independent exclusive `height:transactionIndex:receiptIndex` cursor and `tradesNextCursor`, so even multiple identical routed calls in a single transaction remain distinct. Their stable identity is `hash:receiptIndex`. Both arrays are limited to 100 and are chronological within a page. Limits bound HTTP pages, not historical ownership discovery. All database filters are parameterized.

`src/live/history/client.ts` validates the deployment binding, amount strings, transaction/native-call shape, requested owner/market, cost-basis consistency, receipt price semantics, response sizes, and coverage before returning data to presentation components. A disabled, unavailable, or lagging history service does not disable independent live balances and trading.

## Validation

```sh
bun test tests/live-history.test.ts tests/live-history-replay.test.ts

# Independent native comparison, after an indexed local fixture run:
bun tools/indexer/verify.ts \
  ../gazeprotocol/build/live/deployment.json \
  ./build/history.sqlite ./build/history-evidence \
  <disposable-buyer-address> <disposable-maker-address>
```

The focused tests cover captured native bytes, realm address derivation, block/result identity, large exact amounts, buy/partial-sale/reload accounting, split/merge cost conservation, passive maker and vault fills, claims, recipient basis carryover, unknown provenance, SQLite rollback, paging, service identity, and malformed response rejection. The native verifier requires nonempty indexed positions and transactions for each acceptance account. It compares economic positions with fresh current-only portfolio/book/vault queries and independent shares-realm balances, preserves each current read's own height/time, then cross-checks indexed transaction bytes, heights, and execution outcomes through exact-hash RPC lookups. It separately demonstrates the historical-query limitation using a past execution checkpoint that differs from current state. The protocol fixture scripts separately retain gnokey queries. Acceptance evidence must still distinguish native disposable-account signing from a real browser Adena acceptance run.

## Recorded local acceptance: 2026-12-14

[Native history evidence](evidence/native-history-2026-12-14.json) records source digest `d6c02366e5b4bd00e0e24ebb25871b64b34927b6e54edc9025b124be21fd80f7`, local validation snapshot `3307164730092e21e51a612468b9977621542c6b`, and the pinned Gno revision above. The run indexed 90 consecutive blocks, 43 included transactions, 3 markets and 3 accounts. Thirteen independent checks reconciled five account/market positions, exact transaction lookups and current query consistency. All five positions had known acquisition basis and no unexplained accounting gap in this fixture.

The resolved lifecycle fixture separately reconciled 1,000,000 raw funded rewards, attributed as 200,000 YES-side and 800,000 NO-side rewards. The remaining position, book and vault quantities matched current queries. The history service then reached height 94 and passed deployment identity, continuous coverage, caught-up status and exact-origin CORS checks during the deployment preflight. These are local native results; the real browser-wallet, public testnet and elapsed-time cooldown acceptance gates remain separate.

The native replay regression fixture retains all 43 original included transaction byte strings and successful checkpoint events. Its test recomputes every transaction hash and reconstructs all five positions against the independently queried final wallet, maker and vault components. The complete focused history suite passes 30 tests and 162 assertions. To refresh the retained inputs after another independently verified run:

```sh
bun tools/indexer/export-replay-fixture.ts \
  ./build/deployment.json ./build/history.sqlite \
  ./build/history-evidence/history-verification.json \
  tests/fixtures/live/native/history-replay.json
```

This exporter requires matching successful verification and deployment identity. It reads through that proof's recorded index height; later empty-block service catch-up does not change the replay evidence boundary.
