import { useEffect, useId, useRef, useState } from 'react';
import { ArrowRight, BriefcaseBusiness, ChevronDown, History, ListFilter, LockKeyhole, RefreshCw } from 'lucide-react';
import { liveHref } from '../../app/networks';
import { AppArt } from '../../app/AppArt';
import { parseUnits } from '../core/amounts';
import type { MsgCall } from '../core/messages';
import * as actions from '../data/actions';
import { formatBps, marketStatus, outcomeValues } from '../data/pricing';
import { valueLivePosition } from '../data/portfolio-value';
import type { BookPosition, LiveMarket, LivePosition, PortfolioEntry, VaultAccounting } from '../data/types';
import type { LiveDesk } from './useLive';
import { amount, Busy, errorText, Metric, Notice, Panel, timestamp } from './primitives';
import { WalletPrompt } from './WalletPrompt';
import { marketQuestion, MarketMark } from './MarketPresentation';
import { PositionPerformance } from './History';
import { IndividualOrders } from './IndividualOrders';
import { LiquidityPanel } from './Liquidity';
import './positions.css';

export function PositionPanel({ desk, market, position }: { desk: LiveDesk; market: LiveMarket; position: LivePosition }) {
	const [selectedTab, setTab] = useState<'wallet' | 'vault' | 'liquidity' | 'orders' | 'lifecycle'>('wallet');
	const bookOnly = market.bootstrapped === false;
	const tab = bookOnly && (selectedTab === 'vault' || selectedTab === 'liquidity') ? 'wallet' : selectedTab;
	const [action, setAction] = useState('deposit-yes');
	const [size, setSize] = useState('');
	const [splitSize, setSplitSize] = useState('');
	const [mergeSize, setMergeSize] = useState('');
	const [fundSize, setFundSize] = useState('');
	const [error, setError] = useState('');
	const ctx = desk.manifest && desk.account ? { manifest: desk.manifest, account: desk.account } : null;
	const enabled = !!ctx && position.account === ctx.account && desk.readiness?.canSign && !desk.busy;
	const locked = position.cooldownRemaining > 0n;
	function review(label: string, message: MsgCall, summary: Array<{ label: string; value: string }>, notice?: string, deadline?: bigint) {
		if (!ctx) return;
		desk.openReview({ label, account: ctx.account, market, messages: [message], summary, notice, deadline });
	}
	function run(fn: () => void) { setError(''); try { fn(); } catch (e) { setError(errorText(e)); } }
	function vaultAction() {
		if (!ctx || bookOnly) return;
		const input = parseUnits(size), now = BigInt(Math.floor(Date.now() / 1000)), deadline = now + 120n;
		const isYes = action.endsWith('yes');
		const deposit = action.startsWith('deposit');
		const available = deposit ? (isYes ? position.walletYes : position.walletNo) : (isYes ? position.vaultYes : position.vaultNo);
		if (input <= 0n || input > available) throw new Error('Choose a positive amount within the available inventory.');
		if (!deposit && locked) throw new Error('This vault position is still in its cooldown.');
		const message = deposit ? actions.depositVault(ctx, { marketId: market.id, isYes, amount: input, deadline }) : actions.withdrawVault(ctx, { marketId: market.id, isYes, amount: input, deadline });
		const candidate = now + (market.closeTime - now < 43200n ? 86400n : 21600n);
		const unlock = candidate > position.unlockAt ? candidate : position.unlockAt;
		review(`${deposit ? 'Deposit' : 'Withdraw'} ${isYes ? 'YES' : 'NO'} vault shares`, message, [
			{ label: 'Shares', value: amount(input, isYes ? 'YES' : 'NO') },
			{ label: 'Recipient', value: ctx.account },
			...(deposit ? [{ label: 'Expected unlock', value: timestamp(unlock) }, { label: 'Previous unlock', value: timestamp(position.unlockAt) }] : []),
		], deposit ? 'This deposits your existing shares. Inventory may sell at protocol-determined vault prices. Additional deposits can extend the cooldown for your existing position; the actual unlock uses the execution block time.' : 'The withdrawal is capped by available inventory at execution. Any remaining proceeds and rewards can be claimed with the combined claim action.', deadline);
	}
	function lifecycleAction(kind: string) {
		if (!ctx) return;
		const input = parseUnits((kind === 'split' ? splitSize : kind === 'merge' ? mergeSize : kind === 'fund' ? fundSize : '') || '0');
		if (kind === 'split') review('Split complete set', actions.split(ctx, { marketId: market.id, amount: input }), [{ label: 'Collateral', value: amount(input, 'GNOT') }, { label: 'Receive in wallet', value: `${amount(input)} YES + ${amount(input)} NO` }], 'Both sides stay in your wallet. This action creates no vault deposit.');
		if (kind === 'merge') {
			if (market.resolved) throw new Error('Resolved markets use winning-share redemption instead of merging.');
			const paired = position.walletYes < position.walletNo ? position.walletYes : position.walletNo;
			if (input <= 0n || input > paired) throw new Error('Choose an amount within your paired YES and NO wallet balance.');
			review('Merge complete sets', actions.merge(ctx, { marketId: market.id, amount: input }), [{ label: 'Maximum pairs to merge', value: amount(input) }, { label: 'Expected gross collateral', value: amount(input, 'GNOT') }], 'The contract bounds the merge by the actual paired wallet inventory at execution.');
		}
		if (kind === 'redeem') review('Redeem winning shares', actions.redeem(ctx, { marketId: market.id }), [{ label: 'Winning side', value: market.outcome ? 'YES' : 'NO' }, { label: 'Winning wallet shares', value: amount(market.outcome ? position.walletYes : position.walletNo) }, { label: 'Settlement fee', value: `${market.resolverFeeBps} bps` }, { label: 'Estimated net payout', value: amount(netRedemption(market, position), 'GNOT') }]);
		if (bookOnly) return;
		if (kind === 'budget') review('Settle rebalance budget', actions.settleBudget(ctx, { marketId: market.id }), [{ label: 'Market', value: market.title }], 'This permissionless maintenance action settles the closed market’s rebalance budget. It does not choose the winning outcome.');
		if (kind === 'finalize') review('Finalize resolved market', actions.finalizeMarket(ctx, { marketId: market.id }), [{ label: 'Resolved outcome', value: market.outcome ? 'YES' : 'NO' }], 'This settles protocol treasury inventory. Your shares and vault claims remain subject to their own claim and cooldown rules.');
		if (kind === 'fund') review('Fund vault incentives', actions.fundIncentives(ctx, { marketId: market.id, amount: input }), [{ label: 'Contribution', value: amount(input, 'GNOT') }], 'This funds rewards for eligible vault participation. It is not a personal deposit or a promise of repayment.');
	}
	return <Panel className="live-position-panel"><div className="live-tabs" role="tablist" aria-label={'Position in ' + marketQuestion(desk.manifest, market)}>
		{(['wallet', 'vault', 'liquidity', 'orders', 'lifecycle'] as const).filter(value => !bookOnly || (value !== 'vault' && value !== 'liquidity')).map(value => <button role="tab" aria-selected={tab === value} key={value} onClick={() => setTab(value)}>{value === 'wallet' ? 'Wallet' : value === 'vault' ? 'Vault' : value === 'liquidity' ? 'Liquidity' : value === 'orders' ? 'Limit positions' : 'Lifecycle'}</button>)}
	</div><div className="live-pad live-stack" role="tabpanel">
		{tab === 'wallet' && <><dl className="live-metrics"><Metric label="YES in wallet" value={amount(position.walletYes)} /><Metric label="NO in wallet" value={amount(position.walletNo)} />{market.resolved && market.outcome !== null && <Metric label="Net redemption" value={amount(netRedemption(market, position), 'GNOT')} detail={`After the ${formatBps(market.resolverFeeBps)} settlement fee`} />}</dl><p className="live-help">One displayed winning share has a gross redemption value of 1 GNOT. Cost basis and performance are available when the required history is complete.</p>{market.open && (position.walletYes > 0n || position.walletNo > 0n) && <div className="live-actions">{(['yes', 'no'] as const).filter(side => side === 'yes' ? position.walletYes > 0n : position.walletNo > 0n).map(side => <a className="plain-btn" href={liveHref(`/app/live/market/?id=${encodeURIComponent(market.id)}&action=sell&outcome=${side}`)} key={side}>{bookOnly ? 'Limit sell' : 'Sell'} {side.toUpperCase()}<ArrowRight size={14} /></a>)}</div>}{market.resolved && <button className="live-btn primary" disabled={!enabled || (market.outcome ? position.walletYes : position.walletNo) === 0n} onClick={() => run(() => lifecycleAction('redeem'))}>Redeem winning shares<ArrowRight size={15} /></button>}</>}
		{tab === 'vault' && <>
			<div className="live-vault-summary">
				<div>
					<AppArt name="vault" />
					<dl aria-label="Vault inventory">
						<Metric label="YES inventory" value={amount(position.vaultYes)} />
						<Metric label="NO inventory" value={amount(position.vaultNo)} />
						<Metric label="Withdrawal and claim unlock" value={locked ? timestamp(position.unlockAt) : 'Unlocked'} />
					</dl>
				</div>
				<div>
					<AppArt name="claims" />
					<dl aria-label="Vault claims">
						<Metric label="Claimable proceeds and rewards" value={amount(position.claimable, 'GNOT')} detail="Claim both outcomes’ proceeds and rewards together." />
						<Metric label="Sale proceeds" value={amount(position.claimableProceeds, 'GNOT')} detail="Includes the value of inventory sold." />
						<Metric label="Funded rewards" value={amount(position.rewards, 'GNOT')} detail="Incentives accrued separately from sales." />
					</dl>
				</div>
			</div>
			{!position.accountingComplete && <Notice>Earlier pending collateral has no exact category attribution. The combined amount remains claimable under its cooldown; the app does not estimate a proceeds/rewards split.</Notice>}
			<VaultBreakdown desk={desk} position={position} />
			{position.hasUnrealizedReward && <Notice>Reward rights remain on this position, even if its current inventory is zero.</Notice>}
			<button className="live-btn primary" disabled={!enabled || locked || (position.claimable === 0n && !position.hasUnrealizedReward)} onClick={() => run(() => { if (ctx) review('Claim proceeds and rewards', actions.claimVault(ctx, { marketId: market.id }), [{ label: 'Currently claimable', value: amount(position.claimable, 'GNOT') }, { label: 'Recipient', value: ctx.account }]); })}>Claim proceeds and rewards</button>
			{((position.hasYesDeposit && position.vaultYes === 0n) || (position.hasNoDeposit && position.vaultNo === 0n)) && <div className="live-actions">{([true, false] as const).filter(isYes => isYes ? position.hasYesDeposit && position.vaultYes === 0n : position.hasNoDeposit && position.vaultNo === 0n).map(isYes => <button key={String(isYes)} className="live-btn small" disabled={!enabled || locked} onClick={() => run(() => { if (!ctx) return; const deadline = BigInt(Math.floor(Date.now() / 1000) + 120); review(`Close depleted ${isYes ? 'YES' : 'NO'} vault deposit`, actions.withdrawVault(ctx, { marketId: market.id, isYes, amount: 1n, deadline }), [{ label: 'Inventory', value: '0 shares' }], 'A one-raw-unit withdrawal cap lets the contract settle a depleted deposit and retire it when no claim or reward rights remain. Any remaining rights stay available through the combined claim action.', deadline); })}>Close depleted {isYes ? 'YES' : 'NO'} deposit</button>)}</div>}

			<div className="live-separator" /><div className="live-field-pair"><label className="live-field">Vault action<select value={action} onChange={e => setAction(e.target.value)}><option value="deposit-yes">Deposit YES</option><option value="deposit-no">Deposit NO</option><option value="withdraw-yes">Withdraw YES</option><option value="withdraw-no">Withdraw NO</option></select></label><label className="live-field">Shares<input inputMode="decimal" value={size} placeholder="0.00" onChange={e => setSize(e.target.value)} /></label></div><button className="live-btn" disabled={!enabled || !size || (action.startsWith('deposit') ? !market.open : locked)} onClick={() => run(vaultAction)}>Review vault action</button>
			<table className="live-table"><caption className="sr-only">Current outcome-dependent portfolio assets</caption><thead><tr><th>Outcome</th><th>Estimated assets after settlement fee</th></tr></thead><tbody>{outcomeValues(position, market).map(row => <tr key={row.outcome}><td>{row.outcome.toUpperCase()} wins</td><td>{amount(row.estimatedTotal, 'GNOT')}</td></tr>)}</tbody></table><p className="live-help">These values include current wallet shares, vault inventory and claimable collateral. Future inventory sales, maker positions, gas and storage charges can change the result. Sale proceeds include the value of your opposite-side asset.</p>
		</>}
		{tab === 'liquidity' && <LiquidityPanel desk={desk} market={market} position={position} />}
		{tab === 'orders' && <FullBookPositions desk={desk} market={market} />}
		{tab === 'lifecycle' && <><p className="live-help">Split GNOT into complete YES + NO sets, or merge pairs back into GNOT. Redeem settled winnings from the Wallet tab. Market resolution follows the configured resolver.</p>
			<div className="live-field-pair"><label className="live-field">Split · GNOT<input inputMode="decimal" placeholder="0.00" value={splitSize} onChange={e => setSplitSize(e.target.value)} /></label><button className="live-btn small" disabled={!enabled || !market.open || !splitSize} onClick={() => run(() => lifecycleAction('split'))}>Split complete set</button></div>
			<div className="live-field-pair"><label className="live-field">Merge · YES + NO pairs<input inputMode="decimal" placeholder="0.00" value={mergeSize} onChange={e => setMergeSize(e.target.value)} /></label><button className="live-btn small" disabled={!enabled || market.resolved || !mergeSize || position.walletYes === 0n || position.walletNo === 0n} onClick={() => run(() => lifecycleAction('merge'))}>Merge pairs</button></div>
			{!bookOnly && <div className="live-field-pair"><label className="live-field">Fund incentives · GNOT<input inputMode="decimal" placeholder="0.00" value={fundSize} onChange={e => setFundSize(e.target.value)} /></label><button className="live-btn small" disabled={!enabled || !market.open || !fundSize} onClick={() => run(() => lifecycleAction('fund'))}>Fund incentives</button></div>}
			{!bookOnly && <details className="live-help"><summary>Protocol maintenance</summary><p>Anyone may run these upkeep calls. Settle closes a finished market’s rebalance budget; Finalize settles protocol treasury inventory after resolution. Neither changes your own shares or claims.</p><div className="live-actions" style={{ marginTop: 14 }}><button className="live-btn small" disabled={!enabled || market.open} onClick={() => run(() => lifecycleAction('budget'))}>Settle rebalance budget</button><button className="live-btn small" disabled={!enabled || !market.resolved} onClick={() => run(() => lifecycleAction('finalize'))}>Finalize market</button></div></details>}</>}
		{error && <Notice error>{error}</Notice>}
	</div></Panel>;
}

function netRedemption(market: LiveMarket, position: LivePosition): bigint {
	const winning = market.outcome ? position.walletYes : position.walletNo;
	return winning - winning * BigInt(market.resolverFeeBps) / 10_000n;
}

function VaultBreakdown({ desk, position }: { desk: LiveDesk; position: LivePosition }) {
	const [value, setValue] = useState<VaultAccounting | null>(null);
	const [error, setError] = useState('');
	useEffect(() => {
		let valid = true; setValue(null); setError('');
		if (!desk.api || !position.accountingComplete) return;
		void desk.api.vaultAccounting(position.marketId, position.account)
			.then(next => { if (valid) setValue(next); }).catch(reason => { if (valid) setError(errorText(reason)); });
		return () => { valid = false; };
	}, [desk.api, position.marketId, position.account, position.observedHeight, position.accountingComplete]);
	if (error) return <Notice error>{error}</Notice>;
	if (!value) return null;
	return <div className="live-table-wrap"><table className="live-table"><caption>Vault accounting by outcome</caption><thead><tr><th>Inventory side</th><th>Sale proceeds</th><th>Rewards</th><th>Combined</th></tr></thead><tbody>{(['yes', 'no'] as const).map(side => <tr key={side}><td>{side.toUpperCase()}</td><td>{amount(value[side].proceeds, 'GNOT')}</td><td>{amount(value[side].rewards, 'GNOT')}</td><td>{amount(value[side].claimable, 'GNOT')}</td></tr>)}</tbody></table></div>;
}

function BookOrder({ desk, market, order }: { desk: LiveDesk; market: LiveMarket; order: BookPosition }) {
	const [price, setPrice] = useState('');
	const [error, setError] = useState('');
	const side = order.isYes ? 'YES' : 'NO';
	function act(kind: 'claim' | 'withdraw' | 'exit' | 'migrate') {
		if (!desk.manifest) return;
		setError('');
		try {
			const ctx = { manifest: desk.manifest, account: desk.account };
			const params = { marketId: market.id, isYes: order.isYes, isBid: order.isBid, priceBps: order.priceBps };
			const nextPrice = kind === 'migrate' ? parseUnits(price || '0', 4) : 0n;
			if (nextPrice >= 10000n) throw new Error('Choose a price below 1 GNOT per share.');
			const message = kind === 'claim' ? actions.claimBook(ctx, params) : kind === 'withdraw' ? actions.withdrawBook(ctx, params) : kind === 'exit' ? actions.exitBook(ctx, params) : actions.migrateBook(ctx, { ...params, newPriceBps: Number(nextPrice) });
			desk.openReview({ label: `${kind === 'claim' ? 'Claim filled' : kind === 'withdraw' ? 'Withdraw remaining' : kind === 'exit' ? 'Close depleted' : 'Move'} ${side} limit position`, account: desk.account, market, messages: [message], summary: [
				{ label: 'Pooled price', value: `${(order.priceBps / 10000).toFixed(4)} GNOT / share` },
				{ label: 'Remaining escrow', value: amount(order.remaining, order.isBid ? 'GNOT' : side) },
				{ label: 'Claimable fills', value: amount(order.claimable, order.isBid ? side : 'GNOT') },
				...(kind === 'migrate' ? [{ label: 'New pooled price', value: `${price} GNOT / share` }] : []),
			], notice: 'This action uses your position in a shared price level. Whole remaining units and accrued fills are reconciled by the contract; there is no individual simulated order ID.' });
		} catch (e) { setError(errorText(e)); }
	}
	const disabled = !desk.readiness?.canSign || desk.busy;
	return <article className="live-order-card live-stack"><div className="live-price-line"><strong className={order.isYes ? 'yes' : 'no'}>{side} {order.isBid ? 'bid' : 'ask'}</strong><span>{(order.priceBps / 10000).toFixed(4)} GNOT / share</span></div><dl className="live-metrics"><Metric label="Remaining escrow" value={amount(order.remaining, order.isBid ? 'GNOT' : side)} /><Metric label="Claimable fills" value={amount(order.claimable, order.isBid ? side : 'GNOT')} /></dl><div className="live-actions"><button className="live-btn small" disabled={disabled || order.claimable === 0n} onClick={() => act('claim')}>Claim fills</button><button className="live-btn small" disabled={disabled || order.remaining === 0n} onClick={() => act('withdraw')}>Withdraw remaining</button>{order.remaining === 0n && <button className="live-btn small" disabled={disabled} onClick={() => act('exit')}>Close depleted position</button>}</div>{order.remaining > 0n && <details className="live-help"><summary>Move to another price level</summary><label className="live-field" style={{ marginBlock: 12 }}>New price · GNOT/share<input inputMode="decimal" value={price} onChange={e => setPrice(e.target.value)} /></label><button className="live-btn small" disabled={disabled || !price} onClick={() => act('migrate')}>Review move</button></details>}{error && <Notice error>{error}</Notice>}</article>;
}

/** Cursor pages read current state; this runtime cannot promise archival VM snapshots. */
export function FullBookPositions({ desk, market }: { desk: LiveDesk; market?: LiveMarket }) {
	const [orders, setOrders] = useState<BookPosition[]>([]), [markets, setMarkets] = useState<Record<string, LiveMarket>>({});
	const [next, setNext] = useState<string | null>(null), [heights, setHeights] = useState<{ first: bigint; last: bigint } | null>(null);
	const [loading, setLoading] = useState(false), [loaded, setLoaded] = useState(false), [error, setError] = useState('');
	const version = useRef(0), seenCursors = useRef(new Set<string>()), seenPositions = useRef(new Set<string>());
	async function load(after = '') {
		if (!desk.api || !desk.account) return;
		const epoch = ++version.current; setLoading(true); setError('');
		try {
			const page = await desk.api.bookPositions(desk.account, after, 100);
			if (epoch !== version.current) return;
			if (page.nextCursor && seenCursors.current.has(page.nextCursor)) throw new Error('The node repeated a maker pagination cursor. Refresh the list.');
			const relevant = market ? page.positions.filter(order => order.marketId === market.id) : page.positions;
			const ids = [...new Set(relevant.map(order => order.marketId))].filter(id => !markets[id] && id !== market?.id);
			const fetched: Record<string, LiveMarket> = {};
			for (let start = 0; start < ids.length; start += 4) {
				const values = await Promise.all(ids.slice(start, start + 4).map(id => desk.api!.market(id)));
				if (epoch !== version.current) return;
				for (const value of values) fetched[value.id] = value;
			}
			for (const order of page.positions) {
				const key = order.poolId + ':' + order.isBid;
				if (after && seenPositions.current.has(key)) throw new Error('The node repeated a maker position between pages. Refresh the list.');
			}
			if (!after) { seenCursors.current.clear(); seenPositions.current.clear(); }
			for (const order of page.positions) seenPositions.current.add(order.poolId + ':' + order.isBid);
			if (page.nextCursor) seenCursors.current.add(page.nextCursor);
			setOrders(prior => after ? [...prior, ...relevant] : relevant); setMarkets(prior => ({ ...prior, ...fetched }));
			setNext(page.nextCursor); setHeights(prior => ({ first: after && prior ? prior.first : page.observedHeight, last: page.observedHeight })); setLoaded(true);
		} catch (reason) { if (epoch === version.current) setError(errorText(reason)); }
		finally { if (epoch === version.current) setLoading(false); }
	}
	useEffect(() => { setOrders([]); setMarkets({}); setNext(null); setHeights(null); setLoaded(false); seenCursors.current.clear(); seenPositions.current.clear(); void load(); return () => { version.current++; }; }, [desk.api, desk.account, desk.revision, market?.id]);
	return <div className="live-stack">
		{desk.api?.unifiedOrders && <>
			<IndividualOrders key={`${desk.account}:${market?.id}:${desk.revision}`} desk={desk} market={market} />
			<div className="live-separator" /><h3>Pooled liquidity</h3>
		</>}
		{heights && <p className="live-help">Maker positions observed {heights.first === heights.last ? `at block ${heights.last}` : `across blocks ${heights.first}–${heights.last}`}. {next ? 'More positions remain to be checked.' : 'All account pages have been checked.'} Positions can change while paging; refresh after fills or account activity.</p>}
		{orders.map(order => { const source = market?.id === order.marketId ? market : markets[order.marketId]; return source ? <section key={order.poolId + ':' + order.isBid}>{!market && <div className="live-portfolio-title"><h3>{source.title}</h3><a href={liveHref('/app/live/market/?id=' + encodeURIComponent(source.id))}>Open market →</a></div>}<BookOrder desk={desk} market={source} order={order} /></section> : null; })}
		{!orders.length && loaded && !loading && !error && (next ? (
			<p className="live-help">No matching positions in the pages checked. Continue loading to finish discovery.</p>
		) : (
			<div className="empty-state">
				<AppArt name="orders" />
				<h2>{desk.api?.unifiedOrders ? 'No pooled positions' : 'No open orders'}</h2>
				<p>{market ? 'No pooled maker positions for this market.' : 'No pooled maker positions for this account.'}</p>
				{!market && <a className="solid-btn" href={liveHref('/app/live/markets/')}>Explore markets<ArrowRight size={16} /></a>}
			</div>
		))}
		{error && <Notice error>{error}</Notice>}{loading && <Busy>Reading maker positions…</Busy>}
		<div className="live-actions">{next && <button className="live-btn small" disabled={loading} onClick={() => void load(next)}>Load the next maker positions</button>}<button className="live-btn small" disabled={loading} onClick={() => { seenCursors.current.clear(); seenPositions.current.clear(); void load(); }}>Refresh maker positions</button></div>
	</div>;
}

export function Portfolio({ desk }: { desk: LiveDesk }) {
	const id = useId();
	const [tab, setTab] = useState<'positions' | 'orders'>('positions');
	const [positions, setPositions] = useState<PortfolioEntry[]>([]);
	const [source, setSource] = useState<{ api: LiveDesk['api']; account: string } | null>(null);
	const [next, setNext] = useState<number | null>(null);
	const [scanned, setScanned] = useState(0);
	const [total, setTotal] = useState(0);
	const [bookTruncated, setBookTruncated] = useState(false);
	const [loading, setLoading] = useState(false);
	const [loaded, setLoaded] = useState(false);
	const [error, setError] = useState('');
	const version = useRef(0);
	async function load(start: number) {
		if (!desk.api || !desk.account) return;
		const epoch = ++version.current;
		setLoading(true); setError('');
		try {
			const page = await desk.api.portfolio(desk.account, start, 20);
			if (epoch !== version.current) return;
			setPositions(prior => start ? [...new Map([...prior, ...page.positions].map(row => [row.market.id, row])).values()] : page.positions);
			setSource({ api: desk.api, account: desk.account });
			setBookTruncated(prior => start ? prior || page.bookTruncated : page.bookTruncated);
			setNext(page.nextOffset); setScanned(start + page.scannedMarkets); setTotal(page.totalMarkets);
			setLoaded(true);
		} catch (e) { if (epoch === version.current) setError(errorText(e)); }
		finally { if (epoch === version.current) setLoading(false); }
	}
	useEffect(() => { setPositions([]); setSource(null); setNext(null); setScanned(0); setTotal(0); setBookTruncated(false); setLoaded(false); setError(''); if (desk.account) void load(0); return () => { version.current++; }; }, [desk.api, desk.account, desk.revision]);
	if (!desk.account) return <WalletPrompt desk={desk} />;
	const current = source?.api === desk.api && source?.account === desk.account;
	const rows = current ? positions : [];
	const complete = current && loaded && !loading && !error && next === null && scanned >= total && !bookTruncated;
	const values = rows.map(valueLivePosition);
	const marked = complete && values.every(value => value.estimated !== null) ? values.reduce((sum, value) => sum + value.estimated!, 0n) : null;
	const portfolioValue = marked !== null && desk.balance !== null ? desk.balance + marked : null;
	const reserved = complete ? values.reduce((sum, value) => sum + value.reserved, 0n) : null;
	const claimable = complete ? values.reduce((sum, value) => sum + value.claimable, 0n) : null;
	const winnings = rows.filter(row => row.market.resolved && row.redeemableShares > 0n);
	const batch = winnings.slice(0, 16);
	function redeemAll() {
		setError('');
		try {
			if (!desk.manifest || !desk.account) return;
			const ctx = { manifest: desk.manifest, account: desk.account };
			const net = batch.reduce((sum, row) => sum + row.redeemableShares - row.redeemableShares * BigInt(row.market.resolverFeeBps) / 10_000n, 0n);
			desk.openReview({ label: 'Redeem all winnings', account: ctx.account, messages: actions.redeemMany(ctx, batch.map(row => row.market.id)), summary: [
				{ label: 'Markets', value: String(batch.length) },
				{ label: 'Winning shares', value: amount(batch.reduce((sum, row) => sum + row.redeemableShares, 0n)) },
				{ label: 'Estimated net payout', value: amount(net, 'GNOT') },
			], notice: `One transaction with a separate pamm.Claim per market.${winnings.length > batch.length ? ' A transaction holds at most 16 calls; redeem again for the remaining markets.' : ''} Settlement fees apply per market.` });
		} catch (e) { setError(errorText(e)); }
	}
	return <div className="live-portfolio">
		<dl className="overview live-portfolio-overview">
			<div><dt>Estimated portfolio value</dt><dd>{amount(portfolioValue)}<small>Wallet and positions · GNOT</small></dd></div>
			<div><dt>Wallet balance</dt><dd>{amount(desk.balance)}<small>GNOT before transaction costs</small></dd></div>
			<div><dt>In open bids</dt><dd>{amount(reserved)}<small>GNOT held in limit positions</small></dd></div>
			<div><dt>Claimable collateral</dt><dd>{amount(claimable)}<small>GNOT · vault cooldowns apply</small></dd></div>
		</dl>
		<div className="live-portfolio-status"><p>{error ? 'Position refresh failed' : loading || !loaded ? 'Reading your positions…' : current ? `${scanned} / ${total} markets checked` : 'Reading the connected account…'}</p><button className="plain-btn" disabled={loading} onClick={() => { void load(0); void desk.refreshBalance(); }}><RefreshCw size={14} />Refresh balances</button></div>
		{error && <Notice error>{error}</Notice>}
		{current && batch.length > 0 && <div className="live-discovery-next"><p>{winnings.length === 1 ? 'One resolved market has' : `${winnings.length} resolved markets have`} winning wallet shares to redeem.</p><button className="live-btn primary" disabled={!desk.readiness?.canSign || desk.busy} onClick={redeemAll}>Redeem all winnings<ArrowRight size={15} /></button></div>}
		{current && bookTruncated && <Notice>The market previews omit some maker positions. Portfolio totals remain unavailable; Open orders lets you page through every maker position.</Notice>}
		{current && next !== null && <div className="live-discovery-next"><p>More markets remain to be checked. Totals will appear after all balances and maker previews are complete.</p><button className="plain-btn" disabled={loading} onClick={() => void load(next)}>Check the next markets<ArrowRight size={15} /></button></div>}
		<nav className="section-tabs live-portfolio-tabs" aria-label="Portfolio views">
			<button aria-pressed={tab === 'positions'} aria-controls={id + '-positions'} onClick={() => setTab('positions')}><BriefcaseBusiness size={16} />Positions{rows.length > 0 && <span className="live-count">{rows.length}</span>}</button>
			<button aria-pressed={tab === 'orders'} aria-controls={id + '-orders'} onClick={() => setTab('orders')}><ListFilter size={16} />Open orders</button>
			<a href={liveHref('/app/live/activity/')}><History size={16} />Activity</a>
		</nav>
		<section id={id + '-positions'} aria-label="Your positions" hidden={tab !== 'positions'}>
			{rows.map(entry => <PortfolioRow key={desk.account + ':' + entry.market.id} desk={desk} entry={entry} />)}
			{loading && <Busy>Reading wallet and vault balances…</Busy>}
			{current && loaded && !loading && !rows.length && !error && (
				<div className="empty-state">
					<AppArt name="positions" />
					<h2>{complete ? 'No positions yet' : 'No positions found so far'}</h2>
					<p>Wallet shares and vault assets appear here after execution. Check Open orders for all limit positions.</p>
					<a className="solid-btn" href={liveHref('/app/live/markets/')}>Explore markets<ArrowRight size={16} /></a>
				</div>
			)}
			{rows.length > 0 && <p className="detail-caption live-valuation-caption">Values use current AMM spot or gross winning redemption after resolution. They include vault assets and maker escrow; they exclude execution impact and future fees.</p>}
			<PerformanceDisclosure desk={desk} />
		</section><section className="live-portfolio-orders" id={id + '-orders'} aria-label="All maker positions" hidden={tab !== 'orders'}>{tab === 'orders' && <FullBookPositions desk={desk} />}</section>
	</div>;
}

function PortfolioRow({ desk, entry }: { desk: LiveDesk; entry: PortfolioEntry }) {
	const id = useId();
	const [expanded, setExpanded] = useState(false);
	const { market, position } = entry, value = valueLivePosition(entry);
	const href = liveHref('/app/live/market/?id=' + encodeURIComponent(market.id));
	const vault = position.vaultYes > 0n || position.vaultNo > 0n || position.hasYesDeposit || position.hasNoDeposit || position.hasUnrealizedReward || position.claimable > 0n;
	const sellSide = position.walletYes > 0n ? 'yes' : position.walletNo > 0n ? 'no' : null;
	return <article className="live-holding">
		<div className="live-holding-row">
			<a className="contract-name" href={href}><MarketMark manifest={desk.manifest} market={market} /><div><strong>{marketQuestion(desk.manifest, market)}</strong><span>{marketStatus(market)}{vault ? ' · Vault position' : ''}{(position.liquidity?.lpBalance ?? 0n) > 0n ? ' · Liquidity' : ''}{position.book.length > 0 || position.bookTruncated || !!position.orders?.length || position.ordersTruncated ? ' · Limit positions' : ''}</span></div></a>
			<dl className="live-holding-shares"><Metric label="YES in wallet" value={amount(position.walletYes)} /><Metric label="NO in wallet" value={amount(position.walletNo)} /></dl>
			<div className="record-net"><strong>{amount(value.estimated, 'GNOT')}</strong><span>{value.estimated === null ? 'Value unavailable' : 'Estimated position value'}</span>{position.cooldownRemaining > 0n && <span className="live-holding-lock"><LockKeyhole size={12} />Vault locked</span>}</div>
			<div className="live-holding-actions">{market.open && sellSide && <a className="plain-btn" href={`${href}&action=sell&outcome=${sellSide}`}>{market.bootstrapped === false ? 'Limit sell' : 'Sell'} {sellSide.toUpperCase()}<ArrowRight size={14} /></a>}<button className="plain-btn" aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded(value => !value)} aria-label={`Manage positions in ${marketQuestion(desk.manifest, market)}`}>Manage<ChevronDown size={15} className={expanded ? 'live-chevron-open' : ''} /></button></div>
		</div>
		<div className="live-holding-detail" id={id} hidden={!expanded}>{expanded && <><PositionPanel desk={desk} market={market} position={position} /><PerformanceDisclosure desk={desk} marketId={market.id} /></>}</div>
	</article>;
}

function PerformanceDisclosure({ desk, marketId }: { desk: LiveDesk; marketId?: string }) {
	const [open, setOpen] = useState(false);
	return <details className="live-portfolio-performance" onToggle={event => setOpen(event.currentTarget.open)}><summary><span>Cost basis and performance</span><ChevronDown size={16} /></summary>{open && <PositionPerformance desk={desk} marketId={marketId} />}</details>;
}
