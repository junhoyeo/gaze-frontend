#!/usr/bin/env bun
import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { validateManifest } from '../../src/live/core/manifest';
import { HistoryStore } from './store';
import { HistoryScanner } from './scanner';
import { historyHandler } from './server';

const argv = Bun.argv.slice(2), flags = new Map<string, string>();
let once = false;
for (let i = 0; i < argv.length; i++) {
  const key = argv[i]!;
  if (key === '--once') { once = true; continue; }
  if (key === '--help') { console.log('bun tools/indexer/index.ts --manifest PATH --db PATH [--once] [--from-height 1] [--listen 127.0.0.1:8788] [--cors http://localhost:4321] [--batch-size 100]'); process.exit(0); }
  if (!['--manifest', '--db', '--from-height', '--listen', '--cors', '--batch-size', '--max-markets', '--max-owners'].includes(key) || !argv[i + 1] || argv[i + 1]!.startsWith('--') || flags.has(key)) throw new Error(`Invalid or duplicate indexer argument: ${key}`);
  flags.set(key, argv[++i]!);
}
if (!flags.has('--manifest') || !flags.has('--db')) throw new Error('--manifest and --db are required; use --help for invocation.');
const manifest = validateManifest(await Bun.file(resolve(flags.get('--manifest')!)).json());
const path = resolve(flags.get('--db')!); await mkdir(dirname(path), { recursive: true });
const start = flags.get('--from-height') ?? '1'; if (!/^[1-9]\d{0,18}$/.test(start)) throw new Error('Invalid --from-height.');
const store = new HistoryStore(path, manifest, BigInt(start));
const number = (key: string, fallback: number) => flags.has(key) ? Number(flags.get(key)) : fallback;
const scanner = new HistoryScanner(manifest, store, { batchSize: number('--batch-size', 100), maxMarkets: number('--max-markets', 10_000), maxOwnersPerMarket: number('--max-owners', 10_000) });
if (once) {
  try { const target = BigInt((await scanner.rpc.status()).height); let result; do { result = await scanner.scan(target); } while (store.lastHeight() < target && result.blocks > 0); console.log(JSON.stringify(store.status(), null, 2)); }
  finally { store.close(); }
} else {
  const listen = flags.get('--listen') ?? '127.0.0.1:8788';
  const match = /^(127\.0\.0\.1|localhost|0\.0\.0\.0):([1-9]\d{0,4})$/.exec(listen);
  if (!match || Number(match[2]) > 65535) throw new Error('Use an explicit IPv4 listen address and valid port.');
  const origins = (flags.get('--cors') ?? 'http://localhost:4321,http://127.0.0.1:4321').split(',').filter(Boolean).map(value => {
    const url = new URL(value); if (url.origin !== value || !['http:', 'https:'].includes(url.protocol)) throw new Error('CORS entries must be exact HTTP(S) origins.'); return value;
  });
  const server = Bun.serve({ hostname: match[1], port: Number(match[2]), fetch: historyHandler(store, origins), maxRequestBodySize: 0 });
  console.log(JSON.stringify({ service: 'gaze-history', url: server.url.toString(), deploymentId: manifest.deploymentId }));
  let stop = false;
  const close = () => { stop = true; server.stop(); };
  process.on('SIGINT', close); process.on('SIGTERM', close);
  while (!stop) {
    try { const result = await scanner.scan(); if (!result.caughtUp && result.blocks > 0) continue; }
    catch (error) { console.error(error instanceof Error ? error.message : String(error)); }
    await Bun.sleep(2_000);
  }
  store.close();
}
