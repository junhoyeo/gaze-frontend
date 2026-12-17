#!/usr/bin/env bun
/** Compare replayed history with independent CURRENT native state; never broadcasts. */
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { validateManifest } from '../../src/live/core/manifest';
import { RpcClient } from '../../src/live/core/rpc';
import { gnoString, normalizeTxHash, txHashToBase64 } from '../../src/live/core/encoding';
import { decodePosition, decodeVaultAccounting, decodeBookPositionPage, decodeMarket } from '../../src/live/data/schema';
import { makeSnapshot, encodeCheckpoint } from '../../src/live/history/accounting';
import { HistoryClient } from '../../src/live/history/client';
import { LiveApi } from '../../src/live/data/api';
import { HistoryStore } from './store';
import { historyHandler } from './server';

const [manifestPath, databasePath, outputPath, ...accounts] = Bun.argv.slice(2);
if (!manifestPath || !databasePath || !outputPath || !accounts.length) throw new Error('Usage: bun tools/indexer/verify.ts MANIFEST DB OUTPUT ACCOUNT [ACCOUNT...]');
const manifestInput = await Bun.file(manifestPath).json();
const manifest = validateManifest(manifestInput);
const store = new HistoryStore(databasePath, manifest), rpc = new RpcClient(manifest.rpcUrl);
const client = new HistoryClient(manifest, 'http://127.0.0.1:8788', (async (url: string | URL | Request) => historyHandler(store)(new Request(url))) as typeof fetch);
const evidence: Record<string, unknown> = { identity: store.identity, sourceDigest: manifestInput.sourceDigest ?? null, checks: [] }, checks = evidence.checks as Record<string, unknown>[];
try {
  const status = await client.status(); evidence.status = status;
  if (!status.coverage.continuous) throw new Error('Cannot accept a history index with gaps.');
  const height = status.coverage.throughHeight;
  await rpc.verifyDeployment(manifest);
  const api = new LiveApi(rpc, manifest);
  const read = (expression: string) => rpc.evaluateJSON(manifest.realms.router, expression);
  evidence.reconciliationStart = await rpc.status();
  for (const account of accounts) {
    let positionsCount = 0, transactionsCount = 0;
    let positionsCursor: string | undefined;
    do {
      const page = await client.account(account, { positionsCursor, limit: 100 });
      for (const indexed of page.positions) {
        positionsCount++;
        const args = `${gnoString(indexed.marketId)}, address(${gnoString(account)})`;
        const position = decodePosition(await read(`FrontendPositionJSON(${args})`));
        const vault = decodeVaultAccounting(await read(`FrontendVaultAccountingJSON(${args})`));
        const book = [], bookReads: { observedHeight: string; observedAt: string }[] = []; let cursor = '';
        for (let page = 0; page < 1000; page++) {
          const b = decodeBookPositionPage(await read(`FrontendBookPositionsJSON(address(${gnoString(account)}), ${gnoString(cursor)}, 100)`)); book.push(...b.positions); bookReads.push({ observedHeight: b.observedHeight.toString(), observedAt: b.observedAt.toString() });
          if (!b.hasMore) break; if (!b.nextCursor || b.nextCursor === cursor) throw new Error('Maker cursor failed to advance.'); cursor = b.nextCursor;
          if (page === 999) throw new Error('Verification maker budget exceeded.');
        }
        const orderReads: { observedHeight: string; observedAt: string }[] = [];
        if (api.unifiedOrders) {
          position.orders = [];
          for (let page = 0, offset = 0; page < 1000; page++) {
            const orders = await api.orders(account, offset, 100, indexed.marketId);
            position.orders.push(...orders.orders);
            orderReads.push({ observedHeight: orders.observedHeight.toString(), observedAt: orders.observedAt.toString() });
            if (orders.nextOffset === null) break;
            if (orders.nextOffset <= offset) throw new Error('Order cursor failed to advance.');
            if (page === 999) throw new Error('Verification order budget exceeded.');
            offset = orders.nextOffset;
          }
        }
        const current = makeSnapshot(position, vault, book);
        if (indexed.reasons.some(reason => /Indexed economic|custody deltas|disposal exceeds/.test(reason))) throw new Error('Native accounting has an unexplained gap: ' + indexed.reasons.join(' '));
        if (indexed.yesRaw !== current.yes.toString() || indexed.noRaw !== current.no.toString() || indexed.collateralRaw !== current.collateral.toString()) throw new Error(`Indexed economic position differs from native state: ${account}/${indexed.marketId}`);
        const market = decodeMarket(await read(`FrontendMarketJSON(${gnoString(indexed.marketId)})`));
        const walletYes = await rpc.evaluate(manifest.realms.shares, `BalanceOf(address(${gnoString(account)}), ${gnoString(market.yesId)}).String()`);
        const walletNo = await rpc.evaluate(manifest.realms.shares, `BalanceOf(address(${gnoString(account)}), ${gnoString(market.noId)}).String()`);
        if (walletYes !== position.walletYes.toString() || walletNo !== position.walletNo.toString()) throw new Error('Independent token balance differs from router portfolio view.');
        const chart = await client.market(indexed.marketId);
        checks.push({ kind: 'position', account, marketId: indexed.marketId, indexedThroughHeight: height, observedCurrentReads: { position: { height: position.observedHeight.toString(), time: position.observedAt.toString() }, vault: { height: vault.observedHeight.toString(), time: vault.observedAt.toString() }, book: bookReads, orders: orderReads }, indexed, authoritative: { yes: current.yes.toString(), no: current.no.toString(), collateral: current.collateral.toString(), walletYes, walletNo, snapshot: JSON.parse(encodeCheckpoint(current)) }, historicalPoints: chart.points.length, actualReceipts: chart.trades.length });
      }
      positionsCursor = page.positionsNextCursor ?? undefined;
    } while (positionsCursor);
    let cursor: string | undefined;
    do {
      const page = await client.account(account, { cursor, limit: 100 });
      transactionsCount += page.transactions.length;
      for (const tx of page.transactions) {
        const native = await rpc.request('tx', { hash: txHashToBase64(tx.hash), prove: false }) as { hash: string; height: string; tx: string; tx_result: { ResponseBase: { Error: unknown } } };
        if (normalizeTxHash(native.hash) !== tx.hash || native.height !== tx.height || native.tx !== tx.txBytes || (native.tx_result.ResponseBase.Error === null) !== tx.success) throw new Error('Independent exact-hash lookup differs from block-indexed transaction.');
      }
      checks.push({ kind: 'transactions', account, count: page.transactions.length, beforeCursor: cursor ?? null }); cursor = page.nextCursor ?? undefined;
    } while (cursor);
    if (!positionsCount || !transactionsCount) throw new Error(`Acceptance account ${account} has no indexed positions or transactions.`);
    checks.push({ kind: 'acceptance-account-presence', account, positions: positionsCount, transactions: transactionsCount });
  }
  await verifyHistoricalLimit(store, rpc, manifest, checks, height);
  evidence.verified = true; await mkdir(resolve(outputPath), { recursive: true });
  await Bun.write(resolve(outputPath, 'history-verification.json'), JSON.stringify(evidence, null, 2) + '\n');
  console.log(JSON.stringify({ verified: true, checks: checks.length, output: resolve(outputPath, 'history-verification.json') }));
} finally { store.close(); }
async function verifyHistoricalLimit(store: HistoryStore, rpc: RpcClient, manifest: ReturnType<typeof validateManifest>, checks: Record<string, unknown>[], height: string) {
  let demonstrated = false;
  for (const state of store.latestMarkets()) {
    const row = store.db.query('SELECT height,json FROM prices WHERE market=? ORDER BY height LIMIT 1').get(state.market.id) as { height: bigint; json: string } | null;
    if (!row || row.height >= BigInt(height)) continue;
    const old = JSON.parse(row.json) as Record<string, unknown>, expression = `FrontendMarketJSON(${gnoString(state.market.id)})`;
    const requested = await rpc.evaluateJSON<Record<string, unknown>>(manifest.realms.router, expression, row.height.toString());
    const current = await rpc.evaluateJSON<Record<string, unknown>>(manifest.realms.router, expression);
    const fields = ['reserveYesRaw', 'reserveNoRaw', 'resolved'];
    const changed = fields.filter(field => old[field] !== current[field]); if (!changed.length) continue;
    for (const field of fields) if (requested[field] !== current[field]) throw new Error('Pinned runtime historical semantics changed; review archive support.');
    checks.push({ kind: 'historical-query-limit', requestedHeight: row.height.toString(), reportedHeaderHeight: requested.observedHeight, marketId: state.market.id,
      changedFields: changed, actualHistoricalEventCheckpoint: old, requestedState: Object.fromEntries([...fields, 'observedHeight', 'observedAt'].map(field => [field, requested[field]])), currentState: Object.fromEntries([...fields, 'observedHeight', 'observedAt'].map(field => [field, current[field]])), historicalRequestReturnsCurrent: true,
      semantics: 'VM realm objects are current-only. History is reconstructed from immutable execution checkpoints.' });
    demonstrated = true; break;
  }
  if (!demonstrated) throw new Error('Native proof needs a market with different historical and current state.');
  const finish = await rpc.status();
  if (BigInt(finish.height) - BigInt(height) > 1000n) throw new Error('Verification head advanced beyond the bounded consistency window.');
  for (let h = BigInt(height) + 1n; h <= BigInt(finish.height); h++) {
    const block = await rpc.request('block', { height: h.toString() }) as { block: { data: { txs?: unknown[] } } };
    if (block.block.data.txs?.length) throw new Error('Transactions arrived after the index head. Catch up and verify again.');
  }
  checks.push({ kind: 'current-state-consistency', indexedThroughHeight: height, checkedThroughHeight: finish.height, interveningTransactions: 0 });
}
