import { int64Amount, safeGasInteger } from './amounts';
import { actionBudget, gasBudgetForCalls } from './budgets';
import { assertGnoAddress, bytesToBase64, decodeText, record } from './encoding';
import { deploymentKey, normalizeRpcUrl, type DeploymentManifest } from './manifest';
import type { WalletTransactionRequest } from './messages';
import {
  decodeNativeFields as fields, encodeSimulationTransaction, nativeBytes as bytes,
  nativeSingle as single, nativeString as text, readNativePublicKey, type NativePublicKey,
} from './native-transaction';
import { RpcError, type RpcClient } from './rpc';
import { assertPublicKeyAddress } from './wallet-public-key';

export { encodeSimulationTransaction } from './native-transaction';
export type { NativePublicKey } from './native-transaction';
export type SimulationErrorKind = 'public_key_required' | 'unsupported' | 'execution' | 'budget' | 'format' | 'transport' | 'expired' | 'context_changed';
export class SimulationError extends Error {
  constructor(message: string, readonly kind: SimulationErrorKind, readonly detail?: unknown) { super(message); this.name = 'SimulationError'; }
}
export interface SimulationResult {
  success: boolean;
  error?: string;
  errorType?: string;
  gasWantedRaw: string;
  gasUsedRaw: string;
  storageDepositRaw: string;
  storageRefundRaw: string;
  events: unknown[];
  log: string;
  dataBase64: string;
}
export interface SimulationGasPrice { gasRaw: string; priceRaw: string }
export interface SimulationPreview {
  schemaVersion: 1;
  deploymentKey: string;
  request: WalletTransactionRequest;
  publicKey: NativePublicKey;
  fingerprint: string;
  observedHeight: string;
  observedStartHeight: string;
  observedTime: string;
  simulatedAt: number;
  expiresAt: number;
  result: SimulationResult;
  gasPrice: SimulationGasPrice;
  recommendedGasWantedRaw: string;
  recommendedFeeRaw: string;
  gasMarginBps: number;
  consensusGasLimitRaw: string | null;
  /** Single-call storage allowance after measurement; multi-call caps remain unchanged. */
  recommendedStorageCapRaw: string | null;
}
export type SimulationRpc = Pick<RpcClient, 'abciQuery' | 'simulateEncodedTransaction' | 'status' | 'consensusGasLimit'>;
export const SIMULATION_GAS_MARGIN_BPS = 2_500;
export const SIMULATION_TTL_MS = 90_000;
const MAX_RESULT_BYTES = 1_048_576;

/** Decode native Amino sdk.Result, not a Cosmos REST simulation envelope. */
export function decodeSimulationResult(encoded: Uint8Array): SimulationResult {
  if (!encoded.length || encoded.length > MAX_RESULT_BYTES) throw new SimulationError('Simulation result is empty or exceeds 1 MB.', 'format');
  try {
    const result = fields(encoded, [1, 2, 3], [], 3);
    const base: ReturnType<typeof fields> = result.has(1) ? fields(bytes(single(result, 1)), [1, 2, 3, 4, 5], [3], 2_052) : new Map();
    const signed = (map: ReturnType<typeof fields>, tag: number) => {
      const field = map.get(tag)?.[0];
      if (field && typeof field.value !== 'bigint') throw new Error('Invalid signed integer in simulation result.');
      const value = (field?.value as bigint | undefined) ?? 0n;
      return (value >> 1n) ^ -(value & 1n);
    };
    const any = (value: Uint8Array) => {
      const body = fields(value, [1, 2], [], 2);
      return { type: text(body, 1), value: body.has(2) ? bytes(single(body, 2)) : new Uint8Array() };
    };
    let errorType: string | undefined;
    if (base.has(1)) errorType = any(bytes(single(base, 1))).type || 'unknown_error';
    let deposit = 0n, refund = 0n;
    const events = (base.get(3) ?? []).map(field => {
      const event = any(bytes(field));
      if (event.type === '/tm.StorageDepositEvent' || event.type === '/tm.StorageUnlockEvent') {
        const body = fields(event.value, event.type === '/tm.StorageDepositEvent' ? [1, 2, 3] : [1, 2, 3, 4], [], 4);
        const amount = nativeCoin(text(body, 2));
        const withheld = body.get(4)?.[0]?.value ?? 0n;
        if (typeof withheld !== 'bigint' || withheld > 1n) throw new Error('Invalid storage refund flag.');
        if (event.type === '/tm.StorageDepositEvent') deposit += amount;
        else if (withheld === 0n) refund += amount;
        return { '@type': event.type, bytes_delta: signed(body, 1).toString(), pkg_path: text(body, 3),
          ...(event.type === '/tm.StorageDepositEvent' ? { fee_delta: `${amount}ugnot` } : { fee_refund: `${amount}ugnot`, refund_withheld: withheld === 1n }) };
      }
      if (event.type === '/tm.Event') {
        const body = fields(event.value, [1, 2, 3], [2], 515);
        return { '@type': event.type, type: text(body, 1), pkg_path: text(body, 3), attrs: (body.get(2) ?? []).map(value => {
          const attr = fields(bytes(value), [1, 2], [], 2); return { key: text(attr, 1), value: text(attr, 2) };
        }) };
      }
      return { '@type': event.type, encoded: bytesToBase64(event.value) };
    });
    const log = text(base, 4);
    return { success: !errorType, ...(errorType ? { errorType, error: executionMessage(log, errorType) } : {}),
      gasWantedRaw: int64Amount(signed(result, 2), true), gasUsedRaw: int64Amount(signed(result, 3), true),
      storageDepositRaw: int64Amount(deposit, true), storageRefundRaw: int64Amount(refund, true), events, log,
      dataBase64: base.has(2) ? bytesToBase64(bytes(single(base, 2))) : '',
    };
  } catch (error) { if (error instanceof SimulationError) throw error; throw new SimulationError('The runtime returned an unsupported native simulation result.', 'format', error); }
}

export async function readSimulationGasPrice(rpc: Pick<RpcClient, 'abciQuery'>, signal?: AbortSignal): Promise<SimulationGasPrice> {
  try {
    const response = await rpc.abciQuery('auth/gasprice', new Uint8Array(), '0', signal);
    if (!response.data || response.data.length > 4_096) throw new Error('Missing gas-price data.');
    const value = record(JSON.parse(decodeText(response.data)), 'Chain gas price');
    if (typeof value.gas !== 'string' || typeof value.price !== 'string') throw new Error('Unsupported gas-price format.');
    return { gasRaw: int64Amount(value.gas), priceRaw: nativeCoin(value.price).toString() };
  } catch (error) { throw classifyQueryError(error, 'The node cannot provide its current native gas price.'); }
}

export async function readSimulationPublicKey(rpc: Pick<RpcClient, 'abciQuery'>, address: string, signal?: AbortSignal): Promise<NativePublicKey | null> {
  assertGnoAddress(address);
  try {
    const response = await rpc.abciQuery(`auth/accounts/${address}`, new Uint8Array(), '0', signal);
    if (!response.data || response.data.length > 32_768) throw new Error('Missing account data.');
    const value: unknown = JSON.parse(decodeText(response.data));
    if (value === null) return null;
    const account = record(value, 'Chain account');
    // GnoAccount embeds BaseAccount; old standalone base accounts expose fields directly.
    const base = account.BaseAccount !== undefined ? record(account.BaseAccount, 'Base account') : account.base_account !== undefined ? record(account.base_account, 'Base account') : account;
    if (base.address !== address) throw new Error('Chain account address differs from the caller.');
    return base.public_key == null ? null : readNativePublicKey(base.public_key);
  } catch (error) { throw classifyQueryError(error, 'The node cannot provide the caller public key.'); }
}

/** 25% gas headroom plus 10,000 units; fee rounded up at the last committed gas price. */
export function recommendedSimulationBudget(gasUsedRaw: string, price: SimulationGasPrice, limits: { wanted: string; feeRaw: string }): { wanted: string; feeRaw: string } {
  const used = BigInt(int64Amount(gasUsedRaw));
  const wanted = (used * BigInt(10_000 + SIMULATION_GAS_MARGIN_BPS) + 9_999n) / 10_000n + 10_000n;
  const fee = (wanted * BigInt(int64Amount(price.priceRaw, true)) + BigInt(price.gasRaw) - 1n) / BigInt(int64Amount(price.gasRaw));
  // A zero-price block still uses a one-ugnot minimum native fee.
  const feeRaw = (fee > 0n ? fee : 1n).toString();
  if (wanted > BigInt(limits.wanted) || BigInt(feeRaw) > BigInt(limits.feeRaw)) throw new SimulationError('The simulated transaction exceeds its configured gas or fee budget. Review the deployment budget before signing.', 'budget', { wanted: wanted.toString(), feeRaw, limits });
  return { wanted: wanted.toString(), feeRaw };
}

/** Probe under configured limits, then simulate the exact proposed fee and gas limit. No broadcasting. */
export async function simulateNativeTransaction(rpc: SimulationRpc, manifest: DeploymentManifest, request: WalletTransactionRequest, publicKey: NativePublicKey | null = null, signal?: AbortSignal): Promise<SimulationPreview> {
  validateRequest(manifest, request);
  if (!manifest.capabilities.simulation) throw new SimulationError('This deployment does not advertise native transaction simulation. Signing is unavailable.', 'unsupported');
  const status = await rpc.status(signal);
  if (status.chainId !== manifest.chainId || status.catchingUp) throw new SimulationError('Simulation requires the reviewed chain and a synchronized node.', 'context_changed');
  const caller = request.messages[0]!.value.caller;
  const key = publicKey ? readNativePublicKey(publicKey) : await readSimulationPublicKey(rpc, caller, signal);
  if (!key) throw new SimulationError('This account has no public key on chain yet. Verify its public key with an off-chain Adena message before simulating.', 'public_key_required');
  assertPublicKeyAddress(key, caller);
  const configuredLimits = gasBudgetForCalls(manifest, request.messages);
  const consensusGasLimitRaw = await rpc.consensusGasLimit(signal);
  const limits = { ...configuredLimits, wanted: consensusGasLimitRaw !== null && BigInt(consensusGasLimitRaw) < BigInt(configuredLimits.wanted) ? consensusGasLimitRaw : configuredLimits.wanted };
  const gasPrice = await readSimulationGasPrice(rpc, signal);
  const probe = { ...structuredClone(request), gasWanted: safeGasInteger(limits.wanted, 'Gas budget'), gasFee: 1 };
  const first = await runSimulation(rpc, probe, key, signal);
  // A failed contract execution remains reviewable, but is never signable.
  let reviewed = probe, result = first;
  let recommendedStorageCapRaw: string | null = null;
  if (first.success) {
    const budget = recommendedSimulationBudget(first.gasUsedRaw, gasPrice, limits);
    reviewed = { ...probe, gasWanted: safeGasInteger(budget.wanted, 'Estimated gas'), gasFee: safeGasInteger(budget.feeRaw, 'Estimated fee') };
    if (reviewed.messages.length === 1) {
      const original = nativeCoin(reviewed.messages[0]!.value.max_deposit);
      const estimated = BigInt(first.storageDepositRaw) * 2n + 10_000n;
      recommendedStorageCapRaw = (estimated < original ? estimated : original).toString();
      reviewed.messages = structuredClone(reviewed.messages);
      reviewed.messages[0]!.value.max_deposit = `${recommendedStorageCapRaw}ugnot`;
    }
    result = await runSimulation(rpc, reviewed, key, signal);
  }
  const observed = await rpc.status(signal);
  if (observed.chainId !== status.chainId || observed.catchingUp) throw new SimulationError('The node changed network or synchronization state during simulation.', 'context_changed');
  const simulatedAt = Date.now();
  return { schemaVersion: 1, deploymentKey: deploymentKey(manifest, caller), request: reviewed, publicKey: key,
    fingerprint: await simulationFingerprint(manifest, reviewed, key), observedStartHeight: status.height, observedHeight: observed.height, observedTime: observed.time,
    simulatedAt, expiresAt: simulatedAt + SIMULATION_TTL_MS, result, gasPrice,
    recommendedGasWantedRaw: String(reviewed.gasWanted), recommendedFeeRaw: String(reviewed.gasFee), gasMarginBps: SIMULATION_GAS_MARGIN_BPS, consensusGasLimitRaw, recommendedStorageCapRaw,
  };
}

/** Re-run the exact reviewed request immediately before opening Adena; never silently change its budget. */
export async function verifySimulationBeforeSigning(rpc: SimulationRpc, manifest: DeploymentManifest, preview: SimulationPreview, expected: WalletTransactionRequest, signal?: AbortSignal): Promise<void> {
  await assertSimulationMatches(manifest, preview, expected);
  const gasLimit = await rpc.consensusGasLimit(signal);
  if (gasLimit !== null && BigInt(expected.gasWanted) > BigInt(gasLimit)) throw new SimulationError('The node consensus gas limit changed. Refresh the review before signing.', 'budget');
  const price = await readSimulationGasPrice(rpc, signal);
  const needed = (BigInt(expected.gasWanted) * BigInt(price.priceRaw) + BigInt(price.gasRaw) - 1n) / BigInt(price.gasRaw);
  if (needed > BigInt(expected.gasFee)) throw new SimulationError('The chain gas price increased. Refresh the review before signing.', 'budget');
  const result = await runSimulation(rpc, expected, preview.publicKey, signal);
  if (!result.success) throw new SimulationError(result.error ?? 'The reviewed transaction now fails simulation.', 'execution', result);
  if (BigInt(result.gasUsedRaw) > BigInt(expected.gasWanted)) throw new SimulationError('The reviewed gas limit no longer covers execution.', 'budget', result);
}

export async function assertSimulationMatches(manifest: DeploymentManifest, preview: SimulationPreview, expected: WalletTransactionRequest): Promise<void> {
  validateRequest(manifest, expected);
  if (!manifest.capabilities.simulation) throw new SimulationError('This deployment does not support native simulation.', 'unsupported');
  if (!preview || preview.schemaVersion !== 1 || !preview.result?.success) throw new SimulationError(preview?.result?.error ?? 'A successful native simulation is required before signing.', 'execution');
  if (!Number.isSafeInteger(preview.simulatedAt) || !Number.isSafeInteger(preview.expiresAt) || preview.simulatedAt > Date.now() + 5_000
    || preview.expiresAt <= Date.now() || preview.expiresAt - preview.simulatedAt > SIMULATION_TTL_MS) throw new SimulationError('The simulation expired. Refresh the review before signing.', 'expired');
  if (preview.deploymentKey !== deploymentKey(manifest, expected.messages[0]!.value.caller)
    || preview.fingerprint !== await simulationFingerprint(manifest, expected, preview.publicKey)
    || preview.fingerprint !== await simulationFingerprint(manifest, preview.request, preview.publicKey)) {
    throw new SimulationError('The account, deployment, calls, memo, gas, or storage cap changed after simulation. Review again.', 'context_changed');
  }
}

export async function simulationFingerprint(manifest: DeploymentManifest, request: WalletTransactionRequest, publicKey: NativePublicKey): Promise<string> {
  const payload = JSON.stringify({ deployment: deploymentKey(manifest, request.messages[0]!.value.caller), anchor: manifest.anchor ?? null,
    gnoRevision: manifest.gnoRevision, protocolRevision: manifest.protocolRevision, chainId: request.networkInfo.chainId, rpcUrl: normalizeRpcUrl(request.networkInfo.rpcUrl),
    tx: bytesToBase64(encodeSimulationTransaction(request, publicKey)) });
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function runSimulation(rpc: Pick<RpcClient, 'simulateEncodedTransaction'>, request: WalletTransactionRequest, key: NativePublicKey, signal?: AbortSignal): Promise<SimulationResult> {
  let encoded: Uint8Array;
  try { encoded = await rpc.simulateEncodedTransaction(encodeSimulationTransaction(request, key), signal); }
  catch (error) { throw classifyQueryError(error, 'Native transaction simulation is unavailable on this RPC endpoint.'); }
  const result = decodeSimulationResult(encoded);
  if (result.success && (result.gasWantedRaw !== String(request.gasWanted) || BigInt(result.gasUsedRaw) <= 0n || BigInt(result.gasUsedRaw) > BigInt(request.gasWanted))) {
    throw new SimulationError('The node simulation gas result does not match the requested limit.', 'format', result);
  }
  return result;
}
function validateRequest(manifest: DeploymentManifest, request: WalletTransactionRequest): void {
  if (request.networkInfo.chainId !== manifest.chainId || normalizeRpcUrl(request.networkInfo.rpcUrl) !== normalizeRpcUrl(manifest.rpcUrl)) throw new SimulationError('Simulation network differs from the deployment.', 'context_changed');
  try { encodeSimulationTransaction(request); }
  catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid native simulation request.';
    throw new SimulationError(message, message.includes('storage allowance') ? 'budget' : 'format', error);
  }
  const limits = gasBudgetForCalls(manifest, request.messages);
  if (BigInt(request.gasWanted) > BigInt(manifest.gas.wanted) || BigInt(request.gasFee) > BigInt(manifest.gas.feeRaw)) throw new SimulationError('The reviewed request exceeds the deployment gas budget.', 'budget');
  for (const message of request.messages) if (nativeCoin(message.value.max_deposit) > BigInt(actionBudget(manifest, message).maxDepositRaw)) throw new SimulationError('The reviewed storage cap exceeds the action budget.', 'budget');
  if (BigInt(limits.wanted) <= 0n) throw new SimulationError('No gas budget is configured for this action.', 'budget');
}
function nativeCoin(value: string): bigint {
  if (value === '') return 0n;
  const match = /^(0|[1-9]\d*)ugnot$/.exec(value);
  if (!match) throw new Error('Unsupported native gas denomination or coin encoding.');
  return BigInt(int64Amount(match[1], true));
}
function classifyQueryError(error: unknown, context: string): SimulationError {
  if (error instanceof SimulationError) return error;
  if (error instanceof RpcError && error.kind === 'transport') return new SimulationError(context + ' Check the node connection and try again.', 'transport', error);
  const detail = error instanceof Error ? error.message : String(error);
  if (/unknown.*(?:query|request|path)|not found|disabled|not supported|unavailable|simulate/i.test(detail)) return new SimulationError(`${context} ${detail}`, 'unsupported', error);
  return new SimulationError(`${context} ${detail}`, 'format', error);
}
function executionMessage(log: string, type: string): string {
  const contract = /VM panic:\s*([^\n]+)/.exec(log)?.[1];
  if (contract) return `Contract rejected the request: ${contract.slice(0, 400)}`;
  const traced = /^\s+\d+\s+\S+ - ([^\n]+)/m.exec(log)?.[1];
  if (traced) return traced.slice(0, 500);
  const message = log.split('\n').find(line => line.trim())?.replace(/^msg:\d+,success:false,log:/, '').trim();
  return message ? message.slice(0, 500) : `Native execution failed (${type}).`;
}
