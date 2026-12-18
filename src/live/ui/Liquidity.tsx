import { useEffect, useState } from 'react';
import { parseUnits } from '../core/amounts';
import * as actions from '../data/actions';
import { previewAddLiquidity, previewRemoveLiquidity, type AddLiquidityPreview, type RemoveLiquidityPreview } from '../data/liquidity';
import { formatRatio } from '../data/pricing';
import type { LiquidityPosition, LiveMarket, LivePosition } from '../data/types';
import type { LiveDesk } from './useLive';
import { amount, Busy, errorText, Metric, Notice } from './primitives';

function slippageBps(value: string): number {
	const parsed = parseUnits(value || '0', 2);
	if (parsed >= 10_000n) throw new Error('Slippage must be below 100%.');
	return Number(parsed);
}

export function LiquidityPanel({ desk, market, position }: { desk: LiveDesk; market: LiveMarket; position: LivePosition }) {
	const [pool, setPool] = useState<LiquidityPosition | null>(position.liquidity ?? null);
	const [loadError, setLoadError] = useState('');
	const [deposit, setDeposit] = useState('');
	const [withdraw, setWithdraw] = useState('');
	const [slippage, setSlippage] = useState('1');
	const [error, setError] = useState('');
	useEffect(() => {
		let valid = true; setLoadError('');
		if (!desk.api) return;
		void desk.api.liquidity(market, position.account).then(next => { if (valid) setPool(next); })
			.catch(reason => { if (valid) setLoadError(errorText(reason)); });
		return () => { valid = false; };
	}, [desk.api, market.id, market.feeId, position.account, position.observedHeight, desk.revision]);
	if (loadError) return <Notice error>{loadError}</Notice>;
	if (!pool) return <Busy>Reading your liquidity…</Busy>;
	const manifest = desk.manifest;
	const supported = !!manifest && actions.liquiditySupported(manifest);
	const ctx = manifest && desk.account ? { manifest, account: desk.account } : null;
	const enabled = supported && !!ctx && position.account === ctx.account && desk.readiness?.canSign && !desk.busy;
	let addPreview: AddLiquidityPreview | null = null, removePreview: RemoveLiquidityPreview | null = null, previewError = '';
	try {
		const bps = slippageBps(slippage);
		if (deposit) addPreview = previewAddLiquidity(parseUnits(deposit), pool, bps);
		if (withdraw) removePreview = previewRemoveLiquidity(parseUnits(withdraw), pool, market, bps);
	} catch (e) { previewError = errorText(e); }
	function run(fn: () => void) { setError(''); try { fn(); } catch (e) { setError(errorText(e)); } }
	function add() {
		if (!ctx || !addPreview) return;
		const collateral = parseUnits(deposit), deadline = BigInt(Math.floor(Date.now() / 1000)) + 120n;
		if (desk.balance !== null && collateral > desk.balance) throw new Error('This amount exceeds your GNOT balance.');
		const message = actions.provideLiquidity(ctx, { marketId: market.id, collateral, minYes: addPreview.minYes, minNo: addPreview.minNo, yesIs0: pool!.yesIs0, deadline });
		desk.openReview({ label: 'Add liquidity', account: ctx.account, market, messages: [message], deadline, summary: [
			{ label: 'Collateral', value: amount(collateral, 'GNOT') },
			{ label: 'Into the pool', value: `${amount(addPreview.usedYes)} YES + ${amount(addPreview.usedNo)} NO` },
			{ label: 'Estimated LP tokens', value: amount(addPreview.lpMinted) },
			{ label: 'Returned to wallet', value: `${amount(addPreview.returnedYes)} YES + ${amount(addPreview.returnedNo)} NO` },
		], notice: 'Your GNOT is split into equal YES and NO shares. The pool takes them at its current ratio; any imbalanced remainder returns to your wallet as YES or NO shares. The minimum pool amounts follow your slippage setting.' });
	}
	function remove() {
		if (!ctx || !removePreview) return;
		const liquidity = parseUnits(withdraw), deadline = BigInt(Math.floor(Date.now() / 1000)) + 120n;
		const message = actions.removeLiquidity(ctx, { marketId: market.id, feeId: pool!.feeId, liquidity, minYes: removePreview.minYes, minNo: removePreview.minNo, minCollateral: removePreview.minCollateral, yesIs0: pool!.yesIs0, deadline });
		desk.openReview({ label: 'Remove liquidity', account: ctx.account, market, messages: [message], deadline, summary: [
			{ label: 'LP tokens', value: amount(liquidity) },
			{ label: 'Pool shares released', value: `${amount(removePreview.yes)} YES + ${amount(removePreview.no)} NO` },
			{ label: 'Estimated GNOT', value: amount(removePreview.collateral, 'GNOT') },
			{ label: 'Returned to wallet', value: `${amount(removePreview.returnedYes)} YES + ${amount(removePreview.returnedNo)} NO` },
		], notice: market.resolved ? 'Winning shares are redeemed after the settlement fee. Losing shares return to your wallet.' : 'Matched YES and NO pairs merge into GNOT. Unpaired shares return to your wallet.' });
	}
	const share = pool.lpSupply > 0n && pool.lpBalance > 0n ? formatRatio(pool.lpBalance * 100n, pool.lpSupply, 2) + '%' : '0%';
	return <div className="live-stack">
		<dl className="live-metrics" aria-label="AMM liquidity">
			<Metric label="LP tokens" value={amount(pool.lpBalance)} detail={`${share} of the pool`} />
			<Metric label="Pool YES share" value={amount(pool.yes)} />
			<Metric label="Pool NO share" value={amount(pool.no)} />
		</dl>
		<p className="live-help">Your LP tokens represent a pro-rata share of the pool’s YES and NO reserves. The values change as people trade.</p>
		{!supported && <Notice>This deployment has no reviewed budget for liquidity calls. Your LP balance is shown read-only.</Notice>}
		{supported && <>
			<label className="live-field">Slippage tolerance · %<input inputMode="decimal" value={slippage} onChange={e => setSlippage(e.target.value)} /></label>
			{market.open && <>
				<label className="live-field">Add liquidity · GNOT<input inputMode="decimal" placeholder="0.00" value={deposit} onChange={e => setDeposit(e.target.value)} /></label>
				{addPreview && <p className="live-help">Adds about {amount(addPreview.usedYes)} YES + {amount(addPreview.usedNo)} NO for {amount(addPreview.lpMinted)} LP tokens. Returned to wallet: {amount(addPreview.returnedYes)} YES + {amount(addPreview.returnedNo)} NO.</p>}
				<button className="live-btn" disabled={!enabled || !addPreview} onClick={() => run(add)}>Review add liquidity</button>
			</>}
			{pool.lpBalance > 0n && <>
				<div className="live-separator" />
				<div className="live-field-pair"><label className="live-field">Remove liquidity · LP tokens<input inputMode="decimal" placeholder="0.00" value={withdraw} onChange={e => setWithdraw(e.target.value)} /></label><button className="live-btn small" type="button" onClick={() => setWithdraw(amount(pool.lpBalance))}>Max</button></div>
				{removePreview && <p className="live-help">Releases {amount(removePreview.yes)} YES + {amount(removePreview.no)} NO. You receive about {amount(removePreview.collateral, 'GNOT')}; {amount(removePreview.returnedYes)} YES + {amount(removePreview.returnedNo)} NO return to your wallet.</p>}
				<button className="live-btn" disabled={!enabled || !removePreview} onClick={() => run(remove)}>Review remove liquidity</button>
			</>}
		</>}
		{previewError && <Notice error>{previewError}</Notice>}
		{error && <Notice error>{error}</Notice>}
	</div>;
}
