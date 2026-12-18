import { int64Amount, rawAmount } from './amounts';
import { assertGnoAddress, assertRealmPath, base64ToBytes, bytesToBase64, decodeText, normalizeTxHash, record, txHashToBase64 } from './encoding';
import { normalizeRpcUrl, verifyFrontendAbi, type DeploymentManifest } from './manifest';
import { assertMainnetManifest, isMainnetDeployment, readMainnetMarketTotal, verifyMainnetPackages } from './mainnet';
import { decodeNativeTransaction } from './native-transaction';

export type GnoPrimitive = string | bigint | boolean | number | null;
export interface NodeStatus {
  chainId: string;
  height: string;
  time: string;
  catchingUp: boolean;
  version: string;
}
export interface DeploymentReadiness {
  status: NodeStatus;
  qevalJson: boolean;
  anchorVerified: boolean;
  canSign: boolean;
  reason?: string;
  marketTotal?: number;
}
export interface TransactionResult {
  hash: string;
  height: string;
  success: boolean;
  error?: string;
  gasWantedRaw: string;
  gasUsedRaw: string;
  /** Actual ugnot fee in included native Tx bytes, when the supported ABI decodes. */
  feeRaw?: string;
  events: unknown[];
  data?: string;
  raw: unknown;
}
export class RpcError extends Error {
  constructor(message: string, readonly kind: 'transport' | 'node' | 'execution' | 'format', readonly detail?: unknown) {
    super(message);
    this.name = 'RpcError';
  }
}

/** Matches Gno's Amino primitive TypedValue representation; complex values fail closed. */
export function decodeTypedValue(value: unknown): GnoPrimitive {
  const typed = record(value, 'Gno typed value');
  if (typed['@error'] != null || typed.error != null) throw new RpcError('The Gno expression failed.', 'execution', typed);
  if (typed.T === undefined && typed.V === undefined && typed.N === undefined) return null;
  const type = record(typed.T, 'Gno type');
  const flag = type['@type'] === '/gno.PrimitiveType' ? type.value
    : type['@type'] === '/gno.RefType' && type.ID === '.uverse.address' ? '16' : undefined;
  if (flag === '16') {
    if (typed.V === undefined) return '';
    const data = record(typed.V, 'Gno string value');
    if (typeof data.value !== 'string') throw new RpcError('Malformed Gno string value.', 'format');
    return data.value;
  }
  if (flag === undefined) throw new RpcError('Unsupported Gno typed value. Use a bounded primitive or JSON view.', 'format');
  const bytes = typed.N === undefined ? new Uint8Array(8) : typeof typed.N === 'string' ? base64ToBytes(typed.N) : new Uint8Array();
  if (bytes.length !== 8) throw new RpcError('Malformed Gno numeric value.', 'format');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  switch (flag) {
    case '4': return view.getUint8(0) !== 0;
    case '32': case '1024': return view.getBigInt64(0, true);
    case '2048': case '65536': return view.getBigUint64(0, true);
    case '64': return BigInt(view.getInt8(0));
    case '128': return BigInt(view.getInt16(0, true));
    case '512': return BigInt(view.getInt32(0, true));
    case '4096': return BigInt(view.getUint8(0));
    case '16384': return BigInt(view.getUint16(0, true));
    case '32768': return BigInt(view.getUint32(0, true));
    case '131072': return view.getFloat32(0, true);
    case '262144': return view.getFloat64(0, true);
    default: throw new RpcError('Unsupported Gno primitive type.', 'format');
  }
}

export function decodeEvalResponse(value: unknown): GnoPrimitive[] {
  const envelope = Array.isArray(value) ? { results: value } : record(value, 'Gno query response');
  if (envelope['@error'] != null || envelope.error != null) throw new RpcError('The Gno query failed.', 'execution', envelope);
  if (!Array.isArray(envelope.results)) throw new RpcError('Gno query response has no results array.', 'format');
  return envelope.results.map(decodeTypedValue);
}

/** Parses the bank's coin-string response without the number conversion in getBalance(). */
export function parseBankBalance(value: string, denomination = 'ugnot'): bigint {
  if (value === '') return 0n;
  let coins: unknown = value;
  if (value.startsWith('"')) {
    try { coins = JSON.parse(value); } catch { throw new RpcError('Malformed bank balance.', 'format'); }
  }
  if (typeof coins !== 'string') throw new RpcError('Unsupported bank balance response.', 'format');
  if (coins === '') return 0n;
  let balance = 0n;
  const seen = new Set<string>();
  for (const coin of coins.split(',')) {
    const match = /^(0|[1-9]\d*)([a-z/][a-zA-Z0-9_.:/-]*)$/.exec(coin);
    if (!match || seen.has(match[2])) throw new RpcError('Malformed or duplicate bank denomination.', 'format');
    seen.add(match[2]);
    if (match[2] === denomination) balance = rawAmount(match[1]);
  }
  return balance;
}

export class RpcClient {
  readonly url: string;
  private requestId = 0;
  constructor(url: string, private readonly fetcher: typeof fetch = globalThis.fetch.bind(globalThis), private readonly timeoutMs = 12_000) {
    this.url = normalizeRpcUrl(url);
  }

  async request(method: string, params: Record<string, unknown> = {}, signal?: AbortSignal): Promise<unknown> {
    const timeout = AbortSignal.timeout(this.timeoutMs);
    const combined = signal ? AbortSignal.any([timeout, signal]) : timeout;
    const id = ++this.requestId;
    let response: Response;
    try {
      response = await this.fetcher(this.url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
        body: JSON.stringify({ jsonrpc: '2.0', id, method, params }), signal: combined,
      });
    } catch (error) {
      throw new RpcError(signal?.aborted ? 'RPC request canceled.' : 'Cannot reach the configured Gno RPC endpoint.', 'transport', error);
    }
    if (!response.ok) throw new RpcError(`RPC HTTP request failed (${response.status}).`, 'transport');
    let envelope: Record<string, unknown>;
    try { envelope = record(await response.json(), 'RPC envelope'); } catch (error) { throw new RpcError('RPC returned invalid JSON.', 'format', error); }
    if (envelope.id !== id || envelope.jsonrpc !== '2.0') throw new RpcError('RPC response ID or version does not match the request.', 'format');
    if (envelope.error != null) {
      const error = record(envelope.error, 'RPC error');
      const message = [error.message, error.data].filter(part => typeof part === 'string').join(': ');
      throw new RpcError(message || 'RPC returned an error.', 'node', error);
    }
    if (!('result' in envelope)) throw new RpcError('RPC response has no result.', 'format');
    return envelope.result;
  }

  async status(signal?: AbortSignal): Promise<NodeStatus> {
    const status = record(await this.request('status', {}, signal), 'Node status');
    const node = record(status.node_info, 'Node information');
    const sync = record(status.sync_info, 'Node sync information');
    if (typeof node.network !== 'string' || !node.network || typeof sync.catching_up !== 'boolean' || typeof sync.latest_block_time !== 'string') {
      throw new RpcError('Node status is incomplete.', 'format');
    }
    return {
      chainId: node.network, height: wireInteger(sync.latest_block_height, 'Block height'),
      time: sync.latest_block_time, catchingUp: sync.catching_up,
      version: typeof status.build_version === 'string' ? status.build_version : typeof node.version === 'string' ? node.version : 'unknown',
    };
  }

  /** Native ante rejects transaction gasWanted above the current block limit. -1 means unbounded. */
  async consensusGasLimit(signal?: AbortSignal): Promise<string | null> {
    const result = record(await this.request('consensus_params', {}, signal), 'Consensus parameters');
    const params = record(result.consensus_params, 'Consensus parameters');
    const block = record(params.Block, 'Consensus block parameters');
    if (block.MaxGas === '-1') return null;
    if (typeof block.MaxGas !== 'string') throw new RpcError('Node returned an unsupported consensus gas limit.', 'format');
    return int64Amount(block.MaxGas);
  }

  async abciQuery(path: string, data: Uint8Array = new Uint8Array(), height = '0', signal?: AbortSignal): Promise<{ data: string | null; value: string | null; height: string; raw: unknown }> {
    const result = record(await this.request('abci_query', {
      path, data: bytesToBase64(data), height: int64Amount(height, true), prove: false,
    }, signal), 'ABCI result');
    const response = record(result.response, 'ABCI response');
    const base = responseBase(response);
    const error = executionError(base);
    if (error) throw new RpcError(error, 'execution', base.Error);
    if (base.Data != null && typeof base.Data !== 'string') throw new RpcError('ABCI Data is not base64.', 'format');
    if (response.Value != null && typeof response.Value !== 'string') throw new RpcError('ABCI Value is not base64.', 'format');
    return {
      data: typeof base.Data === 'string' ? base.Data : null,
      value: typeof response.Value === 'string' ? response.Value : null,
      height: wireInteger(response.Height ?? '0', 'Query height'), raw: result,
    };
  }

  async evaluate(packagePath: string, expression: string, height = '0', signal?: AbortSignal): Promise<GnoPrimitive | GnoPrimitive[]> {
    assertRealmPath(packagePath);
    const query = new TextEncoder().encode(`${packagePath}.${expression}`);
    const response = await this.abciQuery('vm/qeval_json', query, height, signal);
    if (!response.data) throw new RpcError('The node returned no qeval_json data.', 'format');
    let data: unknown;
    try { data = JSON.parse(decodeText(response.data)); } catch (error) { throw new RpcError('Malformed qeval_json response.', 'format', error); }
    const values = decodeEvalResponse(data);
    return values.length === 1 ? values[0] : values;
  }

  async evaluateJSON<T = unknown>(packagePath: string, expression: string, height = '0', signal?: AbortSignal): Promise<T> {
    const value = await this.evaluate(packagePath, expression, height, signal);
    if (typeof value !== 'string') throw new RpcError('The frontend view did not return a JSON string.', 'format');
    try { return JSON.parse(value) as T; } catch (error) { throw new RpcError('The frontend view returned invalid JSON.', 'format', error); }
  }

  async getBalance(address: string, height = '0', signal?: AbortSignal): Promise<bigint> {
    const response = await this.abciQuery(`bank/balances/${assertGnoAddress(address)}`, new Uint8Array(), height, signal);
    // Even an empty bank balance is an encoded JSON coin string (\"\"). A
    // missing query payload is not evidence that the account owns zero coins.
    if (!response.data) throw new RpcError('The node returned no bank balance data.', 'format');
    return parseBankBalance(decodeText(response.data));
  }

  async blockHash(height: string, signal?: AbortSignal): Promise<string> {
    const result = record(await this.request('block', { height: int64Amount(height) }, signal), 'Block response');
    const meta = record(result.block_meta, 'Block metadata');
    const blockId = record(meta.block_id, 'Block ID');
    if (typeof blockId.hash !== 'string') throw new RpcError('Block hash is absent.', 'format');
    return normalizeTxHash(blockId.hash);
  }

  async verifyDeployment(manifest: DeploymentManifest, signal?: AbortSignal): Promise<DeploymentReadiness> {
    if (this.url !== normalizeRpcUrl(manifest.rpcUrl)) throw new Error('RPC client differs from the deployment manifest.');
    const status = await this.status(signal);
    if (status.chainId !== manifest.chainId) throw new Error(`RPC chain is ${status.chainId}; expected ${manifest.chainId}.`);
    if (status.catchingUp) throw new Error('The configured node is still catching up.');
    if (!manifest.capabilities.qevalJson) throw new Error('This deployment does not advertise structured frontend queries.');
    const mainnet = isMainnetDeployment(manifest);
    if (mainnet) assertMainnetManifest(manifest);
    let anchorVerified = false;
    if (manifest.anchor) {
      if (BigInt(status.height) < BigInt(manifest.anchor.height)) throw new Error('The node has not reached the deployment anchor.');
      const anchor = await this.blockHash(manifest.anchor.height, signal);
      if (anchor !== manifest.anchor.blockHash.toUpperCase()) throw new Error('The node was reset or this manifest belongs to another deployment.');
      anchorVerified = true;
    }
    if (mainnet) await verifyMainnetPackages(this, signal);
    const probe = await this.evaluate(manifest.realms.router, 'int64(1)', '0', signal);
    if (probe !== 1n) throw new Error('The node did not return the expected qeval_json primitive.');
    const version = record(await this.evaluateJSON(manifest.realms.router, 'FrontendVersionJSON()', '0', signal), 'Frontend ABI');
    verifyFrontendAbi(manifest, version);
    if (mainnet) {
      if (version.unifiedExecution !== true) throw new Error('Mainnet requires the unified execution ABI.');
      const marketTotal = await readMainnetMarketTotal(this, signal);
      return { status, qevalJson: true, anchorVerified, canSign: anchorVerified, marketTotal };
    }
    return { status, qevalJson: true, anchorVerified, canSign: anchorVerified,
      ...(!anchorVerified ? { reason: 'This manifest has no verified immutable deployment anchor. Reads are available; signing is disabled.' } : {}),
    };
  }

  async transaction(hash: string, signal?: AbortSignal): Promise<TransactionResult | null> {
    const normalized = normalizeTxHash(hash);
    let result: unknown;
    try { result = await this.request('tx', { hash: txHashToBase64(normalized), prove: false }, signal); }
    catch (error) {
      if (error instanceof RpcError && error.kind === 'node' && /(?:tx|transaction)\b[\s\S]*\bnot found\b/i.test(error.message)) return null;
      throw error;
    }
    return decodeTransactionResult(result, normalized);
  }

  async pollTransaction(hash: string, options: { timeoutMs?: number; intervalMs?: number; signal?: AbortSignal; onPoll?: () => void } = {}): Promise<TransactionResult | null> {
    const deadline = Date.now() + (options.timeoutMs ?? 45_000);
    do {
      options.signal?.throwIfAborted();
      options.onPoll?.();
      const result = await this.transaction(hash, options.signal);
      if (result) return result;
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      await wait(Math.min(options.intervalMs ?? 1_200, remaining), options.signal);
    } while (Date.now() <= deadline);
    return null;
  }

  /** Accepts actual protobuf Tx bytes. It deliberately does not JSON-encode a signing document. */
  async simulateEncodedTransaction(encodedTx: Uint8Array, signal?: AbortSignal): Promise<Uint8Array> {
    if (!encodedTx.length || encodedTx.length > 256_000) throw new Error('Simulation requires bounded native transaction bytes.');
    const result = await this.abciQuery('.app/simulate', encodedTx, '0', signal);
    if (!result.value) throw new RpcError('Simulation returned no encoded execution result.', 'format');
    if (result.value.length > 1_398_104) throw new RpcError('Simulation result exceeds the supported 1 MB bound.', 'format');
    return base64ToBytes(result.value);
  }
}

export { RpcClient as GnoRpc };

export function decodeTransactionResult(value: unknown, expectedHash?: string): TransactionResult {
  const tx = record(value, 'Transaction lookup');
  if (typeof tx.hash !== 'string') throw new RpcError('Transaction lookup omitted its hash.', 'format');
  const hash = normalizeTxHash(tx.hash);
  if (expectedHash && hash !== normalizeTxHash(expectedHash)) throw new RpcError('Transaction lookup returned another transaction.', 'format');
  const height = wireInteger(tx.height, 'Transaction height');
  if (height === '0') throw new RpcError('Transaction has not been included in a block.', 'format');
  const deliver = record(tx.tx_result, 'Transaction execution result');
  const base = responseBase(deliver);
  const error = executionError(base);
  let events: unknown = base.Events ?? [];
  if (typeof events === 'string') {
    try { events = JSON.parse(events); } catch { throw new RpcError('Malformed execution events.', 'format'); }
  }
  if (!Array.isArray(events)) throw new RpcError('Execution events must be an array.', 'format');
  let feeRaw: string | undefined;
  if (typeof tx.tx === 'string') {
    try { feeRaw = decodeNativeTransaction(tx.tx).fee.gasFeeRaw; }
    catch { /* Unsupported bytes never become an invented actual fee. */ }
  }
  return {
    hash, height, success: !error, ...(error ? { error } : {}),
    gasWantedRaw: wireInteger(deliver.GasWanted ?? '0', 'Gas wanted'),
    gasUsedRaw: wireInteger(deliver.GasUsed ?? '0', 'Gas used'), events,
    ...(feeRaw !== undefined ? { feeRaw } : {}),
    ...(typeof base.Data === 'string' ? { data: base.Data } : {}), raw: value,
  };
}

function responseBase(value: Record<string, unknown>): Record<string, unknown> {
  if (!('ResponseBase' in value)) throw new RpcError('The node omitted its execution response envelope.', 'format');
  return record(value.ResponseBase, 'ResponseBase');
}

function executionError(base: Record<string, unknown>): string | undefined {
  if (!('Error' in base)) throw new RpcError('The node omitted its execution error field.', 'format');
  if (base.Error == null) return undefined;
  const error = typeof base.Error === 'string' ? base.Error : JSON.stringify(base.Error);
  if (typeof base.Log !== 'string' || !base.Log) return error || 'Chain execution failed.';
  // Gno logs carry a full VM stack trace. Keep only the contract's own message.
  const panic = /VM panic:\s*([^\n]+)/.exec(base.Log)?.[1];
  return (panic ?? base.Log).slice(0, 500);
}

function wireInteger(value: unknown, label: string): string {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return String(value);
  if (typeof value !== 'string' || !/^(0|[1-9]\d*)$/.test(value)) throw new RpcError(`${label} is not an exact nonnegative integer.`, 'format');
  return value;
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(signal?.reason ?? new Error('Polling canceled.')); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, ms);
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
  });
}
