import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Download, History, RefreshCw } from 'lucide-react';
import { HistoryClient } from '../history/client';
import type { HistoricalPricePoint, HistoryAccount, HistoryCoverage, HistoryMarket, HistoryPosition, HistoryTransaction } from '../history/types';
import { formatBps, formatRatio } from '../data/pricing';
import type { LiveDesk } from './useLive';
import { amount, Busy, errorText, External, Metric, Notice, Panel, short } from './primitives';

function useHistoryClient(desk: LiveDesk) {
	return useMemo(() => desk.manifest?.historyUrl ? new HistoryClient(desk.manifest, desk.manifest.historyUrl) : null, [desk.manifest]);
}
function exact(raw: string | null | undefined, suffix = 'GNOT') { return amount(raw == null ? null : BigInt(raw), suffix); }
function date(value: string) { return new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }); }
function exportJSON(name: string, value: unknown) {
	const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }));
	const link = document.createElement('a'); link.href = url; link.download = name; link.click();
	setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
function Coverage({ coverage }: { coverage: HistoryCoverage }) {
	return <div className="live-stack"><p className="live-help">Indexed through block {coverage.throughHeight} of {coverage.chainHeight} · updated {date(coverage.updatedAt)}. Current balances come directly from the node.</p>
		{(!coverage.continuous || !coverage.caughtUp) && <Notice>{!coverage.continuous ? 'Some blocks are missing from this history. Affected acquisition costs and performance remain unavailable.' : 'The history service is still catching up. Recent transactions may appear after the next refresh.'}{coverage.gaps.length > 0 && <details><summary>Missing history</summary><ul>{coverage.gaps.map((gap, i) => <li key={i}>{gap}</li>)}</ul></details>}</Notice>}
	</div>;
}
function Unavailable() { return <p className="live-help">Historical transactions and performance are unavailable for this deployment. Current wallet shares, vault assets and maker positions remain readable from the chain.</p>; }

/** Includes all indexed transactions, regardless of the browser or wallet that submitted them. */
export function AccountHistory({ desk }: { desk: LiveDesk }) {
	const client = useHistoryClient(desk);
	const [page, setPage] = useState<HistoryAccount | null>(null);
	const [transactions, setTransactions] = useState<HistoryTransaction[]>([]);
	const [loading, setLoading] = useState(false), [error, setError] = useState('');
	const request = useRef(0);
	async function load(cursor?: string) {
		if (!client || !desk.account) return;
		const epoch = ++request.current; setLoading(true); setError('');
		try {
			const next = await client.account(desk.account, { cursor, limit: 25 });
			if (epoch !== request.current) return;
			setPage(next); setTransactions(prior => cursor ? [...new Map([...prior, ...next.transactions].map(tx => [tx.hash, tx])).values()] : next.transactions);
		} catch (reason) { if (epoch === request.current) setError(errorText(reason)); }
		finally { if (epoch === request.current) setLoading(false); }
	}
	useEffect(() => { setPage(null); setTransactions([]); setError(''); if (client && desk.account) void load(); return () => { request.current++; }; }, [client, desk.account, desk.revision]);
	return <Panel title="Account history" eyebrow="Included on chain"><div className="live-pad live-stack">
		{!client ? <Unavailable /> : !desk.account ? <p className="live-help">Connect Adena to read this account’s indexed transactions, including transactions sent elsewhere.</p> : <>
			{page && <><Coverage coverage={page.coverage} /><dl className="live-metrics"><Metric label="Paid transaction fees" value={exact(page.totals.gasFeeRaw)} /><Metric label="Storage charged" value={exact(page.totals.storageDepositRaw)} /><Metric label="Storage refunded" value={exact(page.totals.storageRefundRaw)} /></dl>{!page.totals.feeHistoryComplete && <Notice>The recorded chain-cost totals cover the available history and may be incomplete.</Notice>}</>}
			{transactions.map(tx => <TransactionRow key={tx.hash} transaction={tx} desk={desk} />)}
			{page && !transactions.length && !loading && <p className="live-help">No transactions for this account in the indexed blocks.</p>}
			{error && <Notice error>{error}</Notice>}{loading && <Busy>Reading indexed transactions…</Busy>}
			<div className="live-actions"><button className="live-btn small" disabled={loading} onClick={() => void load()}><RefreshCw size={14} />Refresh history</button>{page?.nextCursor && <button className="live-btn small" disabled={loading} onClick={() => void load(page.nextCursor!)}>Load older transactions</button>}{transactions.length > 0 && <button className="live-btn small" onClick={() => exportJSON(`gaze-history-${desk.account}.json`, { identity: page?.identity, coverage: page?.coverage, account: desk.account, transactions, totals: page?.totals, nextCursor: page?.nextCursor })}><Download size={14} />Export loaded history</button>}</div>
		</>}
	</div></Panel>;
}

function TransactionRow({ transaction: tx, desk }: { transaction: HistoryTransaction; desk: LiveDesk }) {
	const names = [...new Set(tx.calls.map(call => call.functionName ?? call.type))];
	return <article className="live-history-row"><div className="live-history-row-heading"><div><strong>{names.join(' · ') || 'Chain transaction'}</strong><p className="live-help">{date(tx.timestamp)} · block {tx.height}</p></div><span className={'live-pill ' + (tx.success ? 'active' : '')}>{tx.success ? 'Executed' : 'Failed'}</span></div>
		<details><summary><span className="live-code">{short(tx.hash, 10)}</span> · transaction details</summary><div className="live-stack">
			<dl className="live-definition"><div><dt>Hash</dt><dd className="live-code">{tx.hash}</dd></div><div><dt>Transaction fee</dt><dd>{exact(tx.gasFeeRaw)}</dd></div><div><dt>Storage charge / refund</dt><dd>{exact(tx.storageDepositRaw)} / {exact(tx.storageRefundRaw)}</dd></div><div><dt>Signing accounts</dt><dd className="live-code">{tx.callers.join(', ') || 'Unavailable'}</dd></div></dl>
			{tx.error && <Notice error>{tx.error}</Notice>}{tx.marketIds.length > 0 && <div className="live-actions">{tx.marketIds.map(id => <a key={id} className="live-link" href={'/app/live/market/?id=' + id}>Market {short(id, 6)}</a>)}</div>}
			<div className="live-actions"><button className="live-btn small" onClick={() => exportJSON(`gaze-included-${tx.hash}.json`, tx)}><Download size={14} />Export included transaction</button>{desk.manifest?.explorerTxUrl && <External href={desk.manifest.explorerTxUrl.replace('{hash}', tx.hash)}>View transaction</External>}</div>
		</div></details>
	</article>;
}

/** Accounting is an explicit method over complete history, rather than a chain balance field. */
export function PositionPerformance({ desk, marketId }: { desk: LiveDesk; marketId?: string }) {
	const client = useHistoryClient(desk);
	const [page, setPage] = useState<HistoryAccount | null>(null);
	const [positions, setPositions] = useState<HistoryPosition[]>([]);
	const [loading, setLoading] = useState(false), [error, setError] = useState('');
	const request = useRef(0);
	async function load(positionsCursor?: string) {
		if (!client || !desk.account) return;
		const epoch = ++request.current; setLoading(true); setError('');
		try {
			const next = await client.account(desk.account, { marketId, positionsCursor, limit: marketId ? 1 : 25 });
			if (epoch !== request.current) return;
			setPage(next); setPositions(prior => positionsCursor ? [...new Map([...prior, ...next.positions].map(p => [p.marketId, p])).values()] : next.positions);
		} catch (reason) { if (epoch === request.current) setError(errorText(reason)); }
		finally { if (epoch === request.current) setLoading(false); }
	}
	useEffect(() => { setPage(null); setPositions([]); setError(''); if (client && desk.account) void load(); return () => { request.current++; }; }, [client, desk.account, marketId, desk.revision]);
	return <Panel title={marketId ? 'Position performance' : 'Cost basis and performance'} eyebrow="Historical accounting"><div className="live-pad live-stack">
		{!client ? <Unavailable /> : !desk.account ? <p className="live-help">Connect Adena to view acquisition costs and profit or loss from indexed history.</p> : <>
			{page && <Coverage coverage={page.coverage} />}
			{positions.map(position => <PerformanceRow key={position.marketId} desk={desk} position={position} showMarket={!marketId} />)}
			{page && !positions.length && !loading && <p className="live-help">No position accounting is available in the indexed blocks.</p>}
			{loading && <Busy>Calculating from indexed history…</Busy>}{error && <Notice error>{error}</Notice>}
			<div className="live-actions"><button className="live-btn small" disabled={loading} onClick={() => void load()}><RefreshCw size={14} />Refresh performance</button>{page?.positionsNextCursor && <button className="live-btn small" disabled={loading} onClick={() => void load(page.positionsNextCursor!)}>Load more positions</button>}</div>
			<details className="live-help"><summary>How these amounts are calculated</summary><p>Acquisition costs use a weighted average for each block, in exact raw units. Moving shares between your wallet, vault and limit positions preserves their cost. A complete set allocates its collateral cost equally to YES and NO, conserving any rounding remainder.</p><p>Realized trading profit excludes reward income and chain costs. Unrealized profit uses committed AMM spot prices, or gross winning redemption after resolution. These estimates exclude execution impact and future settlement or chain fees. Missing opening history, unsupported actions or ambiguous cost allocation leave the affected amount unavailable.</p></details>
		</>}
	</div></Panel>;
}
function PerformanceRow({ desk, position: p, showMarket }: { desk: LiveDesk; position: HistoryPosition; showMarket: boolean }) {
	return <article className="live-performance-row live-stack">
		{showMarket && <MarketLink desk={desk} id={p.marketId} />}
		<p className="live-help">Accounting at block {p.asOfHeight} · wallet, vault and maker inventory combined.</p>
		<dl className="live-metrics"><Metric label="Remaining share cost" value={exact(p.remainingCostBasisRaw)} detail={p.basisKnown ? 'Allocated acquisition cost of held shares.' : 'Acquisition history is incomplete or ambiguous.'} /><Metric label="Realized trading P&L" value={exact(p.realizedPnlRaw)} /><Metric label="Unrealized trading P&L" value={exact(p.unrealizedPnlRaw)} detail="Estimated at pool spot, or gross settlement value after resolution." /><Metric label="Reward income" value={exact(p.rewardsEarnedRaw)} /><Metric label="Estimated position value" value={exact(p.markedPositionValueRaw)} detail="Shares plus claimable collateral and unspent bid escrow; excludes wallet GNOT." /></dl>
		{p.reasons.length > 0 && <Notice><strong>Accounting limitations</strong><ul>{p.reasons.map((reason, i) => <li key={i}>{reason.replaceAll('_', ' ')}</li>)}</ul></Notice>}
		<details className="live-help"><summary>Cost allocation and chain charges</summary><dl className="live-definition"><div><dt>YES / NO cost basis</dt><dd>{exact(p.yesCostBasisRaw)} / {exact(p.noCostBasisRaw)}</dd></div><div><dt>Transaction fees</dt><dd>{exact(p.gasFeeRaw)}</dd></div><div><dt>Storage charged / refunded</dt><dd>{exact(p.storageDepositRaw)} / {exact(p.storageRefundRaw)}</dd></div></dl>{!p.chainCostAttributionComplete && <p>Some chain costs belong to transactions spanning multiple markets. The market allocation is incomplete; account-wide costs are available in Activity.</p>}{p.accountingNotes.length > 0 && <ul>{p.accountingNotes.map((note, i) => <li key={i}>{note}</li>)}</ul>}</details>
	</article>;
}
function MarketLink({ desk, id }: { desk: LiveDesk; id: string }) {
	const [title, setTitle] = useState('Market ' + short(id, 7));
	useEffect(() => { let valid = true; void desk.api?.market(id).then(market => { if (valid) setTitle(market.title); }).catch(() => undefined); return () => { valid = false; }; }, [desk.api, id]);
	return <a className="live-link" href={'/app/live/market/?id=' + id}>{title}</a>;
}

export function MarketHistory({ desk, marketId }: { desk: LiveDesk; marketId: string }) {
	const client = useHistoryClient(desk);
	const [page, setPage] = useState<HistoryMarket | null>(null);
	const [points, setPoints] = useState<HistoryMarket['points']>([]), [trades, setTrades] = useState<HistoryMarket['trades']>([]);
	const [pointsNext, setPointsNext] = useState<string | null>(null), [tradesNext, setTradesNext] = useState<string | null>(null);
	const [loading, setLoading] = useState(false), [error, setError] = useState('');
	const request = useRef(0);
	async function load(kind: 'refresh' | 'prices' | 'trades' = 'refresh', cursor?: string) {
		if (!client) return;
		const epoch = ++request.current; setLoading(true); setError('');
		try {
			const next = await client.market(marketId, { cursor: kind === 'prices' ? cursor : undefined, tradesCursor: kind === 'trades' ? cursor : undefined, limit: 100 });
			if (epoch !== request.current) return;
			setPage(next);
			if (kind !== 'trades') {
				setPoints(prior => [...new Map([...(kind === 'prices' ? prior : []), ...next.points].map(p => [p.height, p])).values()].sort((a, b) => BigInt(a.height) < BigInt(b.height) ? -1 : 1));
				setPointsNext(next.nextCursor);
			}
			if (kind !== 'prices') {
				setTrades(prior => [...new Map([...(kind === 'trades' ? prior : []), ...next.trades].map(t => [`${t.hash}:${t.receiptIndex}`, t])).values()]);
				setTradesNext(next.tradesNextCursor);
			}
		} catch (reason) { if (epoch === request.current) setError(errorText(reason)); }
		finally { if (epoch === request.current) setLoading(false); }
	}
	useEffect(() => { setPage(null); setPoints([]); setTrades([]); setPointsNext(null); setTradesNext(null); setError(''); if (client) void load(); return () => { request.current++; }; }, [client, marketId, desk.revision]);
	return <Panel title="Market history" eyebrow="Committed prices and executed trades"><div className="live-pad live-stack">
		{!client ? <Unavailable /> : <>
			{page && <Coverage coverage={page.coverage} />}
			{points.length > 0 ? <PriceHistory points={points} continuous={page?.coverage.continuous ?? false} /> : page && !loading ? <p className="live-help">No price observations have been indexed for this market.</p> : null}
			{trades.length > 0 && <div className="live-table-wrap"><table className="live-table"><caption>Actual routed fills</caption><thead><tr><th>Time / block</th><th>Action</th><th>Collateral</th><th>Selected shares</th><th>Average execution price</th></tr></thead><tbody>{trades.map((trade, i) => <tr key={trade.hash + ':' + i}><td><span title={trade.hash}>{date(trade.timestamp)}</span><small>Block {trade.height}</small></td><td>{trade.action === 'mint-vault' ? 'Buy + vault' : trade.action === 'sell' ? 'Sell' : 'Buy'} {trade.outcome.toUpperCase()}</td><td>{exact(trade.collateralRaw)}</td><td>{exact(trade.sharesRaw, trade.outcome.toUpperCase())}{BigInt(trade.oppositeVaultSharesRaw) > 0n && <small>+ {exact(trade.oppositeVaultSharesRaw, trade.outcome === 'yes' ? 'NO in vault' : 'YES in vault')}</small>}</td><td>{trade.priceKind === 'combined-input-ratio' ? 'Combined position' : `${formatRatio(BigInt(trade.averagePriceNumerator), BigInt(trade.averagePriceDenominator), 6)} GNOT`}</td></tr>)}</tbody></table><p className="live-help">These are executed receipt amounts. Selected shares are acquired on buys and consumed on sales. Buy + vault also creates opposite-side ownership, so one directional acquisition price is not assigned to the combined input.</p></div>}
			{error && <Notice error>{error}</Notice>}{loading && <Busy>Reading market history…</Busy>}
			<div className="live-actions"><button className="live-btn small" disabled={loading} onClick={() => void load()}><RefreshCw size={14} />Refresh history</button>{pointsNext && <button className="live-btn small" disabled={loading} onClick={() => void load('prices', pointsNext)}><History size={14} />Load older observations</button>}{tradesNext && <button className="live-btn small" disabled={loading} onClick={() => void load('trades', tradesNext)}>Load older fills</button>}</div>
		</>}
	</div></Panel>;
}

function PriceHistory({ points, continuous }: { points: HistoricalPricePoint[]; continuous: boolean }) {
	const id = useId(), [selection, setSelection] = useState(points.length - 1);
	useEffect(() => setSelection(points.length - 1), [points]);
	const selected = points[Math.min(selection, points.length - 1)]!;
	const start = BigInt(points[0]!.height), end = BigInt(points[points.length - 1]!.height), span = end - start || 1n;
	const x = (p: HistoricalPricePoint) => 48 + Number((BigInt(p.height) - start) * 628_000n / span) / 1_000;
	const y = (bps: number) => 20 + (10_000 - bps) / 10_000 * 180;
	let path = '', previous: HistoricalPricePoint | null = null;
	for (const point of points) {
		if (point.spotYesBps === null) { previous = null; continue; }
		path += previous && continuous ? ` H ${x(point)} V ${y(point.spotYesBps)}` : ` M ${x(point)} ${y(point.spotYesBps)}`;
		previous = point;
	}
	return <div className="live-price-history live-stack"><div className="live-price-line"><strong>AMM YES spot</strong><span>{selected.spotYesBps === null ? 'Unavailable' : formatBps(selected.spotYesBps)}</span></div>
		<svg viewBox="0 0 720 230" role="img" aria-labelledby={id + '-title'}><title id={id + '-title'}>Committed AMM YES spot from block {start.toString()} to {end.toString()}. Select a block below for exact values.</title>
			{[0, 5_000, 10_000].map(bps => <g key={bps}><line x1="48" x2="676" y1={y(bps)} y2={y(bps)} stroke="currentColor" opacity="0.12" /><text x="0" y={y(bps) + 4} fill="currentColor" fontSize="12">{bps / 100}%</text></g>)}
			<path d={path} fill="none" stroke="var(--yes)" strokeWidth="2.5" />
			{points.map((point, i) => point.spotYesBps === null ? null : <circle key={point.height} cx={x(point)} cy={y(point.spotYesBps)} r={point === selected ? 5 : 2.5} fill="var(--yes)" onMouseEnter={() => setSelection(i)} onClick={() => setSelection(i)}><title>Block {point.height}: {formatBps(point.spotYesBps)}</title></circle>)}
			<text x="48" y="225" fill="currentColor" fontSize="12">Block {start.toString()}</text><text x="676" y="225" textAnchor="end" fill="currentColor" fontSize="12">Block {end.toString()}</text>
		</svg>
		<label className="live-field" htmlFor={id}>Select historical block<input id={id} type="range" min={0} max={points.length - 1} value={Math.min(selection, points.length - 1)} onChange={event => setSelection(Number(event.target.value))} aria-valuetext={`Block ${selected.height}, ${selected.spotYesBps === null ? 'spot unavailable' : formatBps(selected.spotYesBps)}`} /></label>
		<output htmlFor={id} className="live-help">Block {selected.height} · {date(selected.timestamp)} · YES reserve {exact(selected.reserveYesRaw, 'shares')} · NO reserve {exact(selected.reserveNoRaw, 'shares')}{selected.resolved ? ` · resolved ${selected.outcome ? 'YES' : 'NO'}` : ''}.</output>
		<p className="live-help">Each point comes from committed pool state. The line holds that spot until the next observation; no candles or intermediate trades are inferred.{!continuous ? ' Missing history is shown as separate points.' : ''} Your order’s average execution price can differ from the pool spot.</p>
	</div>;
}
