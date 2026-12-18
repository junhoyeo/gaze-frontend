import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { loadManifest, validateManifest, type DeploymentManifest } from '../core/manifest';
import { RpcClient, type DeploymentReadiness, type TransactionResult } from '../core/rpc';
import { assertMainnetManifest, isMainnetDeployment, MainnetPendingError } from '../core/mainnet';
import { requestedNetwork, type LiveNetwork } from '../../app/networks';
import { getAdenaAdapter, type AdenaAdapter, type WalletSnapshot } from '../core/wallet';
import { TransactionController, newSigningMemo, type TransactionState, type PendingTransaction, type ReceiptExpectation, type SigningAttempt } from '../core/transactions';
import { makeTransaction, type MsgCall } from '../core/messages';
import { applyActionBudgets } from '../core/budgets';
import { simulateNativeTransaction, SimulationError, type NativePublicKey, type SimulationPreview } from '../core/simulation';
import { LiveApi } from '../data/api';
import type { LiveMarket, RouteQuote } from '../data/types';
import { receiptForTransaction } from '../data/schema';
import { errorText } from './primitives';

const ONYX_MANIFEST_URL = '/deployments/onyx.json';
const MAINNET_MANIFEST_URL = '/deployments/mainnet.json';
const ACTIVATION_CHECK_MS = 60_000;
const PREFERENCE_KEY = 'gaze.live.deployment.v1';
const WALLET_SESSION_KEY = 'gaze.live.wallet.v1';

function walletScope(manifest: DeploymentManifest) {
	return JSON.stringify([manifest.deploymentId, manifest.chainId, manifest.rpcUrl]);
}

const ACTIVE_PHASES = ['review', 'awaiting_wallet', 'submitted', 'checking', 'refreshing'];
export interface Review {
	label: string;
	account: string;
	recipient?: string;
	messages: MsgCall[];
	market?: LiveMarket;
	route?: RouteQuote;
	deadline?: bigint;
	summary: Array<{ label: string; value: string }>;
	notice?: string;
}
type PreparedReview = Review & { memo: string };
export interface ReviewSimulation {
	phase: 'running' | 'ready' | 'key_required' | 'checking_key' | 'failed';
	preview?: SimulationPreview;
	error?: string;
}

/** Check only while the tab is visible, including the first return after activation. */
export function useMainnetRecheck(enabled: boolean, check: () => Promise<void>) {
	const retry = useEffectEvent(check);
	useEffect(() => {
		if (!enabled) return;
		const recheck = () => { if (!document.hidden) void retry(); };
		const timer = window.setInterval(recheck, ACTIVATION_CHECK_MS);
		document.addEventListener('visibilitychange', recheck);
		return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', recheck); };
	}, [enabled]);
}

export function useLive(defaultManifestURL: string) {
	const [liveNetwork, setLiveNetwork] = useState<LiveNetwork>();
	const [pendingRealm, setPendingRealm] = useState<string | null>(null);
	const verification = useRef<AbortController | null>(null);
	const [manifest, setManifest] = useState<DeploymentManifest | null>(null);
	const [api, setApi] = useState<LiveApi | null>(null);
	const [rpc, setRpc] = useState<RpcClient | null>(null);
	const [readiness, setReadiness] = useState<DeploymentReadiness | null>(null);
	const [adapter, setAdapter] = useState<AdenaAdapter | null>(null);
	const [wallet, setWallet] = useState<WalletSnapshot | null>(null);
	const [controller, setController] = useState<TransactionController | null>(null);
	const [transaction, setTransaction] = useState<TransactionState | null>(null);
	const [receipt, setReceipt] = useState<RouteQuote | null>(null);
	const [receiptMarket, setReceiptMarket] = useState<LiveMarket | null>(null);
	const [balance, setBalance] = useState<bigint | null>(null);
	const [revision, setRevision] = useState(0);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState('');
	const [review, setReview] = useState<PreparedReview | null>(null);
	const [simulation, setSimulation] = useState<ReviewSimulation | null>(null);
	const reviewRef = useRef<PreparedReview | null>(null);
	const simulationRequest = useRef(0);
	const simulationAbort = useRef<AbortController | null>(null);
	const generation = useRef(0);
	const readinessRequest = useRef(0);
	const balanceRequest = useRef(0);
	const controllerRef = useRef<TransactionController | null>(null);
	const walletMatches = wallet?.account?.chainId === manifest?.chainId && wallet?.network?.rpcUrl === manifest?.rpcUrl;
	const account = wallet?.status === 'connected' && walletMatches ? wallet.account?.address ?? '' : '';
	const busy = !!transaction && ACTIVE_PHASES.includes(transaction.phase);
	const accountRef = useRef(account);
	accountRef.current = account;
	const closeReview = useCallback(() => {
		reviewRef.current = null;
		simulationRequest.current++;
		simulationAbort.current?.abort();
		setReview(null); setSimulation(null);
	}, []);

	const configure = useCallback(async (source: unknown, preference: 'save' | 'clear' | 'keep' = 'save') => {
		if (ACTIVE_PHASES.includes(controllerRef.current?.getSnapshot().phase ?? '')) {
			setError('Finish the current wallet request or execution check before changing deployments.');
			return;
		}
		const epoch = ++generation.current;
		verification.current?.abort();
		const abort = new AbortController();
		verification.current = abort;
		const selection = preference === 'keep' ? requestedNetwork(location.search) : undefined;
		const mainnet = source === MAINNET_MANIFEST_URL;
		setLiveNetwork(mainnet ? 'mainnet' : source === ONYX_MANIFEST_URL ? 'onyx' : 'custom');
		if (!mainnet) setPendingRealm(null);
		readinessRequest.current++; balanceRequest.current++;
		closeReview();
		setAdapter(null); setWallet(null);
		setLoading(true); setError(''); setManifest(null); setApi(null); setRpc(null); setReadiness(null); setBalance(null); setReceipt(null); setReceiptMarket(null);
		try {
			const next = typeof source === 'string' ? await loadManifest(source) : validateManifest(source);
			if (generation.current !== epoch) return;
			if (mainnet) assertMainnetManifest(next);
			if (selection === 'onyx' && next.chainId !== 'onyx-1') throw new Error('The selected deployment is not Onyx testnet.');
			const client = new RpcClient(next.rpcUrl);
			setManifest(next);
			const verified = await client.verifyDeployment(next, abort.signal);
			if (generation.current !== epoch) return;
			setPendingRealm(null);
			setLiveNetwork(isMainnetDeployment(next) ? 'mainnet' : next.chainId === 'onyx-1' && source === ONYX_MANIFEST_URL ? 'onyx' : 'custom');
			setRpc(client); setApi(new LiveApi(client, next)); setReadiness(verified);
			try {
				if (preference === 'save') localStorage.setItem(PREFERENCE_KEY, JSON.stringify(next));
				if (preference === 'clear') localStorage.removeItem(PREFERENCE_KEY);
			} catch { /* Configuration remains usable in this tab. */ }
			// Only an explicit Settings override can take a public deep link back to custom mode.
			if (preference !== 'keep' && requestedNetwork(location.search)) {
				const url = new URL(location.href);
				url.searchParams.delete('network');
				history.replaceState(history.state, '', url);
			}
			setRevision(v => v + 1);
		} catch (e) {
			if (generation.current !== epoch) return;
			if (mainnet && e instanceof MainnetPendingError) setPendingRealm(e.realm);
			else { setPendingRealm(null); setError(errorText(e)); }
		} finally { if (generation.current === epoch) setLoading(false); }
	}, [closeReview]);

	const defaultURL = defaultManifestURL || ONYX_MANIFEST_URL;
	useEffect(() => {
		const selected = requestedNetwork(location.search);
		let source: unknown = selected === 'mainnet' ? MAINNET_MANIFEST_URL : selected === 'onyx' ? ONYX_MANIFEST_URL : defaultURL;
		if (!selected && !defaultManifestURL) {
			try {
				const saved = localStorage.getItem(PREFERENCE_KEY);
				if (saved) source = JSON.parse(saved);
			} catch { /* Unavailable or unreadable preferences leave the public default in place. */ }
		}
		void configure(source, 'keep');
		return () => { generation.current++; verification.current?.abort(); simulationAbort.current?.abort(); };
	}, [defaultManifestURL, defaultURL, configure]);

	const checkMainnet = useCallback(() => configure(MAINNET_MANIFEST_URL, 'keep'), [configure]);
	useMainnetRecheck(liveNetwork === 'mainnet' && !api && !loading, checkMainnet);

	// Only resume a deliberate connection in this tab, after verifying its deployment.
	useEffect(() => {
		if (!manifest || !rpc) return;
		try { if (sessionStorage.getItem(WALLET_SESSION_KEY) !== walletScope(manifest)) return; }
		catch { return; }
		const found = getAdenaAdapter();
		if (found) { setAdapter(found); void found.refresh(); }
	}, [manifest, rpc]);

	useEffect(() => {
		if (!adapter) return;
		setWallet(adapter.getSnapshot());
		return adapter.subscribe(setWallet);
	}, [adapter]);

	useEffect(() => {
		closeReview(); setReceipt(null); setReceiptMarket(null); setBalance(null);
		setRevision(v => v + 1);
	}, [account, wallet?.network?.chainId, wallet?.network?.rpcUrl, closeReview]);

	useEffect(() => {
		if (!adapter || !rpc || !manifest) { controllerRef.current = null; setController(null); setTransaction(null); return; }
		const epoch = generation.current;
		const next = new TransactionController({ wallet: adapter, rpc, manifest, requireSimulation: true });
		controllerRef.current = next;
		setController(next); setTransaction(next.getSnapshot());
		const unsubscribe = next.subscribe(state => { if (generation.current === epoch && controllerRef.current === next) setTransaction(state); });
		return () => { unsubscribe(); next.dispose(); if (controllerRef.current === next) controllerRef.current = null; };
	}, [adapter, rpc, manifest]);

	useEffect(() => {
		let valid = true;
		const epoch = generation.current, request = ++balanceRequest.current;
		if (!rpc || !account) { setBalance(null); return; }
		const current = () => valid && epoch === generation.current && request === balanceRequest.current && accountRef.current === account;
		void rpc.getBalance(account).then(value => { if (current()) setBalance(value); }).catch(e => { if (current()) setError(errorText(e)); });
		return () => { valid = false; };
	}, [rpc, account, revision, readiness?.status.height]);

	/** Manual balance refresh for actions outside this hook, such as the portfolio's refresh button. */
	async function refreshBalance() {
		const epoch = generation.current, request = ++balanceRequest.current;
		if (!rpc || !account) { setBalance(null); return; }
		try { const value = await rpc.getBalance(account); if (epoch === generation.current && request === balanceRequest.current && accountRef.current === account) setBalance(value); }
		catch (e) { setError(errorText(e)); }
	}

	function requestAdapter() {
		const found = getAdenaAdapter();
		if (!found) throw new Error('Adena is not available in this browser. Install the desktop extension, then reload this page.');
		setAdapter(found);
		return found;
	}

	async function connect() {
		const epoch = generation.current;
		setError('');
		try {
			if (!manifest || !readiness) throw new Error('Choose a verified deployment first.');
			const snapshot = await requestAdapter().connect(manifest);
			if (generation.current !== epoch) return;
			setWallet(snapshot);
			if (snapshot.status === 'connected' && snapshot.account?.chainId === manifest.chainId && snapshot.network?.rpcUrl === manifest.rpcUrl) {
				try { sessionStorage.setItem(WALLET_SESSION_KEY, walletScope(manifest)); } catch { /* Reconnect after navigation. */ }
			}
		} catch (e) { if (generation.current === epoch) setError(errorText(e)); }
	}

	function disconnect() {
		adapter?.disconnectLocal();
		try { sessionStorage.removeItem(WALLET_SESSION_KEY); } catch { /* Storage unavailable. */ }
	}

	async function refresh() {
		if (!rpc || !manifest) return;
		const epoch = generation.current, request = ++readinessRequest.current;
		try {
			const next = await rpc.verifyDeployment(manifest);
			if (epoch !== generation.current || request !== readinessRequest.current) return;
			setReadiness(next); setRevision(v => v + 1); setError('');
		} catch (e) { if (epoch === generation.current && request === readinessRequest.current) { setReadiness(null); setError(errorText(e)); } }
	}

	async function afterExecution(execution: TransactionResult, context: {
		account: string; marketId?: string; recipient?: string; expectsReceipt?: boolean; receiptExpectation?: ReceiptExpectation;
	}, epoch: number) {
		if (!rpc || !api || !manifest || epoch !== generation.current) throw new Error('Deployment changed before the transaction could be refreshed.');
		const owner = context.account, recipient = context.recipient ?? owner;
		const actual = receiptForTransaction(execution.events, context, manifest.realms.router);
		const includedHeight = BigInt(execution.height);
		if (actual && actual.observedHeight !== includedHeight) throw new Error('The receipt height differs from its transaction inclusion height.');
		const request = ++readinessRequest.current;
		const verified = await rpc.verifyDeployment(manifest);
		if (epoch !== generation.current) throw new Error('Deployment changed during the execution check.');
		if (BigInt(verified.status.height) < includedHeight) throw new Error('The node has not reached the transaction inclusion height for position reads.');
		const id = context.marketId ?? actual?.marketId;
		const owners = [...new Set([owner, recipient])];
		// A sale may return both outcome tokens to the caller while collateral goes
		// to a different recipient. Read current positions for both addresses.
		// A historical ABCI height does not pin this runtime's unversioned VM store.
		const [balances, positions, market] = await Promise.all([
			Promise.all(owners.map(address => rpc.getBalance(address))),
			id ? Promise.all(owners.map(address => api.position(id, address))) : Promise.resolve([]),
			id ? api.market(id) : Promise.resolve(null),
		]);
		if (positions.some(position => position.observedHeight < includedHeight) || (market && market.observedHeight < includedHeight)) {
			throw new Error('The node returned position data older than the confirmed transaction.');
		}
		if (epoch !== generation.current) throw new Error('Deployment changed during the position refresh.');
		if (request === readinessRequest.current) setReadiness(verified);
		if (accountRef.current !== owner || adapter?.getSnapshot().account?.address !== owner) return;
		balanceRequest.current++;
		if (actual) { setReceipt(actual); setReceiptMarket(market); }
		setBalance(balances[0]!); setRevision(v => v + 1);
	}

	async function submit() {
		if (!review || !controller) return;
		const intent = review;
		const preview = simulation?.phase === 'ready' ? simulation.preview : undefined;
		const epoch = generation.current;
		setError('');
		try {
			if (!preview?.result.success || preview.expiresAt <= Date.now()) throw new Error('Run a successful, current transaction simulation before signing.');
			if (account !== intent.account) throw new Error('Account changed. Review the transaction again.');
			if (intent.deadline && intent.deadline <= BigInt(Math.floor(Date.now() / 1000))) throw new Error(intent.route ? 'Quote expired. Request a fresh quote.' : 'Deadline passed. Review the transaction again.');
			const route = intent.route;
			if (route && route.minimumOutput === null) throw new Error('The reviewed trade is missing its minimum output. Request a new quote.');
			const receiptExpectation: ReceiptExpectation | undefined = route ? {
				action: route.action, unified: !!route.bookFills, buyYes: route.buyYes, allowVaultMint: route.allowVaultMint,
				inputRaw: route.inputAmount.toString(), minimumOutputRaw: route.minimumOutput!.toString(),
				bookLimitBps: route.bookLimitBps, deadline: route.deadline.toString(),
			} : undefined;
			closeReview(); setReceipt(null);
			await controller.submit({
				account: intent.account, label: intent.label, messages: preview.request.messages, marketId: intent.market?.id,
				memo: intent.memo, simulation: preview,
				recipient: intent.recipient ?? route?.recipient ?? intent.account, deadline: intent.deadline?.toString(), expectsReceipt: !!route, receiptExpectation,
			}, execution => afterExecution(execution, {
				account: intent.account, marketId: intent.market?.id, recipient: intent.recipient ?? intent.route?.recipient ?? intent.account,
				expectsReceipt: !!route, receiptExpectation,
			}, epoch));
		} catch (e) { if (epoch === generation.current) setError(errorText(e)); }
	}

	async function runSimulation(intent: PreparedReview, publicKey?: NativePublicKey) {
		if (!rpc || !manifest || !adapter) return;
		simulationAbort.current?.abort();
		const abort = new AbortController(); simulationAbort.current = abort;
		const epoch = generation.current, request = ++simulationRequest.current;
		const current = () => !abort.signal.aborted && generation.current === epoch && request === simulationRequest.current
			&& reviewRef.current?.memo === intent.memo && accountRef.current === intent.account;
		setSimulation({ phase: 'running' });
		try {
			const snapshot = await adapter.refresh();
			if (!current()) return;
			if (snapshot.status !== 'connected' || snapshot.account?.address !== intent.account
				|| snapshot.network?.chainId !== manifest.chainId || snapshot.network?.rpcUrl !== manifest.rpcUrl) {
				throw new Error('The wallet account or network changed. Close this review and reconnect.');
			}
			const next = await simulateNativeTransaction(rpc, manifest, makeTransaction(manifest, intent.messages, intent.memo),
				publicKey ?? snapshot.account.publicKey ?? null, abort.signal);
			if (!current()) return;
			setSimulation({ phase: next.result.success ? 'ready' : 'failed', preview: next,
				...(next.result.success ? {} : { error: next.result.error ?? 'The transaction failed during native execution.' }) });
		} catch (reason) {
			if (current()) setSimulation({ phase: reason instanceof SimulationError && reason.kind === 'public_key_required' ? 'key_required' : 'failed', error: errorText(reason) });
		}
	}

	async function verifySimulationKey() {
		const intent = reviewRef.current;
		if (!intent || !adapter || !manifest || simulation?.phase === 'checking_key') return;
		const epoch = generation.current, request = ++simulationRequest.current;
		simulationAbort.current?.abort();
		setSimulation({ phase: 'checking_key' });
		const current = () => generation.current === epoch && request === simulationRequest.current && reviewRef.current?.memo === intent.memo;
		try {
			const key = await adapter.ensureSimulationPublicKey(manifest);
			if (current()) await runSimulation(intent, key);
		} catch (reason) { if (current()) setSimulation({ phase: 'key_required', error: errorText(reason) }); }
	}

	async function recover(pending: PendingTransaction) {
		if (!controller) return;
		const epoch = generation.current;
		setError(''); setReceipt(null); setReceiptMarket(null);
		try { await controller.recover(pending, execution => afterExecution(execution, pending, epoch)); }
		catch (e) { if (epoch === generation.current) setError(errorText(e)); }
	}

	async function recoverSigningAttempt(attempt: SigningAttempt, hash: string) {
		if (!controller) return;
		const epoch = generation.current;
		setError(''); setReceipt(null); setReceiptMarket(null);
		try {
			if (account !== attempt.account) throw new Error('Connect the account that requested this transaction.');
			await controller.recoverSigningAttempt(attempt, hash, execution => afterExecution(execution, attempt, epoch));
		} catch (e) { if (epoch === generation.current) setError(errorText(e)); }
	}

	function markNotSubmitted(attempt: SigningAttempt, checkedWallet: boolean) {
		if (!controller) return;
		setError('');
		try {
			if (account !== attempt.account) throw new Error('Connect the account that requested this transaction.');
			controller.markNotSubmitted(attempt, checkedWallet);
			setReceipt(null); setReceiptMarket(null);
		} catch (e) { setError(errorText(e)); }
	}

	function openReview(next: Review) {
		const current = controller?.getSnapshot();
		if (busy || (current?.phase === 'unknown' && current.intent?.account === next.account)) throw new Error('Finish checking this account’s current transaction before starting another.');
		if (controller?.listPending(next.account).length || controller?.listSigningAttempts(next.account).length) throw new Error('Resolve this account’s existing transaction or signing request in Activity before signing again.');
		if (!readiness?.canSign) throw new Error(readiness?.reason ?? 'This deployment is not ready to sign.');
		if (!account || next.account !== account) throw new Error('Connect the account that will sign this transaction.');
		if (!manifest) throw new Error('Choose a deployment before reviewing.');
		const prepared = { ...structuredClone(next), messages: applyActionBudgets(manifest, next.messages), memo: newSigningMemo() };
		reviewRef.current = prepared;
		setReview(prepared);
		void runSimulation(prepared);
	}

	return { liveNetwork, pendingRealm, checkMainnet, manifest, api, rpc, readiness, wallet, walletMatches, account, balance, revision, loading, error, setError,
		configureDefault: () => configure(defaultURL, 'clear'), defaultLabel: defaultManifestURL ? 'default deployment' : 'Onyx testnet',
		configure, requestAdapter, connect, disconnect, refresh, refreshBalance, review, openReview, closeReview, submit, simulation, verifySimulationKey,
		refreshSimulation: () => { if (reviewRef.current) void runSimulation(reviewRef.current); },
		transaction, receipt, receiptMarket, busy, recover, pending: controller && account ? controller.listPending(account) : [],
		signingAttempts: controller && account ? controller.listSigningAttempts(account) : [], recoverSigningAttempt, markNotSubmitted,
	};
}

export type LiveDesk = ReturnType<typeof useLive>;
