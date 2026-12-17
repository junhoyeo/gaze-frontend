import { int64Amount, rawAmount } from './amounts';
import { assertGnoAddress, normalizeTxHash, record } from './encoding';
import { deploymentKey, unifiedOrders, type DeploymentManifest } from './manifest';
import { makeTransaction, type MsgCall, type WalletTransactionRequest } from './messages';
import { assertNativeTransactionMatches, readNativeCall } from './native-transaction';
import type { RpcClient, TransactionResult } from './rpc';
import { assertSimulationMatches, verifySimulationBeforeSigning, type SimulationPreview, type SimulationRpc } from './simulation';
import { WalletRequestError, type AdenaAdapter } from './wallet';

export type TransactionPhase = 'idle' | 'review' | 'awaiting_wallet' | 'submitted' | 'checking' | 'refreshing' | 'confirmed' | 'rejected' | 'failed' | 'unknown' | 'not_submitted';
/** Reviewed call parameters retained for receipt verification after a reload. */
export interface ReceiptExpectation {
  action: 'buy' | 'sell' | 'mint-vault';
  buyYes: boolean;
  inputRaw: string;
  allowVaultMint: boolean;
  unified?: boolean;
  minimumOutputRaw: string;
  bookLimitBps: number;
  deadline: string;
}
export interface TransactionIntent {
  account: string;
  label: string;
  messages: MsgCall[];
  memo?: string;
  marketId?: string;
  recipient?: string;
  deadline?: string;
  expectsReceipt?: boolean;
  receiptExpectation?: ReceiptExpectation;
  simulation?: SimulationPreview;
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
  receiptExpectation?: ReceiptExpectation;
  submittedAt: number;
  signingAttemptId?: string;
  /** Present for every new send. Legacy hash-only references are explicitly unbound. */
  messages?: MsgCall[];
  memo?: string;
}
export interface SigningAttempt extends Omit<PendingTransaction, 'hash' | 'submittedAt' | 'signingAttemptId'> {
  id: string;
  requestedAt: number;
  messages: MsgCall[];
  memo: string;
}
export interface TransactionState {
  phase: TransactionPhase;
  updatedAt: number;
  intent?: TransactionIntent;
  hash?: string;
  pending?: PendingTransaction;
  signingAttempt?: SigningAttempt;
  execution?: TransactionResult;
  error?: string;
  notice?: string;
}
export type ReferenceStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export interface ControllerOptions {
  manifest: DeploymentManifest;
  wallet: Pick<AdenaAdapter, 'send'>;
  rpc: Pick<RpcClient, 'verifyDeployment' | 'getBalance' | 'pollTransaction'> & Partial<SimulationRpc>;
  /** Defaults to the deployment capability. Live UI always sets this to true. */
  requireSimulation?: boolean;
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
  private attempts = new Map<string, SigningAttempt>();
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
    this.assertAvailable(intent.account);
    const reviewed = this.validateIntent(intent);
    return this.set({ phase: 'review', intent: reviewed });
  }

  async submit(intent: TransactionIntent, onConfirmed?: RefreshAfterExecution): Promise<TransactionState> {
    this.assertAvailable(intent.account);
    this.busy = true;
    this.set({ phase: 'review' });
    let reviewed: TransactionIntent;
    let attempt: SigningAttempt | undefined;
    let walletRequested = false;
    try {
      reviewed = this.validateIntent(intent);
      this.set({ phase: 'review', intent: reviewed });
      if (this.listPending(reviewed.account).length || this.listSigningAttempts(reviewed.account).length) throw new Error('Resolve the existing transaction or signing request in Activity before signing another transaction.');
      const readiness = await this.options.rpc.verifyDeployment(this.manifest, this.abort.signal);
      if (!readiness.canSign || !this.manifest.anchor) throw new Error(readiness.reason ?? 'The deployment is not ready for signing.');
      const unifiedTrade = reviewed.messages.some(({ value }) => value.pkg_path === this.manifest.realms.router
        && ['BuyUnified', 'SellUnified'].includes(value.func));
      if (unifiedTrade !== !!reviewed.receiptExpectation?.unified) throw new Error('The reviewed route ABI differs from the signed call.');
      if (!unifiedOrders(this.manifest) && (unifiedTrade || reviewed.messages.some(({ value }) => value.pkg_path === this.manifest.realms.pmrouter))) {
        throw new Error('Unified execution is not available on this deployment. Refresh and review again.');
      }
      if (reviewed.deadline) {
        const nodeSeconds = BigInt(Math.floor(Date.parse(readiness.status.time) / 1000));
        const localSeconds = BigInt(Math.floor(Date.now() / 1000));
        if (BigInt(reviewed.deadline) <= (nodeSeconds > localSeconds ? nodeSeconds : localSeconds)) throw new Error('The reviewed transaction expired. Request a new quote.');
      }
      const request: WalletTransactionRequest = reviewed.simulation
        ? { ...structuredClone(reviewed.simulation.request), messages: structuredClone(reviewed.messages), memo: reviewed.memo }
        : makeTransaction(this.manifest, reviewed.messages, reviewed.memo);
      if (this.options.requireSimulation ?? this.manifest.capabilities.simulation) {
        if (!reviewed.simulation || !reviewed.memo) throw new Error('A successful native simulation of this exact review is required before signing.');
        if (!this.options.rpc.abciQuery || !this.options.rpc.simulateEncodedTransaction || !this.options.rpc.status || !this.options.rpc.consensusGasLimit) throw new Error('The RPC adapter does not support required native transaction simulation.');
        await verifySimulationBeforeSigning(this.options.rpc as SimulationRpc, this.manifest, reviewed.simulation, request, this.abort.signal);
      }
      const available = await this.options.rpc.getBalance(reviewed.account);
      const maximumDebit = reviewed.messages.reduce((sum, message) => sum + attachedCoins(message.value.send) + attachedCoins(message.value.max_deposit), rawAmount(String(request.gasFee)));
      if (available < maximumDebit) throw new Error('Insufficient GNOT for the input, gas fee, and maximum storage deposit.');
      if (reviewed.simulation) await assertSimulationMatches(this.manifest, reviewed.simulation, request);
      this.abort.signal.throwIfAborted();
      attempt = this.createAttempt(reviewed);
      if (!this.retainAttempt(attempt)) {
        this.forgetAttempt(attempt);
        throw new Error('This browser cannot retain a signing request across reload. Enable site storage before signing. Adena was not asked to submit a transaction.');
      }
      this.set({ ...this.state, phase: 'awaiting_wallet', signingAttempt: attempt, intent: { ...reviewed, memo: attempt.memo } });
      walletRequested = true;
      const broadcast = await this.options.wallet.send({ ...request, memo: attempt.memo }, {
        account: reviewed.account, chainId: this.manifest.chainId, rpcUrl: this.manifest.rpcUrl,
      });
      const pending = this.promoteAttempt(attempt, broadcast.hash);
      return await this.verify(pending, onConfirmed);
    } catch (error) {
      const notRequested = !walletRequested || (error instanceof WalletRequestError && ['locked', 'context_changed', 'unavailable'].includes(error.kind));
      if (attempt && notRequested) this.forgetAttempt(attempt);
      const phase: TransactionPhase = this.state.hash || (walletRequested && !notRequested)
        ? 'unknown' : error instanceof WalletRequestError && error.kind === 'rejected' ? 'rejected' : 'failed';
      return this.set({ ...this.state, phase, signingAttempt: notRequested ? undefined : this.state.signingAttempt, error: messageOf(error) });
    } finally { this.busy = false; }
  }

  /** Verifies an already submitted hash. This path has no wallet-signing call. */
  async recover(pending: PendingTransaction, onConfirmed?: RefreshAfterExecution): Promise<TransactionState> {
    if (this.busy || this.disposed) throw new Error('A transaction is already being checked or this controller was disposed.');
    const retained = readPending(pending);
    if (!retained || !matchesDeployment(retained, this.manifest, retained.account)) throw new Error('This pending reference is invalid or belongs to a different deployment.');
    const saved = this.listPending(retained.account).find(item => item.hash === retained.hash);
    // An old UI snapshot cannot downgrade a retained exact-call reference.
    pending = saved?.messages && saved.memo ? saved : retained;
    this.busy = true;
    this.set({ phase: 'checking', hash: normalizeTxHash(pending.hash), pending,
      intent: { account: pending.account, label: pending.label, messages: [], marketId: pending.marketId, recipient: pending.recipient,
        expectsReceipt: pending.expectsReceipt, receiptExpectation: pending.receiptExpectation,
        ...(pending.signingAttemptId ? { memo: `Gaze Live ${pending.signingAttemptId}` } : {}) },
    });
    try {
      const readiness = await this.options.rpc.verifyDeployment(this.manifest, this.abort.signal);
      if (!readiness.anchorVerified) throw new Error('The pending transaction deployment could not be verified.');
      return await this.verify(pending, onConfirmed);
    } catch (error) {
      return this.set({ ...this.state, phase: 'unknown', error: messageOf(error) });
    } finally { this.busy = false; }
  }

  /** A supplied hash is query-only and must identify the exact retained request. */
  async recoverSigningAttempt(attempt: SigningAttempt, hash: string, onConfirmed?: RefreshAfterExecution): Promise<TransactionState> {
    if (this.busy || this.disposed) throw new Error('A transaction is already being checked or this controller was disposed.');
    const saved = this.savedAttempt(attempt);
    const candidate = normalizeTxHash(hash.trim());
    this.busy = true;
    this.set({ phase: 'checking', signingAttempt: saved, intent: intentFromAttempt(saved) });
    try {
      const readiness = await this.options.rpc.verifyDeployment(this.manifest, this.abort.signal);
      if (!readiness.anchorVerified) throw new Error('The signing request deployment could not be verified.');
      const execution = await this.options.rpc.pollTransaction(candidate, {
        timeoutMs: this.options.pollTimeoutMs, intervalMs: this.options.pollIntervalMs, signal: this.abort.signal,
      });
      if (!execution) throw new Error('That hash is not included yet. The signing request remains unresolved; check wallet activity before trying another transaction.');
      if (normalizeTxHash(execution.hash) !== candidate) throw new Error('The node returned a different transaction hash.');
      await assertNativeTransactionMatches(execution, saved);
      const pending = this.promoteAttempt(saved, candidate);
      return await this.verify(pending, onConfirmed, execution);
    } catch (error) {
      return this.set({ ...this.state, phase: 'unknown', error: messageOf(error) });
    } finally { this.busy = false; }
  }

  /** Explicit user resolution, never inferred from a timeout or an absent hash. */
  markNotSubmitted(attempt: SigningAttempt, checkedWallet: boolean): TransactionState {
    if (this.busy || this.disposed) throw new Error('Finish the current wallet request or execution check first.');
    if (checkedWallet !== true) throw new Error('Check wallet activity and explicitly confirm that this request was not submitted.');
    const saved = this.savedAttempt(attempt);
    if (!this.forgetAttempt(saved)) throw new Error('The browser could not clear this recovery record. Enable site storage and try again.');
    return this.set({ phase: 'not_submitted', intent: intentFromAttempt(saved),
      notice: 'You marked this request as not submitted after checking wallet activity. No replacement transaction was sent.',
    });
  }

  listPending(account: string): PendingTransaction[] {
    assertGnoAddress(account);
    const references = new Map<string, PendingTransaction>();
    try {
      const saved = this.storage?.getItem(this.key(account));
      if (saved && saved.length < 512_000) {
        const values: unknown = JSON.parse(saved);
        if (Array.isArray(values)) for (const value of values.slice(0, 100)) {
          const item = readPending(value);
          if (item && matchesDeployment(item, this.manifest, account)) references.set(item.hash, item);
        }
      }
    } catch { /* Storage is optional. Chain reads remain authoritative. */ }
    for (const [hash, pending] of this.memory) if (matchesDeployment(pending, this.manifest, account)) references.set(hash, pending);
    return [...references.values()].sort((a, b) => b.submittedAt - a.submittedAt).map(value => structuredClone(value));
  }

  listSigningAttempts(account: string): SigningAttempt[] {
    assertGnoAddress(account);
    const references = new Map<string, SigningAttempt>();
    try {
      const saved = this.storage?.getItem(this.attemptKey(account));
      if (saved && saved.length < 512_000) {
        const values: unknown = JSON.parse(saved);
        if (Array.isArray(values)) for (const value of values.slice(0, 100)) {
          const item = readSigningAttempt(value);
          if (item && matchesDeployment(item, this.manifest, account)) references.set(item.id, item);
        }
      }
    } catch { /* Signing is separately blocked if a fresh request cannot be retained. */ }
    for (const [id, attempt] of this.attempts) if (matchesDeployment(attempt, this.manifest, account)) references.set(id, attempt);
    const promoted = new Set(this.listPending(account).map(item => item.signingAttemptId));
    return [...references.values()].filter(item => !promoted.has(item.id)).sort((a, b) => b.requestedAt - a.requestedAt).map(value => structuredClone(value));
  }

  dispose(): void {
    this.disposed = true;
    this.abort.abort();
    this.listeners.clear();
  }

  private async verify(pending: PendingTransaction, onConfirmed?: RefreshAfterExecution, included?: TransactionResult): Promise<TransactionState> {
    this.set({ ...this.state, phase: 'checking', error: undefined });
    const execution = included ?? await this.options.rpc.pollTransaction(pending.hash, {
      timeoutMs: this.options.pollTimeoutMs, intervalMs: this.options.pollIntervalMs, signal: this.abort.signal,
    });
    if (!execution) return this.set({ ...this.state, phase: 'unknown', error: 'The transaction is still unconfirmed or not yet indexed. Check this hash again; do not submit a replacement automatically.' });
    try {
      if (normalizeTxHash(execution.hash) !== normalizeTxHash(pending.hash)) throw new Error('The node returned a different transaction hash.');
      if (pending.messages && pending.memo) await assertNativeTransactionMatches(execution, { messages: pending.messages, memo: pending.memo });
      else this.set({ ...this.state, notice: 'Legacy transaction reference: the original native calls and memo were not retained. Execution and refreshed state can be checked, but this hash cannot be matched to an exact reviewed request.' });
    } catch (error) {
      return this.set({ ...this.state, phase: 'unknown', execution, error: `Included transaction could not be matched to the reviewed request: ${messageOf(error)}. The pending reference remains saved.` });
    }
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
    if (intent.expectsReceipt && (!intent.receiptExpectation || !intent.marketId || !intent.recipient)) {
      throw new Error('A trade must retain its reviewed receipt parameters, market, and recipient.');
    }
    if (intent.receiptExpectation) {
      readReceiptExpectation(intent.receiptExpectation);
      if (!intent.expectsReceipt || intent.deadline !== intent.receiptExpectation.deadline) throw new Error('Reviewed receipt parameters do not match the transaction intent.');
    }
    if (intent.recipient) assertGnoAddress(intent.recipient);
    if (!intent.label || intent.label.length > 200) throw new Error('A transaction needs a concise review label.');
    if (intent.deadline) int64Amount(intent.deadline);
    if (intent.memo !== undefined && !validSigningMemo(intent.memo)) throw new Error('Review memo must identify a unique Gaze signing attempt.');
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
    cloned.messages = cloned.messages.map(readNativeCall);
    for (const message of cloned.messages) { Object.freeze(message.value.args); Object.freeze(message.value); Object.freeze(message); }
    Object.freeze(cloned.messages);
    if (cloned.receiptExpectation) Object.freeze(cloned.receiptExpectation);
    if (cloned.simulation) freezeReview(cloned.simulation);
    return Object.freeze(cloned);
  }

  private assertAvailable(account: string): void {
    if (this.disposed) throw new Error('This transaction controller was disposed.');
    if (this.busy) throw new Error('A transaction is already in progress.');
    if (this.state.phase === 'unknown' && this.state.intent?.account === account) throw new Error('Resolve the existing transaction in wallet activity or check its hash before signing again.');
  }
  private retain(pending: PendingTransaction): boolean {
    this.memory.set(pending.hash, pending);
    if (!this.storage) return false;
    return this.writeReferences(this.key(pending.account), this.listPending(pending.account));
  }
  private forget(pending: PendingTransaction): void {
    if (pending.signingAttemptId && !this.forgetAttempt({ account: pending.account, id: pending.signingAttemptId })) return;
    const remaining = this.listPending(pending.account).filter(item => item.hash !== pending.hash);
    if (this.writeReferences(this.key(pending.account), remaining)) this.memory.delete(pending.hash);
  }
  private key(account: string): string { return `gaze.live.pending.v1:${deploymentKey(this.manifest, account)}`; }
  private attemptKey(account: string): string { return `gaze.live.signing.v1:${deploymentKey(this.manifest, account)}`; }
  private createAttempt(intent: TransactionIntent): SigningAttempt {
    const memo = intent.memo ?? newSigningMemo();
    const id = memo.slice('Gaze Live '.length);
    return {
      schemaVersion: 1, id, requestedAt: Date.now(), memo, messages: structuredClone(intent.messages),
      deploymentId: this.manifest.deploymentId, chainId: this.manifest.chainId, rpcUrl: this.manifest.rpcUrl,
      protocolRevision: this.manifest.protocolRevision, anchor: structuredClone(this.manifest.anchor!),
      account: intent.account, label: intent.label, marketId: intent.marketId, recipient: intent.recipient,
      expectsReceipt: intent.expectsReceipt ?? false, receiptExpectation: intent.receiptExpectation,
    };
  }
  private savedAttempt(attempt: SigningAttempt): SigningAttempt {
    if (!matchesDeployment(attempt, this.manifest, attempt.account)) throw new Error('This signing request belongs to a different deployment.');
    const saved = this.listSigningAttempts(attempt.account).find(item => item.id === attempt.id);
    if (!saved) throw new Error('This signing request was already resolved or promoted to a transaction hash.');
    return saved;
  }
  private retainAttempt(attempt: SigningAttempt): boolean {
    this.attempts.set(attempt.id, attempt);
    return this.writeReferences(this.attemptKey(attempt.account), this.listSigningAttempts(attempt.account));
  }
  private forgetAttempt(attempt: Pick<SigningAttempt, 'account' | 'id'>): boolean {
    const remaining = this.listSigningAttempts(attempt.account).filter(item => item.id !== attempt.id);
    const cleared = this.writeReferences(this.attemptKey(attempt.account), remaining);
    if (cleared) this.attempts.delete(attempt.id);
    return cleared;
  }
  private promoteAttempt(attempt: SigningAttempt, hash: string): PendingTransaction {
    const { id, requestedAt, ...identity } = attempt;
    const pending: PendingTransaction = { ...identity, hash: normalizeTxHash(hash), submittedAt: requestedAt, signingAttemptId: id };
    const retained = this.retain(pending);
    if (retained) this.forgetAttempt(attempt);
    this.set({ ...this.state, phase: 'submitted', hash: pending.hash, pending, signingAttempt: retained ? undefined : attempt,
      ...(!retained ? { notice: 'The transaction hash could not be retained. The original signing request remains saved; copy this hash before closing the page.' } : {}),
    });
    return pending;
  }
  private writeReferences(key: string, values: unknown[]): boolean {
    if (!this.storage) return false;
    try {
      if (values.length) {
        const encoded = JSON.stringify(values);
        if (encoded.length >= 512_000) return false;
        this.storage.setItem(key, encoded);
        return this.storage.getItem(key) === encoded;
      }
      this.storage.removeItem(key);
      return this.storage.getItem(key) === null;
    } catch { return false; }
  }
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

function matchesDeployment(pending: Pick<PendingTransaction, 'account' | 'deploymentId' | 'chainId' | 'rpcUrl' | 'protocolRevision' | 'anchor'>, manifest: DeploymentManifest, account: string): boolean {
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
    if (item.recipient !== undefined) assertGnoAddress(item.recipient as string);
    int64Amount(anchor.height);
    if (!/^[A-Fa-f0-9]{64}$/.test(anchor.blockHash)) return null;
    const receiptExpectation = item.receiptExpectation === undefined ? undefined : readReceiptExpectation(item.receiptExpectation);
    if (receiptExpectation && (item.expectsReceipt !== true || typeof item.marketId !== 'string' || typeof item.recipient !== 'string')) return null;
    let messages: MsgCall[] | undefined, memo: string | undefined;
    if (item.messages !== undefined || item.memo !== undefined) {
      if (!Array.isArray(item.messages) || item.messages.length < 1 || item.messages.length > 16 || typeof item.memo !== 'string' || !validSigningMemo(item.memo)) return null;
      messages = item.messages.map(readNativeCall); memo = item.memo;
      if (messages.some(message => message.value.caller !== item.account)) return null;
      if (item.signingAttemptId !== undefined && memo !== `Gaze Live ${item.signingAttemptId}`) return null;
    }
    return { schemaVersion: 1, deploymentId: item.deploymentId, chainId: item.chainId, rpcUrl: item.rpcUrl,
      protocolRevision: item.protocolRevision, anchor: { height: anchor.height, blockHash: anchor.blockHash.toUpperCase() },
      account: item.account, hash: normalizeTxHash(item.hash), label: item.label, submittedAt: item.submittedAt,
      ...(typeof item.marketId === 'string' ? { marketId: item.marketId } : {}),
      ...(typeof item.recipient === 'string' ? { recipient: item.recipient } : {}),
      ...(typeof item.expectsReceipt === 'boolean' ? { expectsReceipt: item.expectsReceipt } : {}),
      ...(receiptExpectation ? { receiptExpectation } : {}),
      ...(typeof item.signingAttemptId === 'string' && validAttemptId(item.signingAttemptId) ? { signingAttemptId: item.signingAttemptId } : {}),
      ...(messages && memo ? { messages, memo } : {}),
    };
  } catch { return null; }
}

function readSigningAttempt(value: unknown): SigningAttempt | null {
  try {
    const item = record(value, 'Signing request');
    if (typeof item.id !== 'string' || !validAttemptId(item.id) || item.memo !== `Gaze Live ${item.id}`
      || !Array.isArray(item.messages) || item.messages.length < 1 || item.messages.length > 16) return null;
    const pending = readPending({ ...item, hash: '0'.repeat(64), submittedAt: item.requestedAt });
    if (!pending) return null;
    const { hash: _hash, submittedAt, signingAttemptId: _id, ...identity } = pending;
    const messages = item.messages.map(readNativeCall);
    if (messages.some(message => message.value.caller !== identity.account)) return null;
    return { ...identity, id: item.id, requestedAt: submittedAt, memo: item.memo, messages };
  } catch { return null; }
}

function validAttemptId(value: string): boolean { return /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value); }
function validSigningMemo(value: string): boolean { return value.startsWith('Gaze Live ') && validAttemptId(value.slice('Gaze Live '.length)); }
/** Allocate once, before simulation; the controller preserves this exact memo. */
export function newSigningMemo(): string { return `Gaze Live ${crypto.randomUUID()}`; }
function freezeReview(value: unknown): void {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return;
  for (const nested of Object.values(value)) freezeReview(nested);
  Object.freeze(value);
}

function intentFromAttempt(attempt: SigningAttempt): TransactionIntent {
  return { account: attempt.account, label: attempt.label, messages: structuredClone(attempt.messages), marketId: attempt.marketId,
    recipient: attempt.recipient, expectsReceipt: attempt.expectsReceipt, receiptExpectation: attempt.receiptExpectation,
    deadline: attempt.receiptExpectation?.deadline, memo: attempt.memo,
  };
}

function readReceiptExpectation(value: unknown): ReceiptExpectation {
  const expected = record(value, 'Reviewed receipt parameters');
  if (expected.action !== 'buy' && expected.action !== 'sell' && expected.action !== 'mint-vault') throw new Error('Invalid reviewed trade action.');
  if (typeof expected.buyYes !== 'boolean' || typeof expected.allowVaultMint !== 'boolean') throw new Error('Reviewed trade outcome and mint policy must be explicit.');
  if (typeof expected.inputRaw !== 'string' || typeof expected.minimumOutputRaw !== 'string' || typeof expected.deadline !== 'string') throw new Error('Reviewed trade quantities must be exact strings.');
  if (typeof expected.bookLimitBps !== 'number' || !Number.isSafeInteger(expected.bookLimitBps) || expected.bookLimitBps < 0 || expected.bookLimitBps >= 10_000) throw new Error('Invalid reviewed book limit.');
  if (expected.unified !== undefined && typeof expected.unified !== 'boolean') throw new Error('Invalid reviewed route ABI.');
  return { action: expected.action, buyYes: expected.buyYes, allowVaultMint: expected.allowVaultMint,
    ...(expected.unified === undefined ? {} : { unified: expected.unified }),
    inputRaw: int64Amount(expected.inputRaw), minimumOutputRaw: int64Amount(expected.minimumOutputRaw),
    deadline: int64Amount(expected.deadline), bookLimitBps: expected.bookLimitBps };
}

function browserStorage(): ReferenceStorage | null {
  try { return typeof window !== 'undefined' ? window.localStorage : null; } catch { return null; }
}

function messageOf(error: unknown): string { return error instanceof Error ? error.message : String(error); }
