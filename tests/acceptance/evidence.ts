import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { base64ToBytes, normalizeTxHash, record } from '../../src/live/core/encoding';
import { validateManifest, type DeploymentManifest } from '../../src/live/core/manifest';

// These are the public gnodev fixture account and an official Adena release.
// The launcher never imports a user key, creates a signer, or broadcasts a tx.
export const FIXTURE_ACCOUNT = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
export const ADENA = {
  version: '1.24.0',
  revision: '1b6d371c9ee72d864e380438e2a6ae5daa5cc5c3',
  zipSha256: 'ce31b12ac64ee19c4fad8abc8f039b3b9a1e80879dee12143a8c5ea4955d5fe8',
  download: 'https://github.com/onbloc/adena-wallet/releases/download/adena-wallet/extension-v1.24.0/adena-extension-v1.24.0.zip',
} as const;

const REFERENCE_NAMESPACE = 'gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze';

export function localManifest(value: unknown): DeploymentManifest {
  const manifest = validateManifest(value);
  const url = new URL(manifest.rpcUrl);
  assert(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname), 'Acceptance is restricted to a loopback RPC.');
  assert.equal(manifest.chainId, 'gaze-local', 'Use the disposable gaze-local devnet.');
  assert(manifest.anchor, 'A generated immutable deployment anchor is required.');
  assert.deepEqual(manifest.realms, {
    router: `${REFERENCE_NAMESPACE}/router`, pamm: `${REFERENCE_NAMESPACE}/pamm`,
    shares: `${REFERENCE_NAMESPACE}/shares`, orderbook: `${REFERENCE_NAMESPACE}/orderbook`,
  }, 'The independent verifier requires the reference realms.');
  return manifest;
}

export function raw(value: unknown, label = 'Amount'): bigint {
  assert(typeof value === 'string' && /^(0|[1-9][0-9]*)$/.test(value), `${label} must be a canonical raw decimal string.`);
  return BigInt(value);
}

export function responseBytes(body: unknown): Uint8Array {
  const outer = record(body);
  assert(!outer.error, `RPC error: ${JSON.stringify(outer.error)}`);
  const result = record(outer.result, 'RPC result');
  const response = record(result.response ?? result, 'ABCI response');
  const base = record(response.ResponseBase, 'ABCI result');
  assert.equal(base.Error, null, 'The node query failed.');
  assert.equal(typeof base.Data, 'string');
  return base64ToBytes(base.Data as string);
}

export function textView(body: unknown): string {
  const values = record(JSON.parse(new TextDecoder().decode(responseBytes(body)))).results;
  assert(Array.isArray(values) && values.length === 1, 'Expected one Gno typed result.');
  const value = record(record(values[0]).V);
  assert.equal(value['@type'], '/gno.StringValue');
  assert.equal(typeof value.value, 'string');
  return value.value as string;
}

export interface Position extends Record<string, unknown> {
  walletYesRaw: string;
  walletNoRaw: string;
  vaultYesRaw: string;
  vaultNoRaw: string;
  claimableRaw: string;
  observedHeight: string;
}

export function positionView(body: unknown): Position {
  const position = record(JSON.parse(textView(body)), 'Position');
  for (const field of ['walletYesRaw', 'walletNoRaw', 'vaultYesRaw', 'vaultNoRaw', 'claimableRaw', 'observedHeight']) raw(position[field], field);
  return position as Position;
}

export function transactionReceipt(body: unknown, hash: string, action: 'buy' | 'sell', marketId: string,
  routerPath: string) {
  const outer = record(body);
  assert(!outer.error, 'Transaction RPC lookup failed.');
  const tx = record(outer.result, 'Transaction');
  assert.equal(typeof tx.hash, 'string');
  assert.equal(normalizeTxHash(tx.hash as string), hash, 'Transaction does not match the requested lookup hash.');
  assert.equal(typeof tx.tx, 'string');
  assert.equal(createHash('sha256').update(base64ToBytes(tx.tx as string)).digest('hex').toUpperCase(), hash, 'Transaction bytes do not match its hash.');
  const result = record(record(tx.tx_result).ResponseBase);
  assert.equal(result.Error, null, 'Included transaction execution failed.');
  assert(Array.isArray(result.Events));
  const events = result.Events.map(value => record(value)).filter(event => event.type === 'TradeReceipt' && event.pkg_path === routerPath);
  assert.equal(events.length, 1, 'Expected one receipt from the trusted router.');
  assert(Array.isArray(events[0]!.attrs));
  const attrs = events[0]!.attrs.map(value => record(value)).filter(attribute => attribute.key === 'receipt');
  assert.equal(attrs.length, 1, 'Ambiguous receipt attribute.');
  assert.equal(typeof attrs[0]!.value, 'string');
  const receipt = record(JSON.parse(attrs[0]!.value as string));
  assert.equal(receipt.kind, 'receipt');
  assert.equal(receipt.schemaVersion, 1);
  assert.equal(receipt.action, action, 'Trade receipt action differs from the requested action.');
  assert.equal(receipt.marketId, marketId, 'Trade receipt market differs from the requested market.');
  assert.equal(receipt.account, FIXTURE_ACCOUNT);
  assert.equal(receipt.recipient, FIXTURE_ACCOUNT);
  assert.equal(receipt.buyYes, true);
  assert.equal(receipt.allowVaultMint, false);
  assert.equal(receipt.observedHeight, tx.height);
  return receipt;
}

/** Only signed broadcast payloads are observed. Never collect wallet storage or arbitrary network traffic. */
export function broadcastFingerprint(postData: string | null): { method: string; hash: string } | null {
  if (!postData) return null;
  let body: Record<string, unknown>;
  try { body = record(JSON.parse(postData)); } catch { return null; }
  if (typeof body.method !== 'string' || !/^broadcast_tx_(commit|sync|async)$/.test(body.method)) return null;
  const params = record(body.params);
  assert.equal(typeof params.tx, 'string');
  return { method: body.method, hash: createHash('sha256').update(base64ToBytes(params.tx as string)).digest('hex').toUpperCase() };
}

export function halfOfAcquired(receipt: Record<string, unknown>): bigint {
  const acquired = raw(receipt.desiredSharesRaw, 'Acquired YES');
  const half = acquired / 2n;
  assert(half > 0n && half < acquired, 'The buy must acquire enough shares for a partial sale.');
  return half;
}

export async function writeJSON(directory: string, name: string, body: unknown) {
  assert(/^[a-z0-9-]+$/.test(name), 'Invalid evidence filename.');
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(path.join(directory, `${name}.json`), JSON.stringify(body, (_, value) => typeof value === 'bigint' ? value.toString() : value, 2) + '\n');
}

export class CaptureRPC {
  constructor(readonly manifest: DeploymentManifest, readonly output: string) {}

  async call(method: string, params: Record<string, unknown>, name: string): Promise<Record<string, unknown>> {
    // An allowlist makes the evidence collector incapable of submitting a transaction.
    assert(['status', 'block', 'abci_query', 'tx'].includes(method), 'Capture RPC is read-only.');
    const response = await fetch(this.manifest.rpcUrl, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: name, method, params }), signal: AbortSignal.timeout(20_000),
    });
    assert(response.ok, `RPC HTTP ${response.status}`);
    const body = record(await response.json());
    await writeJSON(this.output, name, body);
    assert(!body.error, `RPC error: ${JSON.stringify(body.error)}`);
    return body;
  }

  async query(expression: string, name: string, height = '0') {
    raw(height, 'Height');
    return this.call('abci_query', { path: 'vm/qeval_json', data: Buffer.from(expression).toString('base64'), height, prove: false }, name);
  }

  async view(functionName: string, args: string, name: string) {
    assert(['FrontendPositionJSON', 'FrontendMarketJSON'].includes(functionName));
    return this.query(`${this.manifest.realms.router}.${functionName}(${args})`, name);
  }

  async snapshot(marketId: string, positionName: string, coinsName?: string) {
    const position = positionView(await this.view('FrontendPositionJSON', `${JSON.stringify(marketId)},address(${JSON.stringify(FIXTURE_ACCOUNT)})`, positionName));
    if (coinsName) await this.call('abci_query', { path: `bank/balances/${FIXTURE_ACCOUNT}`, data: '', height: position.observedHeight, prove: false }, coinsName);
    return position;
  }

  async transaction(hash: string, name: string) {
    assert(/^[0-9A-F]{64}$/.test(hash));
    return this.call('tx', { hash: Buffer.from(hash, 'hex').toString('base64'), prove: false }, name);
  }
}
