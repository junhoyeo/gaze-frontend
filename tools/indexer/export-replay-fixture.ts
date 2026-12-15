#!/usr/bin/env bun
/** Retain native checkpoint inputs only after independent current-state verification. */
import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { validateManifest } from '../../src/live/core/manifest';
import { HistoryStore } from './store';
import type { HistoryTransaction } from '../../src/live/history/types';
const [manifestPath, dbPath, proofPath, outputPath] = Bun.argv.slice(2);
if (!manifestPath || !dbPath || !proofPath || !outputPath) throw new Error('Usage: bun tools/indexer/export-replay-fixture.ts MANIFEST DB VERIFIED_EVIDENCE OUTPUT');
const manifestInput = await Bun.file(manifestPath).json(), manifest = validateManifest(manifestInput);
const proof = await Bun.file(proofPath).json();
const store = new HistoryStore(dbPath, manifest);
try {
  if (proof.verified !== true || JSON.stringify(proof.identity) !== JSON.stringify(store.identity) || proof.sourceDigest !== manifestInput.sourceDigest) throw new Error('Native fixture requires matching successful independent verification.');
  const through = BigInt(proof.status.coverage.throughHeight);
  const checks = proof.checks.filter((check: { kind: string }) => check.kind === 'position');
  if (!checks.length) throw new Error('Native fixture cannot be empty.');
  const txRows = store.db.query('SELECT json FROM txs WHERE height<=? ORDER BY height,idx').all(through) as { json: string }[];
  const transactions = txRows.map(row => JSON.parse(row.json) as HistoryTransaction);
  const byHeight = new Map<string, HistoryTransaction[]>();
  for (const tx of transactions) byHeight.set(tx.height, [...(byHeight.get(tx.height) ?? []), tx]);
  const rows = store.db.query('SELECT height,hash,timestamp FROM blocks WHERE height<=? ORDER BY height').all(through) as { height: bigint; hash: string; timestamp: string }[];
  const fixture = { schemaVersion: 1, kind: 'native-execution-checkpoint-replay', identity: store.identity, sourceDigest: manifestInput.sourceDigest, realms: manifest.realms,
    throughHeight: through.toString(), blocks: rows.map(row => ({ ...row, height: row.height.toString(), transactions: byHeight.get(row.height.toString()) ?? [] })),
    expected: checks.map((check: { account: string; marketId: string; authoritative: unknown; indexed: unknown }) => ({ account: check.account, marketId: check.marketId, authoritative: check.authoritative, indexed: check.indexed })),
    provenance: 'Actual included native bytes/events; final quantities independently queried from the pinned local node. Disposable fixture accounts, no browser signing claim.' };
  await mkdir(dirname(resolve(outputPath)), { recursive: true }); await Bun.write(resolve(outputPath), JSON.stringify(fixture) + '\n');
  console.log(JSON.stringify({ output: resolve(outputPath), transactions: transactions.length, blocks: rows.length, positions: checks.length }));
} finally { store.close(); }
