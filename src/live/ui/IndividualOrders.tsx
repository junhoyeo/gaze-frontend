import { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { DISPLAY_SCALE, formatUnits, parseUnits } from '../core/amounts';
import * as actions from '../data/actions';
import { formatRatio } from '../data/pricing';
import type { IndividualOrder, LiveMarket, OrderPage } from '../data/types';
import type { LiveDesk } from './useLive';
import { amount, Busy, errorText, Metric, Notice, timestamp } from './primitives';

function orderAmounts(size: string, price: string, byTotal: boolean, isBid: boolean) {
	const shares = parseUnits(size);
	const value = parseUnits(price);
	// Never round a bid up or an ask down past the specified price.
	const collateral = byTotal ? value : (shares * value + (isBid ? 0n : DISPLAY_SCALE - 1n)) / DISPLAY_SCALE;
	if (shares <= 0n || collateral <= 0n || collateral >= shares) throw new Error('Choose a size and price that yield a positive total below 1 GNOT per share.');
	return { shares, collateral };
}

function priceText({ collateral, shares }: { collateral: bigint; shares: bigint }) {
	return `≈ ${formatRatio(collateral, shares, 6)} GNOT / share`;
}

export function OrderForm({ desk, market, isYes, isBid, order, walletShares }: {
	desk: LiveDesk; market: LiveMarket; isYes: boolean; isBid: boolean; order?: IndividualOrder; walletShares?: bigint | null;
}) {
	const [size, setSize] = useState(order ? formatUnits(order.shares - order.sharesFilled) : '');
	const [byTotal, setByTotal] = useState(!!order);
	const [price, setPrice] = useState(order ? formatUnits(order.collateral - order.collateralFilled) : '');
	const [expiry, setExpiry] = useState('');
	const defaultExpiry = order?.expiresAt ?? market.closeTime;
	const [partialFill, setPartialFill] = useState(order?.partialFill ?? true);
	const [error, setError] = useState('');
	const side = isYes ? 'YES' : 'NO';
	const title = `${side} ${isBid ? 'bid' : 'ask'}`;
	const unit = isBid ? 'GNOT' : side;
	const available = isBid ? desk.balance : walletShares;
	let preview;
	try { preview = orderAmounts(size, price, byTotal, isBid); } catch { /* Show validation on review. */ }
	function review() {
		if (!desk.manifest || !desk.account) return;
		try {
			const ctx = { manifest: desk.manifest, account: desk.account };
			const { shares, collateral } = orderAmounts(size, price, byTotal, isBid);
			const delta = (isBid ? collateral : shares) - (order?.remaining ?? 0n);
			if (available != null && delta > available) throw new Error(`Not enough ${unit} in your wallet.`);
			const expiresAt = expiry ? BigInt(Math.floor(new Date(expiry).getTime() / 1000)) : defaultExpiry;
			if (expiresAt <= BigInt(Math.floor(Date.now() / 1000)) || expiresAt > market.closeTime) throw new Error('Choose a future expiry no later than market close.');
			const params = { shares, collateral, expiresAt, partialFill };
			const message = order ? actions.replaceOrder(ctx, { ...params, order }) : actions.createOrder(ctx, { ...params, marketId: market.id, isYes, isBid });
			desk.openReview({ label: `${order ? 'Replace' : 'Place'} individual ${title}`, account: desk.account, market, messages: [message], deadline: expiresAt, summary: [
				...(order ? [{ label: 'Replaced order', value: order.id }] : []),
				{ label: 'Order size', value: amount(shares, side) },
				{ label: 'Limit price', value: priceText(params) },
				{ label: 'Order total', value: amount(collateral, 'GNOT') },
				{ label: delta < 0n ? 'Estimated refund' : 'New escrow from wallet', value: amount(delta < 0n ? -delta : delta, unit) },
				{ label: 'Partial fills', value: partialFill ? 'Allowed' : 'Not allowed' },
				{ label: 'Expires', value: timestamp(expiresAt) },
				{ label: 'Order owner', value: desk.account },
			], notice: order ? 'Replacing creates a new order with fresh queue priority. Prior fills stay claimable on the old order. Fills before execution can change the escrow difference or cause the replacement to fail.' : 'This posts a resting order. Claim fills in Portfolio. Cancel to recover unfilled escrow, including after expiry.' });
		} catch (e) { setError(errorText(e)); }
	}
	return <div className="live-individual-form" onChange={() => setError('')}>
		{order && <p className="live-help">Enter the new outstanding size, excluding prior fills. Replacing loses your place in the queue.</p>}
		<label className="live-field">{side} shares<input inputMode="decimal" placeholder="0.00" value={size} onChange={e => setSize(e.target.value)} /></label>
		<label className="live-field">{byTotal ? 'Order total · GNOT' : 'Limit price · GNOT/share'}<input inputMode="decimal" placeholder="0.00" value={price} onChange={e => setPrice(e.target.value)} /></label>
		<button className="reset-link" type="button" onClick={() => { setByTotal(!byTotal); setPrice(''); setError(''); }}>Enter {byTotal ? 'price per share' : 'total GNOT'} instead</button>
		<label className="live-field">Expiry · local time<input type="datetime-local" value={expiry} onChange={e => setExpiry(e.target.value)} /><small>{order ? 'Leave blank to keep expiry' : 'Leave blank for market close'} · {timestamp(defaultExpiry)}</small></label>
		<label className="live-check"><input type="checkbox" checked={partialFill} onChange={e => setPartialFill(e.target.checked)} />Allow partial fills</label>
		<dl className="summary live-ticket-summary" aria-live="polite">
			{available != null && <div><dt>Wallet balance</dt><dd>{amount(available, unit)}</dd></div>}
			<div><dt>Effective limit</dt><dd>{preview ? priceText(preview) : '—'}</dd></div>
			<div><dt>Escrow</dt><dd>{preview ? amount(isBid ? preview.collateral : preview.shares, unit) : '—'}</dd></div>
			<div><dt>If fully filled</dt><dd>{preview ? amount(isBid ? preview.shares : preview.collateral, isBid ? side : 'GNOT') : '—'}</dd></div>
		</dl>
		{error && <Notice error>{error}</Notice>}
		{!desk.account ? <button type="button" className="solid-btn trade-cta" onClick={() => void desk.connect()}>Connect Adena</button> :
			<button type="button" className="solid-btn trade-cta" disabled={!desk.readiness?.canSign || desk.busy || !market.open || !size || !price} onClick={review}>{order ? 'Review replacement' : 'Review limit order'}<ArrowRight size={16} /></button>}
		<p className="live-help">Eligible individual orders at one price fill in arrival order, after pooled liquidity. Expiry stops fills. Cancel to recover unfilled escrow.</p>
	</div>;
}

function OrderCard({ desk, market, order }: { desk: LiveDesk; market: LiveMarket; order: IndividualOrder }) {
	const [error, setError] = useState('');
	const side = order.isYes ? 'YES' : 'NO';
	const unit = order.isBid ? 'GNOT' : side;
	const proceeds = order.isBid ? side : 'GNOT';
	const status = order.fillable ? order.sharesFilled > 0n ? 'Partially filled' : 'Open'
		: order.sharesFilled === order.shares ? 'Filled' : !order.remaining ? 'Closed' : order.expired ? 'Expired' : 'Not trading';
	const disabled = !desk.readiness?.canSign || desk.busy || desk.account !== order.account;
	function review(cancel: boolean) {
		if (!desk.manifest || disabled) return;
		try {
			const ctx = { manifest: desk.manifest, account: desk.account }, params = { id: order.id };
			desk.openReview({ label: cancel ? 'Cancel individual order' : 'Claim individual fills', account: desk.account, market,
				messages: [cancel ? actions.cancelOrder(ctx, params) : actions.claimOrder(ctx, params)], summary: [
					{ label: 'Order ID', value: order.id },
					{ label: 'Side', value: `${side} ${order.isBid ? 'bid' : 'ask'}` },
					{ label: cancel ? 'Remaining escrow' : 'Claimable fills', value: cancel ? amount(order.remaining, unit) : amount(order.claimable, proceeds) },
					{ label: 'Recipient', value: desk.account },
				], notice: cancel ? 'Returns the unfilled escrow at execution. Claim any earned proceeds separately.' : 'Collects proceeds at execution without cancelling the unfilled remainder.' });
		} catch (e) { setError(errorText(e)); }
	}
	return <article className="live-order-card live-stack">
		<div className="live-price-line"><strong className={order.isYes ? 'yes' : 'no'}>{side} {order.isBid ? 'bid' : 'ask'} · {status}</strong><span>{priceText(order)}</span></div>
		<dl className="live-metrics">
			<Metric label="Filled shares" value={`${amount(order.sharesFilled)} / ${amount(order.shares, side)}`} />
			<Metric label="Filled collateral" value={`${amount(order.collateralFilled)} / ${amount(order.collateral, 'GNOT')}`} />
			<Metric label="Remaining escrow" value={amount(order.remaining, unit)} />
			<Metric label="Claimable fills" value={amount(order.claimable, proceeds)} />
		</dl>
		<p className="live-help">{order.partialFill ? 'Partial fills allowed' : 'Full fill only'} · Expiry {timestamp(order.expiresAt)}<br />Order ID <code>{order.id}</code></p>
		<div className="live-actions">
			{order.remaining > 0n && <button className="live-btn small" disabled={disabled} onClick={() => review(true)}>{order.expired ? 'Reclaim expired escrow' : 'Cancel order'}</button>}
			{order.claimable > 0n && <button className="live-btn small" disabled={disabled} onClick={() => review(false)}>Claim order fills</button>}
		</div>
		{market.open && market.fifo?.registered && order.fillable && <details><summary>Edit order</summary><OrderForm desk={desk} market={market} order={order} isYes={order.isYes} isBid={order.isBid} /></details>}
		{error && <Notice error>{error}</Notice>}
	</article>;
}

const PAGE_SIZE = 10;

export function IndividualOrders({ desk, market }: { desk: LiveDesk; market?: LiveMarket }) {
	const [offset, setOffset] = useState(0);
	const [refresh, setRefresh] = useState(0);
	const [page, setPage] = useState<OrderPage | null>(null);
	const [markets, setMarkets] = useState(new Map<string, LiveMarket>());
	const [error, setError] = useState('');
	useEffect(() => {
		const api = desk.api;
		if (!api || !desk.account) return;
		let valid = true;
		setError(''); setPage(null);
		void api.orders(desk.account, offset, PAGE_SIZE, market?.id).then(async result => {
			if (!valid) return;
			const ids = new Set(result.orders.map(order => order.marketId));
			const sources = market?.fifo ? [market] : await Promise.all([...ids].map(id => api.market(id)));
			if (valid) { setMarkets(new Map(sources.map(row => [row.id, row]))); setPage(result); }
		}).catch(reason => { if (valid) setError(errorText(reason)); });
		return () => { valid = false; };
	}, [desk.api, desk.account, market, offset, refresh]);
	return <section className="live-stack" aria-label="Individual orders">
		<h3>Individual orders</h3>
		{error ? <Notice error>{error}</Notice> : !page ? <Busy>Reading individual orders…</Busy> : <>
			<p className="live-help">{page.orders.length ? `Orders ${offset + 1}–${offset + page.orders.length} of ${page.total}, newest first.` : 'No individual orders on this page.'} Includes closed orders. Observed at block {page.observedHeight.toString()}.</p>
			{page.orders.map(order => {
				const source = markets.get(order.marketId);
				return source && <section key={order.id}>
					{!market && <div className="live-portfolio-title"><h3>{source.title}</h3><a href={'/app/live/market/?id=' + encodeURIComponent(source.id)}>Open market →</a></div>}
					<OrderCard desk={desk} market={source} order={order} />
				</section>;
			})}
		</>}
		<div className="live-actions">
			{offset > 0 && <button className="live-btn small" onClick={() => setOffset(offset - PAGE_SIZE)}>Previous orders</button>}
			{page?.nextOffset != null && <button className="live-btn small" onClick={() => setOffset(page.nextOffset!)}>Next orders</button>}
			<button className="live-btn small" onClick={() => { setOffset(0); setRefresh(n => n + 1); }}>Refresh individual orders</button>
		</div>
	</section>;
}
