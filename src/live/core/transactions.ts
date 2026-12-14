import { int64Amount, rawAmount } from './amounts';
import { assertGnoAddress, normalizeTxHash, record } from './encoding';
import { deploymentKey, type DeploymentManifest } from './manifest';
import { makeTransaction, type MsgCall } from './messages';
import type { RpcClient, TransactionResult } from './rpc';
import { WalletRequestError, type AdenaAdapter } from './wallet';

export type TransactionPhase = 'idle' | 'review' | 'awaiting_wallet' | 'submitted' | 'checking' | 'refreshing' | 'confirmed' | 'rejected' | 'failed' | 'unknown';
export interface TransactionIntent {
  account: string;
  label: string;
  messages: MsgCall[];
  marketId?: string;
  recipient?: string;
  deadline?: string;
  expectsReceipt?: boolean;
}
export interface PendingTransaction {
  schemaVersion: 1;
  deploymentId: string;
  chainId: string;
  rpcUrl: string;
  protocolRevision: string;
  anchor: { height: string; blockHash: string };
  account: string;
  hash: string;
  label: string;
  marketId?: string;
  recipient?: string;
  expectsReceipt?: boolean;
  submittedAt: number;
}
export interface TransactionState {
  phase: TransactionPhase;
  updatedAt: number;
  intent?: TransactionIntent;
  hash?: string;
  pending?: PendingTransaction;
  execution?: TransactionResult;
  error?: string;
  notice?: string;
}
export type ReferenceStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export interface ControllerOptions {
  manifest: DeploymentManifest;
  wallet: Pick<AdenaAdapter, 'send'>;
  rpc: Pick<RpcClient, 'verifyDeployment' | 'getBalance' | 'pollTransaction'>;
  storage?: ReferenceStorage | null;
  pollTimeoutMs?: number;
  pollIntervalMs?: number;
}
type RefreshAfterExecution = (execution: TransactionResult) => Promise<void>;

/** One explicit submission at a time. Neither a timeout nor a reload can broadcast again. */
export class TransactionController {
  private state: TransactionState = { phase: 'idle', updatedAt: Date.now() };
  private listeners = new Set<(state: TransactionState) => void>();
  private busy = false;
  private disposed = false;
  private abort = new AbortController();
  private memory = new Map<string, PendingTransaction>();
  private readonly storage: ReferenceStorage | null;
  readonly manifest: DeploymentManifest;

  constructor(private readonly options: ControllerOptions) {
    this.manifest = structuredClone(options.manifest);
    this.storage = options.storage === undefined ? browserStorage() : options.storage;
  }
  getSnapshot = (): TransactionState => this.state;
  subscribe = (listener: (state: TransactionState) => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  review(intent: TransactionIntent): TransactionState {
    this.assertAvailable();
    const reviewed = this.validateIntent(intent);
    return this.set({ phase: 'review', intent: reviewed });
  }

  async submit(intent: TransactionIntent, onConfirmed?: RefreshAfterExecution): Promise<TransactionState> {
    this.assertAvailable();
    this.busy = true;
    this.set({ phase: 'review' });
    let reviewed: TransactionIntent;
    try {
      reviewed = this.validateIntent(intent);
      this.set({ phase: 'review', intent: reviewed });
      if (this.listPending(reviewed.account).length) throw new Error('Check the existing pending transaction in Activity before signing another transaction.');
      const readiness = await this.options.rpc.verifyDeployment(this.manifest, this.abort.signal);
      if (!readiness.canSign || !this.manifest.anchor) throw new Error(readiness.reason ?? 'The deployment is not ready for signing.');
      if (reviewed.deadline) {
        const nodeSeconds = BigInt(Math.floor(Date.parse(readiness.status.time) / 1000));
        const localSeconds = BigInt(Math.floor(Date.now() / 1000));
        if (BigInt(reviewed.deadline) <= (nodeSeconds > localSeconds ? nodeSeconds : localSeconds)) throw new Error('The reviewed transaction expired. Request a new quote.');
      }
      const available = await this.options.rpc.getBalance(reviewed.account);
      const maximumDebit = reviewed.messages.reduce((sum, message) => sum + attachedCoins(message.value.send) + attachedCoins(message.value.max_deposit), rawAmount(this.manifest.gas.feeRaw));
      if (available < maximumDebit) throw new Error('Insufficient GNOT for the input, gas fee, and maximum storage deposit.');
      this.abort.signal.throwIfAborted();
      this.set({ ...this.state, phase: 'awaiting_wallet' });
      const broadcast = await this.options.wallet.send(makeTransaction(this.manifest, reviewed.messages), {
        account: reviewed.account, chainId: this.manifest.chainId, rpcUrl: this.manifest.rpcUrl,
      });
      const pending: PendingTransaction = {
        schemaVersion: 1, deploymentId: this.manifest.deploymentId, chainId: this.manifest.chainId,
        rpcUrl: this.manifest.rpcUrl, protocolRevision: this.manifest.protocolRevision,
        anchor: structuredClone(this.manifest.anchor), account: reviewed.account, hash: normalizeTxHash(broadcast.hash),
        label: reviewed.label, ...(reviewed.marketId ? { marketId: reviewed.marketId } : {}),
        ...(reviewed.recipient ? { recipient: reviewed.recipient } : {}), submittedAt: Date.now(),
        expectsReceipt: reviewed.expectsReceipt ?? false,
      };
      const retained = this.retain(pending);
      this.set({ ...this.state, phase: 'submitted', hash: pending.hash, pending,
        ...(!retained ? { notice: 'This browser cannot retain pending references. Copy the transaction hash before closing this page.' } : {}),
      });
      return await this.verify(pending, onConfirmed);
    } catch (error) {
      const phase: TransactionPhase = this.state.hash || (error instanceof WalletRequestError && error.kind === 'unknown')
        ? 'unknown' : error instanceof WalletRequestError && error.kind === 'rejected' ? 'rejected' : 'failed';
      return this.set({ ...this.state, phase, error: messageOf(error) });
    } finally { this.busy = false; }
  }

  /** Verifies an already submitted hash. This path has no wallet-signing call. */
  async recover(pending: PendingTransaction, onConfirmed?: RefreshAfterExecution): Promise<TransactionState> {
    if (this.busy || this.disposed) throw new Error('A transaction is already being checked or this controller was disposed.');
    if (!matchesDeployment(pending, this.manifest, pending.account)) throw new Error('This pending reference belongs to a different deployment.');
    this.busy = true;
    this.set({ phase: 'checking', hash: normalizeTxHash(pending.hash), pending,
      intent: { account: pending.account, label: pending.label, messages: [], marketId: pending.marketId, recipient: pending.recipient, expectsReceipt: pending.expectsReceipt },
    });
    try {
      const readiness = await this.options.rpc.verifyDeployment(this.manifest, this.abort.signal);
      if (!readiness.anchorVerified) throw new Error('The pending transaction deployment could not be verified.');
      return await this.verify(pending, onConfirmed);
    } catch (error) {
      return this.set({ ...this.state, phase: 'unknown', error: messageOf(error) });
    } finally { this.busy = false; }
  }

  listPending(account: string): PendingTransaction[] {
    assertGnoAddress(account);
    const references = new Map<string, PendingTransaction>();
    try {
      const saved = this.storage?.getItem(this.key(account));
      if (saved && saved.length < 256_000) {
        const values: unknown = JSON.parse(saved);
        if (Array.isArray(values)) for (const value of values.slice(0, 100)) {
          const item = readPending(value);
          if (item && matchesDeployment(item, this.manifest, account)) references.set(item.hash, item);
        }
      }
    } catch { /* Storage is optional. Chain reads remain authoritative. */ }
    for (const [hash, pending] of this.memory) if (matchesDeployment(pending, this.manifest, account)) references.set(hash, pending);
    return [...references.values()].sort((a, b) => b.submittedAt - a.submittedAt);
  }

  dispose(): void {
    this.disposed = true;
    this.abort.abort();
    this.listeners.clear();
  }

  private async verify(pending: PendingTransaction, onConfirmed?: RefreshAfterExecution): Promise<TransactionState> {
    this.set({ ...this.state, phase: 'checking', error: undefined });
    const execution = await this.options.rpc.pollTransaction(pending.hash, {
      timeoutMs: this.options.pollTimeoutMs, intervalMs: this.options.pollIntervalMs, signal: this.abort.signal,
    });
    if (!execution) return this.set({ ...this.state, phase: 'unknown', error: 'The transaction is still unconfirmed or not yet indexed. Check this hash again; do not submit a replacement automatically.' });
    if (!execution.success) {
      this.forget(pending);
      return this.set({ ...this.state, phase: 'failed', execution, error: execution.error ?? 'Chain execution failed.' });
    }
    this.set({ ...this.state, phase: 'refreshing', execution });
    if (pending.expectsReceipt && !onConfirmed) {
      return this.set({ ...this.state, phase: 'unknown', execution,
        error: 'Chain execution succeeded, but this trade requires receipt and position verification before confirmation. Check the existing hash from Activity.',
      });
    }
    try {
      await onConfirmed?.(execution);
    } catch (error) {
      return this.set({ ...this.state, phase: 'unknown', execution,
        error: `Chain execution succeeded, but receipt or position refresh could not be verified: ${messageOf(error)}. Check the existing hash again.`,
      });
    }
    this.forget(pending);
    return this.set({ ...this.state, phase: 'confirmed', execution, error: undefined });
  }

  private validateIntent(intent: TransactionIntent): TransactionIntent {
    assertGnoAddress(intent.account);
    if (intent.expectsReceipt !== undefined && typeof intent.expectsReceipt !== 'boolean') throw new Error('Receipt expectation must be an explicit boolean.');
    if (intent.recipient) assertGnoAddress(intent.recipient);
    if (!intent.label || intent.label.length > 200) throw new Error('A transaction needs a concise review label.');
    if (intent.deadline) int64Amount(intent.deadline);
    const permitted = new Set(Object.values(this.manifest.realms));
    if (!Array.isArray(intent.messages) || !intent.messages.length || intent.messages.length > 16) throw new Error('Expected 1–16 native calls.');
    for (const message of intent.messages) {
      if (message.type !== '/vm.m_call' || message.value.caller !== intent.account || !permitted.has(message.value.pkg_path)
        || !/^[A-Z][a-zA-Z0-9_]*$/.test(message.value.func) || !Array.isArray(message.value.args) || !message.value.args.every(arg => typeof arg === 'string')) {
        throw new Error('The transaction contains an invalid call or an unconfigured realm.');
      }
      attachedCoins(message.value.send);
      if (attachedCoins(message.value.max_deposit) > BigInt(this.manifest.gas.maxDepositRaw)) throw new Error('The call exceeds the configured storage deposit cap.');
    }
    const cloned = structuredClone(intent);
    for (const message of cloned.messages) { Object.freeze(message.value.args); Object.freeze(message.value); Object.freeze(message); }
    Object.freeze(cloned.messages);
    return Object.freeze(cloned);
  }

  private assertAvailable(): void {
    if (this.disposed) throw new Error('This transaction controller was disposed.');
    if (this.busy) throw new Error('A transaction is already in progress.');
    if (this.state.phase === 'unknown') throw new Error('Resolve the existing transaction in wallet activity or check its hash before signing again.');
  }
  private retain(pending: PendingTransaction): boolean {
    this.memory.set(pending.hash, pending);
    if (!this.storage) return false;
    try { this.storage.setItem(this.key(pending.account), JSON.stringify(this.listPending(pending.account))); return true; } catch { return false; }
  }
  private forget(pending: PendingTransaction): void {
    const remaining = this.listPending(pending.account).filter(item => item.hash !== pending.hash);
    this.memory.delete(pending.hash);
    try {
      if (remaining.length) this.storage?.setItem(this.key(pending.account), JSON.stringify(remaining));
      else this.storage?.removeItem(this.key(pending.account));
    } catch { /* A stale reference is harmless: recovery only queries the known hash. */ }
  }
  private key(account: string): string { return `gaze.live.pending.v1:${deploymentKey(this.manifest, account)}`; }
  private set(state: Omit<TransactionState, 'updatedAt'> & { updatedAt?: number }): TransactionState {
    this.state = { ...state, updatedAt: Date.now() };
    for (const listener of this.listeners) listener(this.state);
    return this.state;
  }
}

function attachedCoins(value: string): bigint {
  if (value === '') return 0n;
  const match = /^(0|[1-9]\d*)ugnot$/.exec(value);
  if (!match) throw new Error('Native collateral and storage caps must be exact ugnot coin strings.');
  return BigInt(int64Amount(match[1], true));
}

function matchesDeployment(pending: PendingTransaction, manifest: DeploymentManifest, account: string): boolean {
  return pending.account === account && pending.deploymentId === manifest.deploymentId && pending.chainId === manifest.chainId
    && pending.rpcUrl === manifest.rpcUrl && pending.protocolRevision === manifest.protocolRevision
    && pending.anchor?.height === manifest.anchor?.height && pending.anchor?.blockHash === manifest.anchor?.blockHash;
}

function readPending(value: unknown): PendingTransaction | null {
  try {
    const item = record(value, 'Pending transaction');
    const anchor = record(item.anchor, 'Pending deployment anchor');
    if (item.schemaVersion !== 1 || typeof item.deploymentId !== 'string' || typeof item.chainId !== 'string'
      || typeof item.rpcUrl !== 'string' || typeof item.protocolRevision !== 'string' || typeof item.account !== 'string'
      || typeof item.hash !== 'string' || typeof item.label !== 'string' || item.label.length > 200
      || typeof anchor.height !== 'string' || typeof anchor.blockHash !== 'string'
      || typeof item.submittedAt !== 'number' || !Number.isSafeInteger(item.submittedAt) || item.submittedAt < 0) return null;
    assertGnoAddress(item.account);
    int64Amount(anchor.height);
    if (!/^[A-Fa-f0-9]{64}$/.test(anchor.blockHash)) return null;
    return { schemaVersion: 1, deploymentId: item.deploymentId, chainId: item.chainId, rpcUrl: item.rpcUrl,
      protocolRevision: item.protocolRevision, anchor: { height: anchor.height, blockHash: anchor.blockHash.toUpperCase() },
      account: item.account, hash: normalizeTxHash(item.hash), label: item.label, submittedAt: item.submittedAt,
      ...(typeof item.marketId === 'string' ? { marketId: item.marketId } : {}),
      ...(typeof item.recipient === 'string' ? { recipient: item.recipient } : {}),
      ...(typeof item.expectsReceipt === 'boolean' ? { expectsReceipt: item.expectsReceipt } : {}),
    };
  } catch { return null; }
}

function browserStorage(): ReferenceStorage | null {
  try { return typeof window !== 'undefined' ? window.localStorage : null; } catch { return null; }
}

function messageOf(error: unknown): string { return error instanceof Error ? error.message : String(error); }
