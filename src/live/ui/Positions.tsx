import { useEffect, useRef, useState } from 'react';
import { ArrowRight, BriefcaseBusiness } from 'lucide-react';
import { parseUnits } from '../core/amounts';
import type { MsgCall } from '../core/messages';
import * as actions from '../data/actions';
import { outcomeValues } from '../data/pricing';
import type { BookPosition, LiveMarket, LivePosition, PortfolioEntry } from '../data/types';
import type { LiveDesk } from './useLive';
import { amount, Busy, Empty, errorText, Metric, Notice, Panel, timestamp } from './primitives';

export function PositionPanel({ desk, market, position }: { desk: LiveDesk; market: LiveMarket; position: LivePosition }) {
	const [tab, setTab] = useState<'wallet' | 'vault' | 'orders' | 'lifecycle'>('wallet');
	const [action, setAction] = useState('deposit-yes');
	const [size, setSize] = useState('');
	const [error, setError] = useState('');
	const ctx = desk.manifest && desk.account ? { manifest: desk.manifest, account: desk.account } : null;
	const enabled = !!ctx && desk.readiness?.canSign && !desk.busy;
	const locked = position.cooldownRemaining > 0n;
	function review(label: string, message: MsgCall, summary: Array<{ label: string; value: string }>, notice?: string, deadline?: bigint) {
		if (!ctx) return;
		desk.openReview({ label, account: ctx.account, market, messages: [message], summary, notice, deadline });
	}
	function run(fn: () => void) { setError(''); try { fn(); } catch (e) { setError(errorText(e)); } }
	function vaultAction() {
		if (!ctx) return;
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
		const input = parseUnits(size || '0');
		if (kind === 'split') review('Split complete set', actions.split(ctx, { marketId: market.id, amount: input }), [{ label: 'Collateral', value: amount(input, 'GNOT') }, { label: 'Receive in wallet', value: `${amount(input)} YES + ${amount(input)} NO` }], 'Both sides stay in your wallet. This action creates no vault deposit.');
		if (kind === 'merge') {
			if (market.resolved) throw new Error('Resolved markets use winning-share redemption instead of merging.');
			const paired = position.walletYes < position.walletNo ? position.walletYes : position.walletNo;
			if (input <= 0n || input > paired) throw new Error('Choose an amount within your paired YES and NO wallet balance.');
			review('Merge complete sets', actions.merge(ctx, { marketId: market.id, amount: input }), [{ label: 'Maximum pairs to merge', value: amount(input) }, { label: 'Expected gross collateral', value: amount(input, 'GNOT') }], 'The contract bounds the merge by the actual paired wallet inventory at execution.');
		}
		if (kind === 'redeem') review('Redeem winning shares', actions.redeem(ctx, { marketId: market.id }), [{ label: 'Winning side', value: market.outcome ? 'YES' : 'NO' }, { label: 'Winning wallet shares', value: amount(market.outcome ? position.walletYes : position.walletNo) }, { label: 'Settlement fee', value: `${market.resolverFeeBps} bps` }]);
		if (kind === 'budget') review('Settle rebalance budget', actions.settleBudget(ctx, { marketId: market.id }), [{ label: 'Market', value: market.title }], 'This permissionless maintenance action settles the closed market’s rebalance budget. It does not choose the winning outcome.');
		if (kind === 'finalize') review('Finalize resolved market', actions.finalizeMarket(ctx, { marketId: market.id }), [{ label: 'Resolved outcome', value: market.outcome ? 'YES' : 'NO' }], 'This settles protocol treasury inventory. Your shares and vault claims remain subject to their own claim and cooldown rules.');
		if (kind === 'fund') review('Fund vault incentives', actions.fundIncentives(ctx, { marketId: market.id, amount: input }), [{ label: 'Contribution', value: amount(input, 'GNOT') }], 'This funds rewards for eligible vault participation. It is not a personal deposit or a promise of repayment.');
	}
	return <Panel><div className="live-tabs" role="tablist" aria-label={'Position in ' + market.title}>
		{(['wallet', 'vault', 'orders', 'lifecycle'] as const).map(value => <button role="tab" aria-selected={tab === value} key={value} onClick={() => setTab(value)}>{value === 'wallet' ? 'Wallet' : value === 'vault' ? 'Vault' : value === 'orders' ? 'Limit positions' : 'Lifecycle'}</button>)}
	</div><div className="live-pad live-stack" role="tabpanel">
		{tab === 'wallet' && <><dl className="live-metrics"><Metric label="YES in wallet" value={amount(position.walletYes)} /><Metric label="NO in wallet" value={amount(position.walletNo)} /></dl><p className="live-help">One displayed winning share has a gross redemption value of 1 GNOT. Cost basis and P&amp;L are unavailable without complete acquisition history.</p>{market.resolved && <button className="live-btn primary" disabled={!enabled || (market.outcome ? position.walletYes : position.walletNo) === 0n} onClick={() => run(() => lifecycleAction('redeem'))}>Redeem winning shares<ArrowRight size={15} /></button>}</>}
		{tab === 'vault' && <><dl className="live-metrics"><Metric label="YES inventory" value={amount(position.vaultYes)} /><Metric label="NO inventory" value={amount(position.vaultNo)} /><Metric label="Claimable proceeds and rewards" value={amount(position.claimable, 'GNOT')} detail="Combined across both sides. A reliable category breakdown is not exposed." /><Metric label="Withdrawal and claim unlock" value={locked ? timestamp(position.unlockAt) : 'Unlocked'} /></dl>
			{position.hasUnrealizedReward && <Notice>Reward rights remain on this position, even if its current inventory is zero.</Notice>}
			<button className="live-btn primary" disabled={!enabled || locked || (position.claimable === 0n && !position.hasUnrealizedReward)} onClick={() => run(() => { if (ctx) review('Claim proceeds and rewards', actions.claimVault(ctx, { marketId: market.id }), [{ label: 'Currently claimable', value: amount(position.claimable, 'GNOT') }, { label: 'Recipient', value: ctx.account }]); })}>Claim proceeds and rewards</button>
			{((position.hasYesDeposit && position.vaultYes === 0n) || (position.hasNoDeposit && position.vaultNo === 0n)) && <div className="live-actions">{([true, false] as const).filter(isYes => isYes ? position.hasYesDeposit && position.vaultYes === 0n : position.hasNoDeposit && position.vaultNo === 0n).map(isYes => <button key={String(isYes)} className="live-btn small" disabled={!enabled || locked} onClick={() => run(() => { if (!ctx) return; const deadline = BigInt(Math.floor(Date.now() / 1000) + 120); review(`Close depleted ${isYes ? 'YES' : 'NO'} vault deposit`, actions.withdrawVault(ctx, { marketId: market.id, isYes, amount: 1n, deadline }), [{ label: 'Inventory', value: '0 shares' }], 'A one-raw-unit withdrawal cap lets the contract settle a depleted deposit and retire it when no claim or reward rights remain. Any remaining rights stay available through the combined claim action.', deadline); })}>Close depleted {isYes ? 'YES' : 'NO'} deposit</button>)}</div>}

			<div className="live-separator" /><div className="live-field-pair"><label className="live-field">Vault action<select value={action} onChange={e => setAction(e.target.value)}><option value="deposit-yes">Deposit YES</option><option value="deposit-no">Deposit NO</option><option value="withdraw-yes">Withdraw YES</option><option value="withdraw-no">Withdraw NO</option></select></label><label className="live-field">Shares<input inputMode="decimal" value={size} placeholder="0.00" onChange={e => setSize(e.target.value)} /></label></div><button className="live-btn" disabled={!enabled || !size || (action.startsWith('deposit') ? !market.open : locked)} onClick={() => run(vaultAction)}>Review vault action</button>
			<table className="live-table"><caption className="sr-only">Current outcome-dependent portfolio assets</caption><thead><tr><th>Outcome</th><th>Estimated assets after settlement fee</th></tr></thead><tbody>{outcomeValues(position, market).map(row => <tr key={row.outcome}><td>{row.outcome.toUpperCase()} wins</td><td>{amount(row.estimatedTotal, 'GNOT')}</td></tr>)}</tbody></table><p className="live-help">These values include current wallet shares, vault inventory and claimable collateral. Future inventory sales, maker positions, gas and storage charges can change the result. Sale proceeds include the value of your opposite-side asset.</p>
		</>}
		{tab === 'orders' && <>{position.bookTruncated && <Notice>The account’s pooled position list reached its query limit. This view is incomplete; use independent CLI queries for additional positions.</Notice>}{position.book.length ? position.book.map(order => <BookOrder key={order.poolId} desk={desk} market={market} order={order} />) : <p className="live-help">No pooled maker positions were found for this market.</p>}</>}
		{tab === 'lifecycle' && <><p className="live-help">Split or merge complete sets, redeem settled wallet shares, or run market maintenance. Market resolution follows the configured resolver.</p><label className="live-field">Amount · shares or GNOT<input inputMode="decimal" placeholder="0.00" value={size} onChange={e => setSize(e.target.value)} /></label><div className="live-actions"><button className="live-btn small" disabled={!enabled || !market.open || !size} onClick={() => run(() => lifecycleAction('split'))}>Split complete set</button><button className="live-btn small" disabled={!enabled || market.resolved || !size || position.walletYes === 0n || position.walletNo === 0n} onClick={() => run(() => lifecycleAction('merge'))}>Merge pairs</button><button className="live-btn small" disabled={!enabled || !market.resolved || (market.outcome ? position.walletYes : position.walletNo) === 0n} onClick={() => run(() => lifecycleAction('redeem'))}>Redeem winnings</button></div><details className="live-help"><summary>Incentives and market maintenance</summary><div className="live-actions" style={{ marginTop: 14 }}><button className="live-btn small" disabled={!enabled || !market.open || !size} onClick={() => run(() => lifecycleAction('fund'))}>Fund incentives</button><button className="live-btn small" disabled={!enabled || market.open} onClick={() => run(() => lifecycleAction('budget'))}>Settle rebalance budget</button><button className="live-btn small" disabled={!enabled || !market.resolved} onClick={() => run(() => lifecycleAction('finalize'))}>Finalize market</button></div></details></>}
		{error && <Notice error>{error}</Notice>}
	</div></Panel>;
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
	return <div className="live-panel live-pad live-stack"><div className="live-price-line"><strong>{side} {order.isBid ? 'bid' : 'ask'}</strong><span>{(order.priceBps / 10000).toFixed(4)} GNOT</span></div><dl className="live-metrics"><Metric label="Remaining escrow" value={amount(order.remaining, order.isBid ? 'GNOT' : side)} /><Metric label="Claimable fills" value={amount(order.claimable, order.isBid ? side : 'GNOT')} /></dl><div className="live-actions"><button className="live-btn small" disabled={disabled || order.claimable === 0n} onClick={() => act('claim')}>Claim fills</button><button className="live-btn small" disabled={disabled || order.remaining === 0n} onClick={() => act('withdraw')}>Withdraw remaining</button>{order.remaining === 0n && <button className="live-btn small" disabled={disabled} onClick={() => act('exit')}>Close depleted position</button>}</div>{order.remaining > 0n && <details className="live-help"><summary>Move to another price level</summary><label className="live-field" style={{ marginBlock: 12 }}>New price · GNOT/share<input inputMode="decimal" value={price} onChange={e => setPrice(e.target.value)} /></label><button className="live-btn small" disabled={disabled || !price} onClick={() => act('migrate')}>Review move</button></details>}{error && <Notice error>{error}</Notice>}</div>;
}

export function Portfolio({ desk }: { desk: LiveDesk }) {
	const [positions, setPositions] = useState<PortfolioEntry[]>([]);
	const [next, setNext] = useState<number | null>(null);
	const [scanned, setScanned] = useState(0);
	const [total, setTotal] = useState(0);
	const [bookTruncated, setBookTruncated] = useState(false);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState('');
	const version = useRef(0);
	async function load(start: number) {
		if (!desk.api || !desk.account) return;
		const epoch = ++version.current;
		setLoading(true); setError('');
		try {
			const page = await desk.api.portfolio(desk.account, start, 20);
			if (epoch !== version.current) return;
			setPositions(prior => start ? [...prior, ...page.positions] : page.positions);
			setBookTruncated(prior => start ? prior || page.bookTruncated : page.bookTruncated);
			setNext(page.nextOffset); setScanned(start + page.scannedMarkets); setTotal(page.totalMarkets);
		} catch (e) { if (epoch === version.current) setError(errorText(e)); }
		finally { if (epoch === version.current) setLoading(false); }
	}
	useEffect(() => { setPositions([]); setNext(null); setScanned(0); setBookTruncated(false); if (desk.account) void load(0); return () => { version.current++; }; }, [desk.api, desk.account, desk.revision]);
	if (!desk.account) return <Panel><Empty title="Your on-chain portfolio" icon={<BriefcaseBusiness size={29} />}><p>Connect Adena to read your wallet shares, vault inventory, pooled orders and claims.</p><button className="live-btn primary" onClick={() => void desk.connect()}>Connect Adena</button></Empty></Panel>;
	return <div className="live-stack"><Panel><div className="live-pad"><dl className="live-metrics"><Metric label="Available wallet collateral" value={amount(desk.balance, 'GNOT')} /><Metric label="Portfolio discovery" value={`${scanned} / ${total} markets`} detail="Ordinary token holders are discovered by querying each market." /></dl></div></Panel>{error && <Notice error>{error}</Notice>}{bookTruncated && <Notice>The account has more pooled maker positions than this bounded view returns. Portfolio discovery is incomplete even after all markets are scanned; verify additional positions independently.</Notice>}{positions.map(({ market, position }) => <section key={market.id}><div className="live-portfolio-title"><h3>{market.title}</h3><a href={'/app/live/market/?id=' + encodeURIComponent(market.id)}>Open market →</a></div><PositionPanel desk={desk} market={market} position={position} /></section>)}{loading && <Busy />}{!loading && !positions.length && !error && <Panel><Empty title="No positions in the markets checked"><p>Wallet shares, vault deposits and pooled maker positions will appear here after execution and refresh.</p></Empty></Panel>}{next !== null && <button className="live-btn" disabled={loading} onClick={() => void load(next)}>Check the next markets</button>}</div>;
}
