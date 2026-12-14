import { useEffect, useState } from 'react';
import { Check, Download, ExternalLink, LoaderCircle } from 'lucide-react';
import type { SigningAttempt } from '../core/transactions';
import type { LiveDesk } from './useLive';
import { amount, Dialog, External, Notice, Panel, timestamp } from './primitives';
import { RouteGraph } from './RouteGraph';
import { Payout } from './Payout';

const names: Record<string, string> = {
	idle: 'Ready', review: 'Review', awaiting_wallet: 'Awaiting wallet', submitted: 'Submitted',
	checking: 'Checking execution', refreshing: 'Refreshing positions', confirmed: 'Confirmed',
	rejected: 'Request rejected', failed: 'Transaction failed', unknown: 'Execution not yet verified',
	not_submitted: 'Request marked not submitted',
};
const stages = ['awaiting_wallet', 'submitted', 'checking', 'refreshing', 'confirmed'];

export function TransactionReview({ desk }: { desk: LiveDesk }) {
	const review = desk.review!;
	const [consent, setConsent] = useState(false);
	const [now, setNow] = useState(Date.now());
	useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
	const vault = !!review.route && review.route.vault.oppositeShares > 0n;
	const expired = !!review.deadline && review.deadline <= BigInt(Math.floor(now / 1000));
	const cap = BigInt(desk.manifest?.gas.maxDepositRaw ?? '0') * BigInt(review.messages.length);
	return <Dialog title={review.label} close={desk.closeReview}>
		{review.market && <p className="live-help">{review.market.title}</p>}
		<dl className="live-definition">{review.summary.map(row => <div key={row.label}><dt>{row.label}</dt><dd>{row.value}</dd></div>)}
			<div><dt>Network</dt><dd>{desk.manifest?.label ?? desk.manifest?.chainId}</dd></div>
			<div><dt>Configured gas estimate</dt><dd>{amount(BigInt(desk.manifest?.gas.feeRaw ?? '0'), 'GNOT')}</dd></div>
			<div><dt>Maximum storage charge</dt><dd>{amount(cap, 'GNOT')}</dd></div>
			{review.deadline && <div><dt>Execution deadline</dt><dd>{timestamp(review.deadline)}</dd></div>}
		</dl>
		{review.route && <><RouteGraph route={review.route} />{review.market && <Payout route={review.route} market={review.market} gasFee={BigInt(desk.manifest?.gas.feeRaw ?? '0')} />}</>}
		{review.notice && <Notice>{review.notice}</Notice>}
		{vault && <><label className="live-check"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} /><span>I understand that the recipient <span className="live-code">{review.route!.recipient}</span> will also own {review.route!.vault.oppositeIsYes ? 'YES' : 'NO'} shares in the vault. The estimated withdrawal and claim unlock is {timestamp(review.route!.vault.unlockAt)}.</span></label><p className="live-help">The lock starts at execution: six hours normally, or 24 hours if the deposit lands within the final 12 hours before market close. An existing longer lock is preserved. The executed receipt shows the final unlock time.</p></>}
		<p className="live-help">The gas fee and limit start from this deployment’s configuration. Adena can recalculate them; review the final fee in the wallet before approving. The quote does not simulate the signed transaction. Storage charges are separate and may use up to the cap shown above.</p>
		<details className="live-help"><summary>Native transaction details</summary><pre className="live-code" style={{ whiteSpace: 'pre-wrap', marginTop: 12 }}>{JSON.stringify({ chainId: desk.manifest?.chainId, messages: review.messages }, null, 2)}</pre></details>
		{expired && <Notice error>This quote expired. Close this review and request a fresh quote.</Notice>}
		<button className="live-btn primary full" disabled={expired || (vault && !consent) || desk.busy} onClick={() => void desk.submit()}>Confirm in Adena<ExternalLink size={15} /></button>
	</Dialog>;
}

export function TransactionStatus({ desk }: { desk: LiveDesk }) {
	const state = desk.transaction;
	if (!state || state.phase === 'idle') return null;
	const active = stages.indexOf(state.phase);
	const pending = ['awaiting_wallet', 'submitted', 'checking', 'refreshing'].includes(state.phase);
	function download() {
		const content = { schemaVersion: 1, deployment: desk.manifest, transaction: state, actualReceipt: desk.receipt };
		const url = URL.createObjectURL(new Blob([JSON.stringify(content, (_, v) => typeof v === 'bigint' ? v.toString() : v, 2)], { type: 'application/json' }));
		const a = document.createElement('a'); a.href = url; a.download = `gaze-${state?.hash ?? 'transaction'}.json`; a.click();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	}
	return <Panel><div className="live-status" aria-live="polite">
		<h3>{pending ? <LoaderCircle size={17} className="live-spin" style={{ display: 'inline-block', verticalAlign: 'middle', marginRight: 8 }} /> : state.phase === 'confirmed' ? <Check size={17} style={{ display: 'inline-block', verticalAlign: 'middle', marginRight: 8, color: 'var(--yes)' }} /> : null}{names[state.phase]}</h3>
		<ol className="live-steps" aria-label="Transaction progress">{stages.map((stage,i) => <li key={stage} className={active >= i ? 'active' : ''}>{names[stage]}</li>)}</ol>
		{state.hash && <p>Transaction <code>{state.hash}</code></p>}
		{state.intent?.account && <p>Signing account <code>{state.intent.account}</code></p>}
		{state.notice && <Notice>{state.notice}</Notice>}
		{state.execution && <p>Included at block {state.execution.height}. Gas used {state.execution.gasUsedRaw} / {state.execution.gasWantedRaw}.</p>}
		{state.execution?.feeRaw !== undefined && <p>Signed transaction fee: {amount(BigInt(state.execution.feeRaw), 'GNOT')}.</p>}
		{state.error && <Notice error={state.phase === 'failed' || state.phase === 'rejected'}>{state.error}</Notice>}
		{state.phase === 'unknown' && <p>The request remains saved. Check Adena’s activity and resolve it from Activity; an unknown result does not mean the transaction failed.</p>}
		{state.phase === 'confirmed' && <p>Successful execution was read from the node. Affected wallet and position data have been refreshed.</p>}
		<div className="live-actions">{(state.hash || state.signingAttempt) && <button className="live-btn small" onClick={download}><Download size={14} />Export transaction evidence</button>}{state.hash && desk.manifest?.explorerTxUrl && <External href={desk.manifest.explorerTxUrl.replace('{hash}', state.hash)}>View transaction</External>}</div>
	</div>{desk.receipt && <><RouteGraph route={desk.receipt} />{desk.receiptMarket && <div className="live-pad"><Payout route={desk.receipt} market={desk.receiptMarket} gasFee={BigInt(state.execution?.feeRaw ?? desk.manifest?.gas.feeRaw ?? '0')} gasFeeIsActual={state.execution?.feeRaw !== undefined} /></div>}</>}</Panel>;
}

export function Activity({ desk }: { desk: LiveDesk }) {
	return <div className="live-stack"><TransactionStatus desk={desk} />{desk.signingAttempts.length > 0 && <Panel title="Unresolved wallet requests"><div className="live-pad live-stack">{desk.signingAttempts.map(attempt => <UnresolvedRequest key={attempt.id} attempt={attempt} desk={desk} />)}</div></Panel>}<Panel title="Pending transactions"><div className="live-pad live-stack">
		{!desk.account ? <p className="live-help">Connect Adena to recover this account’s transaction references.</p> : desk.pending.length === 0 ? <p className="live-help">No pending transaction references for this account and deployment.</p> : desk.pending.map(pending => <div className="live-status live-panel" key={pending.hash}>
			<h3>{pending.label}</h3><p><code>{pending.hash}</code></p><p>Submitted {new Date(pending.submittedAt).toLocaleString()}. This reference is scoped to {pending.chainId} and the original deployment.</p>
			<button className="live-btn" disabled={desk.busy && desk.transaction?.phase !== 'unknown'} onClick={() => void desk.recover(pending)}>Check execution and refresh</button>
		</div>)}
		<p className="live-help">This view recovers transactions submitted from this browser. A complete account history requires an indexer. Balances and positions are always read from the chain.</p>
	</div></Panel></div>;
}

function UnresolvedRequest({ attempt, desk }: { attempt: SigningAttempt; desk: LiveDesk }) {
	const [hash, setHash] = useState('');
	const [checkedWallet, setCheckedWallet] = useState(false);
	return <div className="live-status live-panel">
		<h3>{attempt.label}</h3><p>Requested {new Date(attempt.requestedAt).toLocaleString()} on {attempt.chainId}. The wallet did not return a retained transaction hash.</p>
		<p>Check Adena’s activity before signing again. If a transaction was submitted, paste its hash below. Verification checks this request’s native calls and reference memo.</p>
		<label className="live-field">Transaction hash from Adena<input aria-label="Transaction hash from Adena" value={hash} onChange={event => setHash(event.target.value)} autoComplete="off" spellCheck={false} /></label>
		<button className="live-btn" disabled={desk.busy || !hash.trim()} onClick={() => void desk.recoverSigningAttempt(attempt, hash)}>Verify supplied hash</button>
		<details><summary>If this request was not submitted</summary><div className="live-stack">
			<label className="live-check"><input type="checkbox" checked={checkedWallet} onChange={event => setCheckedWallet(event.target.checked)} /><span>I checked Adena’s activity and confirm this request was not submitted.</span></label>
			<button className="live-btn" disabled={desk.busy || !checkedWallet} onClick={() => desk.markNotSubmitted(attempt, checkedWallet)}>Mark as not submitted</button>
			<p className="live-help">This clears the saved request based on your confirmation. It does not cancel a submitted transaction or send another one.</p>
		</div></details>
		<details><summary>Saved request reference</summary><p className="live-code">{attempt.memo}</p><p className="live-help">If you changed this memo in Adena, automatic hash matching cannot confirm this request.</p></details>
	</div>;
}
