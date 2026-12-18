import { useEffect, useRef, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { liveHref } from '../../app/networks';
import { DISPLAY_SCALE, formatUnits, parseUnits } from '../core/amounts';
import * as actions from '../data/actions';
import { formatRatio } from '../data/pricing';
import type { IndividualOrder, LiveMarket, OrderPage } from '../data/types';
import type { LiveDesk } from './useLive';
import { amount, Busy, errorText, Metric, Notice, timestamp } from './primitives';

/** A change in the effective limit above this many GNOT per share is shown as a warning. */
const PRICE_TOLERANCE = 100n;

/** Whether two limits, as collateral per share, differ by more than 0.0001 GNOT per share. */
export function limitDrift(next: { collateral: bigint; shares: bigint }, original: { collateral: bigint; shares: bigint }): boolean {
	const gap = next.collateral * original.shares - original.collateral * next.shares;
	return (gap < 0n ? -gap : gap) * DISPLAY_SCALE > PRICE_TOLERANCE * next.shares * original.shares;
}

export function orderAmounts(size: string, price: string, byTotal: boolean, isBid: boolean) {
	const shares = parseUnits(size);
	const value = parseUnits(price);
	// Never round a bid up or an ask down past the specified price.
	let collateral = byTotal ? value : (shares * value + (isBid ? 0n : DISPLAY_SCALE - 1n)) / DISPLAY_SCALE;
	let adjusted = false;
	if (!byTotal && shares >= 10_000n && value >= 100n && value <= 999_900n) {
		// A price on the routable edge can round one raw unit past it. Pull the total back inside; the
		// effective limit shown for review is the one that is signed. One raw unit moves the price by
		// 1 / shares, so below 0.01 shares the move would exceed the 0.0001 tolerance and the order is refused instead.
		const inside = isBid ? (shares + 9_999n) / 10_000n : shares * 9_999n / 10_000n;
		if (inside > 0n && (isBid ? collateral < inside : collateral > inside)) { collateral = inside; adjusted = true; }
	}
	// An ask total rounds up, so a routable price on a tiny size can reach 1 GNOT per share. Any size of at
	// least 0.01 shares keeps a price of 0.9999 or lower below it.
	if (!byTotal && shares > 0n && collateral >= shares && value > 0n && value <= 999_900n) throw new Error('Size too small for this price; use at least 0.01 shares.');
	if (shares <= 0n || collateral <= 0n || collateral >= shares) throw new Error('Choose a size and price that yield a positive total below 1 GNOT per share.');
	return { shares, collateral, adjusted };
}

/** The order's original limit, rounded toward the maker's side so a re-entered price never crosses it. */
export function limitText({ collateral, shares, isBid }: { collateral: bigint; shares: bigint; isBid: boolean }) {
	return formatUnits((collateral * DISPLAY_SCALE + (isBid ? 0n : shares - 1n)) / shares);
}

function priceText({ collateral, shares }: { collateral: bigint; shares: bigint }) {
	return `≈ ${formatRatio(collateral, shares, 6)} GNOT / share`;
}

export function OrderForm({ desk, market, isYes, isBid, order, walletShares }: {
	desk: LiveDesk; market: LiveMarket; isYes: boolean; isBid: boolean; order?: IndividualOrder; walletShares?: bigint | null;
}) {
	const [size, setSize] = useState(order ? formatUnits(order.shares - order.sharesFilled) : '');
	// An edit keeps the order's price per share. A total would move the price whenever the size changes.
	const [byTotal, setByTotal] = useState(false);
	const [price, setPrice] = useState(order ? limitText(order) : '');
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
	const drifted = !!order && !!preview && limitDrift(preview, order);
	function review() {
		if (!desk.manifest || !desk.account) return;
		try {
			const ctx = { manifest: desk.manifest, account: desk.account };
			const { shares, collateral, adjusted } = orderAmounts(size, price, byTotal, isBid);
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
				...(adjusted ? [{ label: 'Rounding', value: 'Total moved to the nearest routable price' }] : []),
				...(order && drifted ? [{ label: 'Previous limit', value: priceText(order) }] : []),
				{ label: delta < 0n ? 'Estimated refund' : 'New escrow from wallet', value: amount(delta < 0n ? -delta : delta, unit) },
				{ label: 'Partial fills', value: partialFill ? 'Allowed' : 'Not allowed' },
				{ label: 'Expires', value: timestamp(expiresAt) },
				{ label: 'Order owner', value: desk.account },
			], notice: order ? (drifted ? 'This replacement changes the limit price. ' : '') + 'Replacing creates a new order with fresh queue priority. Prior fills stay claimable on the old order. If a fill changes the escrow before execution, refresh and review again.' : 'This posts a resting order. Claim fills in Portfolio. Cancel to recover unfilled escrow, including after expiry.' });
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
			{available != null ? <div><dt>Wallet balance</dt><dd>{amount(available, unit)}</dd></div>
				: order && !isBid && walletShares === null && <div><dt>Wallet balance</dt><dd>Unavailable<small>The chain checks your shares when the replacement runs.</small></dd></div>}
			<div><dt>Effective limit</dt><dd>{preview ? priceText(preview) : '—'}{preview?.adjusted && <small> Rounded to stay routable</small>}</dd></div>
			<div><dt>Escrow</dt><dd>{preview ? amount(isBid ? preview.collateral : preview.shares, unit) : '—'}</dd></div>
			<div><dt>If fully filled</dt><dd>{preview ? amount(isBid ? preview.shares : preview.collateral, isBid ? side : 'GNOT') : '—'}</dd></div>
		</dl>
		{drifted && <Notice>This changes the limit price from {priceText(order)} to {priceText(preview!)}. To keep the price, edit the size only, or enter the total for the new size.</Notice>}
		{error && <Notice error>{error}</Notice>}
		{!desk.account ? <button type="button" className="solid-btn trade-cta" onClick={() => void desk.connect()}>Connect Adena</button> :
			<button type="button" className="solid-btn trade-cta" disabled={!desk.readiness?.canSign || desk.busy || !market.open || !size || !price} onClick={review}>{order ? 'Review replacement' : 'Review limit order'}<ArrowRight size={16} /></button>}
		<p className="live-help">Eligible individual orders at one price fill in arrival order, after pooled liquidity. Expiry stops fills. Cancel to recover unfilled escrow.</p>
	</div>;
}

export function OrderCard({ desk, market, order, walletShares }: { desk: LiveDesk; market: LiveMarket; order: IndividualOrder; walletShares?: bigint | null }) {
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
		{market.open && market.fifo?.registered && order.fillable && <details><summary>Edit order</summary><OrderForm desk={desk} market={market} order={order} isYes={order.isYes} isBid={order.isBid} walletShares={walletShares} /></details>}
		{error && <Notice error>{error}</Notice>}
	</article>;
}

const PAGE_SIZE = 10;

export function IndividualOrders({ desk, market }: { desk: LiveDesk; market?: LiveMarket }) {
	const [offset, setOffset] = useState(0);
	const [refresh, setRefresh] = useState(0);
	const [page, setPage] = useState<OrderPage | null>(null);
	const [markets, setMarkets] = useState(new Map<string, LiveMarket>());
	const [wallets, setWallets] = useState(new Map<string, { yes: bigint; no: bigint } | null>());
	const [notice, setNotice] = useState('');
	const [error, setError] = useState('');
	const total = useRef<number | null>(null);
	function go(next: number) { setNotice(''); setOffset(next); }
	useEffect(() => {
		const api = desk.api, account = desk.account;
		if (!api || !account) return;
		let valid = true;
		setError(''); setPage(null);
		void api.orders(account, offset, PAGE_SIZE, market?.id).then(async result => {
			if (!valid) return;
			// New orders push older rows to higher offsets, so a later page can repeat or skip rows. Start over.
			if (offset > 0 && total.current !== null && result.total !== total.current) {
				total.current = null; setNotice('Your orders changed while you were paging. Showing the newest orders again.'); setOffset(0); return;
			}
			total.current = result.total;
			const ids = new Set(result.orders.map(order => order.marketId));
			const editable = new Set(result.orders.filter(order => order.fillable && !order.isBid).map(order => order.marketId));
			const [sources, held] = await Promise.all([
				market?.fifo ? [market] : Promise.all([...ids].map(id => api.market(id))),
				// Read at the page's block; a failed read stays visible as an unavailable balance, never as a passed check.
				Promise.all([...editable].map(async id => [id, await api.walletShares(id, account, result.observedHeight.toString()).catch(() => null)] as const)),
			]);
			if (valid) { setMarkets(new Map(sources.map(row => [row.id, row]))); setWallets(new Map(held)); setPage(result); }
		}).catch(reason => { if (valid) setError(errorText(reason)); });
		return () => { valid = false; };
	}, [desk.api, desk.account, market, offset, refresh]);
	return <section className="live-stack" aria-label="Individual orders">
		<h3>Individual orders</h3>
		{error ? <Notice error>{error}</Notice> : !page ? <Busy>Reading individual orders…</Busy> : <>
			{notice && <Notice>{notice}</Notice>}
			<p className="live-help">{page.orders.length ? `Orders ${offset + 1}–${offset + page.orders.length} of ${page.total}, newest first.` : 'No individual orders on this page.'} Includes closed orders. Observed at block {page.observedHeight.toString()}.</p>
			{page.orders.map(order => {
				const source = markets.get(order.marketId), held = wallets.get(order.marketId);
				return source && <section key={order.id}>
					{!market && <div className="live-portfolio-title"><h3>{source.title}</h3><a href={liveHref('/app/live/market/?id=' + encodeURIComponent(source.id))}>Open market →</a></div>}
					<OrderCard desk={desk} market={source} order={order} walletShares={held === undefined ? undefined : held && (order.isYes ? held.yes : held.no)} />
				</section>;
			})}
		</>}
		<div className="live-actions">
			{offset > 0 && <button className="live-btn small" onClick={() => go(offset - PAGE_SIZE)}>Previous orders</button>}
			{page?.nextOffset != null && <button className="live-btn small" onClick={() => go(page.nextOffset!)}>Next orders</button>}
			<button className="live-btn small" onClick={() => { go(0); setRefresh(n => n + 1); }}>Refresh individual orders</button>
		</div>
	</section>;
}
