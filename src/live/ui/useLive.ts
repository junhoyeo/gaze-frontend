import { useCallback, useEffect, useRef, useState } from 'react';
import { loadManifest, validateManifest, type DeploymentManifest } from '../core/manifest';
import { RpcClient, type DeploymentReadiness, type TransactionResult } from '../core/rpc';
import { getAdenaAdapter, type AdenaAdapter, type WalletSnapshot } from '../core/wallet';
import { TransactionController, type TransactionState, type PendingTransaction, type ReceiptExpectation, type SigningAttempt } from '../core/transactions';
import type { MsgCall } from '../core/messages';
import { LiveApi } from '../data/api';
import type { LiveMarket, RouteQuote } from '../data/types';
import { receiptForTransaction } from '../data/schema';
import { errorText } from './primitives';

const PREFERENCE_KEY = 'gaze.live.deployment.v1';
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

export function useLive(defaultManifestURL: string) {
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
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState('');
	const [review, setReview] = useState<Review | null>(null);
	const generation = useRef(0);
	const readinessRequest = useRef(0);
	const balanceRequest = useRef(0);
	const controllerRef = useRef<TransactionController | null>(null);
	const account = wallet?.status === 'connected' ? wallet.account?.address ?? '' : '';
	const busy = !!transaction && ACTIVE_PHASES.includes(transaction.phase);
	const accountRef = useRef(account);
	accountRef.current = account;

	const configure = useCallback(async (source: string | unknown, persist = true) => {
		if (ACTIVE_PHASES.includes(controllerRef.current?.getSnapshot().phase ?? '')) {
			setError('Finish the current wallet request or execution check before changing deployments.');
			return;
		}
		const epoch = ++generation.current;
		readinessRequest.current++; balanceRequest.current++;
		setLoading(true); setError(''); setManifest(null); setApi(null); setRpc(null); setReadiness(null); setBalance(null); setReview(null); setReceipt(null); setReceiptMarket(null);
		try {
			const next = typeof source === 'string' ? await loadManifest(source) : validateManifest(source);
			const client = new RpcClient(next.rpcUrl);
			if (generation.current !== epoch) return;
			setManifest(next);
			const verified = await client.verifyDeployment(next);
			if (generation.current !== epoch) return;
			setRpc(client); setApi(new LiveApi(client, next)); setReadiness(verified);
			if (persist) { try { localStorage.setItem(PREFERENCE_KEY, JSON.stringify(next)); } catch { /* Configuration remains usable in this tab. */ } }
			setRevision(v => v + 1);
		} catch (e) { if (generation.current === epoch) setError(errorText(e)); }
		finally { if (generation.current === epoch) setLoading(false); }
	}, []);

	useEffect(() => {
		let mounted = true;
		if (defaultManifestURL) void configure(defaultManifestURL, false);
		else {
			try { const saved = localStorage.getItem(PREFERENCE_KEY); if (saved) void configure(JSON.parse(saved), false); } catch { /* Corrupt preferences never supply balances. */ }
		}
		const detect = () => { const found = getAdenaAdapter(); if (mounted && found) setAdapter(found); };
		detect();
		window.addEventListener('focus', detect);
		return () => { mounted = false; generation.current++; window.removeEventListener('focus', detect); };
	}, [defaultManifestURL, configure]);

	useEffect(() => {
		if (!adapter) return;
		setWallet(adapter.getSnapshot());
		const unsubscribe = adapter.subscribe(setWallet);
		void adapter.refresh().catch(() => undefined);
		return unsubscribe;
	}, [adapter]);

	useEffect(() => {
		setReview(null); setReceipt(null); setReceiptMarket(null); setBalance(null);
		setRevision(v => v + 1);
	}, [account, wallet?.network?.chainId, wallet?.network?.rpcUrl]);

	useEffect(() => {
		if (!adapter || !rpc || !manifest) { controllerRef.current = null; setController(null); setTransaction(null); return; }
		const epoch = generation.current;
		const next = new TransactionController({ wallet: adapter, rpc, manifest });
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
		void rpc.getBalance(account, readiness?.status.height).then(value => { if (current()) setBalance(value); }).catch(e => { if (current()) setError(errorText(e)); });
		return () => { valid = false; };
	}, [rpc, account, revision, readiness?.status.height]);

	async function connect() {
		const epoch = generation.current;
		setError('');
		try {
			if (!manifest) throw new Error('Choose a verified deployment first.');
			const found = getAdenaAdapter();
			if (!found) throw new Error('Adena is not available in this browser. Install the desktop extension, then reload this page.');
			setAdapter(found);
			await found.connect(manifest);
			if (generation.current === epoch) setWallet(found.getSnapshot());
		} catch (e) { if (generation.current === epoch) setError(errorText(e)); }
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
		const height = verified.status.height;
		const id = context.marketId ?? actual?.marketId;
		const owners = [...new Set([owner, recipient])];
		// A sale may return both outcome tokens to the caller while collateral goes
		// to a different recipient. Read complete positions for both addresses.
		const [balances, positions, market] = await Promise.all([
			Promise.all(owners.map(address => rpc.getBalance(address, height))),
			id ? Promise.all(owners.map(address => api.position(id, address, height))) : Promise.resolve([]),
			id ? api.market(id, height) : Promise.resolve(null),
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
		const epoch = generation.current;
		setReview(null); setReceipt(null); setError('');
		try {
			if (account !== intent.account) throw new Error('Account changed. Review the transaction again.');
			if (intent.deadline && intent.deadline <= BigInt(Math.floor(Date.now() / 1000))) throw new Error('Quote expired. Request a fresh quote.');
			const route = intent.route;
			if (route && route.minimumOutput === null) throw new Error('The reviewed trade is missing its minimum output. Request a new quote.');
			const receiptExpectation: ReceiptExpectation | undefined = route ? {
				action: route.action, buyYes: route.buyYes, allowVaultMint: route.allowVaultMint,
				inputRaw: route.inputAmount.toString(), minimumOutputRaw: route.minimumOutput!.toString(),
				bookLimitBps: route.bookLimitBps, deadline: route.deadline.toString(),
			} : undefined;
			await controller.submit({
				account: intent.account, label: intent.label, messages: intent.messages, marketId: intent.market?.id,
				recipient: intent.recipient ?? route?.recipient ?? intent.account, deadline: intent.deadline?.toString(), expectsReceipt: !!route, receiptExpectation,
			}, execution => afterExecution(execution, {
				account: intent.account, marketId: intent.market?.id, recipient: intent.recipient ?? intent.route?.recipient ?? intent.account,
				expectsReceipt: !!route, receiptExpectation,
			}, epoch));
		} catch (e) { if (epoch === generation.current) setError(errorText(e)); }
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
		setReview(next);
	}

	return { manifest, api, rpc, readiness, adapter, wallet, account, balance, revision, loading, error, setError,
		configure, connect, refresh, review, openReview, closeReview: () => setReview(null), submit,
		transaction, receipt, receiptMarket, busy, recover, pending: controller && account ? controller.listPending(account) : [],
		signingAttempts: controller && account ? controller.listSigningAttempts(account) : [], recoverSigningAttempt, markNotSubmitted,
	};
}

export type LiveDesk = ReturnType<typeof useLive>;
