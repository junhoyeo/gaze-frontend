import { rawAmount } from './amounts';
import { assertGnoAddress, normalizeTxHash, record } from './encoding';
import { normalizeRpcUrl, type DeploymentManifest } from './manifest';
import type { WalletTransactionRequest } from './messages';
import { readNativePublicKey, type NativePublicKey } from './native-transaction';
import { assertPublicKeyAddress, SIMULATION_KEY_PURPOSE, verifySimulationKeyProof } from './wallet-public-key';

export interface AdenaResponse<T = unknown> {
  code: number;
  status: 'success' | 'failure';
  type: string;
  message: string;
  data: T;
}
/** Narrow API from onbloc/adena-wallet SDK 0.2.0 (ee9dd38d); no global access during SSR. */
export interface AdenaProvider {
  AddEstablish(name: string, chainIds?: string | string[]): Promise<AdenaResponse>;
  GetAccount(): Promise<AdenaResponse>;
  GetNetwork(): Promise<AdenaResponse>;
  AddNetwork(network: { chainId: string; chainName: string; rpcUrl: string }): Promise<AdenaResponse>;
  SwitchNetwork(chainId: string): Promise<AdenaResponse>;
  DoContract(request: WalletTransactionRequest): Promise<AdenaResponse>;
  SignArbitrary?(request: { signer: string; data: string; purpose: string }): Promise<AdenaResponse>;
  On(event: 'changedAccount' | 'changedNetwork', callback: (value: string) => void): void;
}
export interface WalletAccount { address: string; chainId: string; accountNumber: string; sequence: string; publicKey?: NativePublicKey | null }
export interface WalletNetwork { chainId: string; rpcUrl: string; networkName: string }
export interface WalletSnapshot {
  status: 'disconnected' | 'connecting' | 'connected' | 'locked' | 'error';
  account: WalletAccount | null;
  network: WalletNetwork | null;
  error?: string;
  revision: number;
}
export interface WalletContext { account: string; chainId: string; rpcUrl: string }
export class WalletRequestError extends Error {
  constructor(message: string, readonly kind: 'rejected' | 'unavailable' | 'locked' | 'context_changed' | 'failed' | 'unknown', readonly detail?: unknown) {
    super(message);
    this.name = 'WalletRequestError';
  }
}

type Listener = (snapshot: WalletSnapshot) => void;
const eventHubs = new WeakMap<AdenaProvider, Set<() => void>>();
const adapters = new WeakMap<AdenaProvider, AdenaAdapter>();

export class AdenaAdapter {
  private snapshot: WalletSnapshot = { status: 'disconnected', account: null, network: null, revision: 0 };
  private listeners = new Set<Listener>();
  private refreshEpoch = 0;
  private localDisconnected = false;
  private verifiedPublicKeys = new Map<string, NativePublicKey>();
  constructor(private readonly provider: AdenaProvider) {
    let hub = eventHubs.get(provider);
    if (!hub) {
      hub = new Set();
      eventHubs.set(provider, hub);
      const invalidate = () => { for (const listener of hub!) listener(); };
      provider.On('changedAccount', invalidate);
      provider.On('changedNetwork', invalidate);
    }
    hub.add(() => {
      if (this.localDisconnected) return;
      ++this.refreshEpoch;
      this.set({ status: 'connecting', account: null, network: null, revision: this.snapshot.revision + 1 });
      void this.refresh();
    });
  }

  getSnapshot = (): WalletSnapshot => this.snapshot;
  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  async connect(manifest: DeploymentManifest): Promise<WalletSnapshot> {
    this.localDisconnected = false;
    this.set({ ...this.snapshot, status: 'connecting', error: undefined });
    try {
      const response = await this.provider.AddEstablish('Gaze', [manifest.chainId]);
      requireSuccess(response, ['ALREADY_CONNECTED']);
      return await this.refresh();
    } catch (error) {
      this.fail(error);
      throw error;
    }
  }

  async refresh(): Promise<WalletSnapshot> {
    if (this.localDisconnected) return this.snapshot;
    const epoch = ++this.refreshEpoch;
    try {
      const [accountResponse, networkResponse] = await Promise.all([this.provider.GetAccount(), this.provider.GetNetwork()]);
      requireSuccess(accountResponse);
      requireSuccess(networkResponse);
      const account = readAccount(accountResponse.data);
      account.publicKey ??= this.verifiedPublicKeys.get(`${account.chainId}:${account.address}`) ?? null;
      const network = readNetwork(networkResponse.data);
      if (account.chainId !== network.chainId) throw new WalletRequestError('Adena returned inconsistent account and network information. Refresh the wallet.', 'context_changed');
      if (epoch !== this.refreshEpoch) return this.snapshot;
      const changed = account.address !== this.snapshot.account?.address || account.chainId !== this.snapshot.account?.chainId
        || network.rpcUrl !== this.snapshot.network?.rpcUrl;
      this.set({ status: 'connected', account, network, revision: this.snapshot.revision + (changed ? 1 : 0) });
    } catch (error) {
      if (epoch === this.refreshEpoch) this.fail(error);
    }
    return this.snapshot;
  }

  async addNetwork(manifest: DeploymentManifest): Promise<void> {
    requireSuccess(await this.provider.AddNetwork({ chainId: manifest.chainId, chainName: manifest.label ?? `Gaze ${manifest.chainId}`, rpcUrl: manifest.rpcUrl }));
    await this.refresh();
  }

  async switchNetwork(manifest: DeploymentManifest): Promise<WalletSnapshot> {
    requireSuccess(await this.provider.SwitchNetwork(manifest.chainId), ['REDUNDANT_CHANGE_REQUEST']);
    return this.refresh();
  }

  /** Clears only this app's session. Adena keeps its own connection permissions. */
  disconnectLocal(): void {
    this.localDisconnected = true;
    ++this.refreshEpoch;
    this.verifiedPublicKeys.clear();
    this.set({ status: 'disconnected', account: null, network: null, revision: this.snapshot.revision + 1 });
  }

  /** Explicit user action only. This signs off-chain text and never sends a transaction. */
  async ensureSimulationPublicKey(manifest: DeploymentManifest): Promise<NativePublicKey> {
    const snapshot = await this.refresh();
    const account = snapshot.account, network = snapshot.network;
    if (snapshot.status !== 'connected' || !account || !network || account.chainId !== manifest.chainId || network.chainId !== manifest.chainId
      || normalizeRpcUrl(network.rpcUrl) !== normalizeRpcUrl(manifest.rpcUrl)) throw new WalletRequestError('Connect the reviewed account and deployment network before verifying its public key.', 'context_changed');
    if (account.publicKey) return structuredClone(account.publicKey);
    if (!this.provider.SignArbitrary) throw new WalletRequestError('This Adena version cannot share a new account public key through a domain-bound off-chain message. Update Adena before using Live trading.', 'unavailable');
    if (typeof window === 'undefined' || window.location.origin === 'null') throw new WalletRequestError('Public-key verification requires a browser page with an origin.', 'unavailable');
    const challenge = { signer: account.address, chainId: manifest.chainId, origin: window.location.origin, purpose: SIMULATION_KEY_PURPOSE,
      data: `Gaze Live transaction simulation\nShare only my public key for a local transaction dry run.\nThis message does not authorize a transaction or transfer funds.\nChain: ${manifest.chainId}\nAddress: ${account.address}\nNonce: ${crypto.randomUUID()}` };
    const response = await this.provider.SignArbitrary({ signer: challenge.signer, data: challenge.data, purpose: challenge.purpose });
    requireSuccess(response);
    const key = verifySimulationKeyProof(response.data, challenge);
    const current = await this.refresh();
    if (current.revision !== snapshot.revision || current.account?.address !== challenge.signer || current.account.chainId !== challenge.chainId
      || current.network?.rpcUrl !== manifest.rpcUrl) throw new WalletRequestError('The wallet account or network changed while verifying the public key.', 'context_changed');
    this.verifiedPublicKeys.set(`${challenge.chainId}:${challenge.signer}`, key);
    this.set({ ...current, account: { ...current.account, publicKey: key } });
    return structuredClone(key);
  }

  async send(request: WalletTransactionRequest, context: WalletContext): Promise<{ hash: string; raw: AdenaResponse }> {
    const snapshot = await this.refresh();
    if (snapshot.status !== 'connected' || !snapshot.account || !snapshot.network) {
      throw new WalletRequestError(snapshot.error ?? 'Connect and unlock Adena before signing.', snapshot.status === 'locked' ? 'locked' : 'context_changed');
    }
    if (snapshot.account.address !== context.account || snapshot.account.chainId !== context.chainId || snapshot.network.chainId !== context.chainId
      || normalizeRpcUrl(snapshot.network.rpcUrl) !== normalizeRpcUrl(context.rpcUrl)) {
      throw new WalletRequestError('Your account or network changed. Review a new transaction before signing.', 'context_changed');
    }
    if (request.networkInfo.chainId !== context.chainId || normalizeRpcUrl(request.networkInfo.rpcUrl) !== normalizeRpcUrl(context.rpcUrl)
      || request.messages.some(message => message.type !== '/vm.m_call' || message.value.caller !== context.account)) {
      throw new WalletRequestError('Transaction context does not match the reviewed account and network.', 'context_changed');
    }
    let response: AdenaResponse;
    try { response = await this.provider.DoContract(structuredClone(request)); }
    catch (error) {
      throw new WalletRequestError('Adena did not return a transaction result. Check wallet activity before creating another transaction.', 'unknown', error);
    }
    if (!response || typeof response !== 'object') throw new WalletRequestError('Adena returned no transaction response. Check wallet activity before creating another transaction.', 'unknown', response);
    // A hash is enough to begin independent verification, even if wallet-side status is ambiguous.
    const data = response.data && typeof response.data === 'object' ? response.data as Record<string, unknown> : {};
    if (typeof data.hash === 'string') {
      try { return { hash: normalizeTxHash(data.hash), raw: response }; }
      catch { throw new WalletRequestError('Adena returned an invalid hash. Check wallet activity before retrying.', 'unknown', response); }
    }
    if (response.status !== 'success') {
      // In Adena 1.24.0 TRANSACTION_REJECTED is also the popup-close fallback.
      // It can be delivered after signing/broadcast started, so even an explicit
      // rejection response cannot establish that this dispatched call was unsent.
      throw new WalletRequestError(isRejected(response)
        ? 'Adena closed or rejected the request without a hash. It may already have been submitted; check wallet activity before creating another transaction.'
        : 'Adena reported a transaction error without a hash. Check wallet activity before creating another transaction.', 'unknown', response);
    }
    throw new WalletRequestError('Adena returned no transaction hash. Check wallet activity before creating another transaction.', 'unknown', response);
  }

  private set(snapshot: WalletSnapshot): void {
    this.snapshot = snapshot;
    for (const listener of this.listeners) listener(snapshot);
  }
  private fail(error: unknown): void {
    const kind = error instanceof WalletRequestError ? error.kind : 'failed';
    this.set({ status: kind === 'locked' ? 'locked' : 'error', account: null, network: null,
      error: error instanceof Error ? error.message : 'Adena is unavailable.', revision: this.snapshot.revision + 1 });
  }
}

/** A single adapter and event bridge per injected provider; mount/unmount does not add wallet listeners. */
export function getAdenaAdapter(): AdenaAdapter | null {
  if (typeof window === 'undefined') return null;
  const provider = (window as Window & { adena?: AdenaProvider }).adena;
  if (!provider || typeof provider.GetAccount !== 'function' || typeof provider.GetNetwork !== 'function'
    || typeof provider.DoContract !== 'function' || typeof provider.AddEstablish !== 'function' || typeof provider.On !== 'function') return null;
  let adapter = adapters.get(provider);
  if (!adapter) {
    adapter = new AdenaAdapter(provider);
    adapters.set(provider, adapter);
    const refresh = () => { void adapter!.refresh(); };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });
  }
  return adapter;
}

function requireSuccess(response: AdenaResponse, accepted: string[] = []): void {
  if (response.status === 'success' || accepted.includes(response.type)) return;
  const kind = /WALLET_LOCKED/.test(response.type) ? 'locked' : isRejected(response) ? 'rejected' : 'failed';
  throw new WalletRequestError(response.message || `Adena returned ${response.type}.`, kind, response);
}

function isRejected(value: unknown): boolean {
  if (value instanceof Error) return /\buser\s+(?:has\s+)?(?:rejected|cancelled|canceled|denied)\b|\b(?:request|signature)\s+(?:was\s+)?(?:rejected|cancelled|canceled)\s+by\s+(?:the\s+)?user\b/i.test(value.message);
  if (typeof value !== 'object' || value === null) return false;
  const response = value as Record<string, unknown>;
  // These names identify a wallet decision/close response for UI wording only.
  // After DoContract, none of them establishes that submission did not happen.
  return typeof response.type === 'string' && /^(TRANSACTION_REJECTED|SIGN_REJECTED|CONNECTION_REJECTED|ADD_NETWORK_REJECTED|SWITCH_NETWORK_REJECTED)$/.test(response.type);
}

function readAccount(value: unknown): WalletAccount {
  const account = record(value, 'Adena account');
  if (typeof account.address !== 'string' || typeof account.chainId !== 'string' || !account.chainId
    || typeof account.accountNumber !== 'string' || typeof account.sequence !== 'string') throw new WalletRequestError('Adena returned incomplete account information.', 'failed');
  rawAmount(account.accountNumber, 'Account number');
  rawAmount(account.sequence, 'Sequence');
  const publicKey = account.publicKey == null ? null : readNativePublicKey(account.publicKey);
  if (publicKey) assertPublicKeyAddress(publicKey, account.address);
  return { address: assertGnoAddress(account.address), chainId: account.chainId, accountNumber: account.accountNumber, sequence: account.sequence, publicKey };
}

function readNetwork(value: unknown): WalletNetwork {
  const network = record(value, 'Adena network');
  if (typeof network.chainId !== 'string' || !network.chainId || typeof network.rpcUrl !== 'string') throw new WalletRequestError('Adena returned incomplete network information.', 'failed');
  return { chainId: network.chainId, rpcUrl: normalizeRpcUrl(network.rpcUrl), networkName: typeof network.networkName === 'string' ? network.networkName : network.chainId };
}
