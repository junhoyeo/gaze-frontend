import { marketQuestion } from './MarketPresentation';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown, Download, History, RefreshCw } from 'lucide-react';
import { liveHref } from '../../app/networks';
import { ProbabilityChart } from '../../app/ProbabilityChart';
import { ranges, type Range } from '../../app/market';
import './history.css';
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
			{tx.error && <Notice error>{tx.error}</Notice>}{tx.marketIds.length > 0 && <div className="live-actions">{tx.marketIds.map(id => <a key={id} className="live-link" href={liveHref('/app/live/market/?id=' + encodeURIComponent(id))}>Market {short(id, 6)}</a>)}</div>}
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
	useEffect(() => { let valid = true; void desk.api?.market(id).then(market => { if (valid) setTitle(marketQuestion(desk.manifest, market)); }).catch(() => undefined); return () => { valid = false; }; }, [desk.api, desk.manifest, id]);
	return <a className="live-link" href={liveHref('/app/live/market/?id=' + encodeURIComponent(id))}>{title}</a>;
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
	return <section className="live-market-history" aria-label="Market history">
		<h2 className="sr-only">Market history</h2>
		{!client ? <p className="live-help">Price history is unavailable on this network.</p> : <>
			{points.length > 0 ? <PriceHistory points={points} continuous={page?.coverage.continuous ?? false} coverage={page?.coverage} /> : page && !loading ? <div className="live-history-empty"><History size={25} /><h3>No recorded prices yet</h3><p>Price observations will appear here as this market is indexed.</p></div> : null}
			{page && (!page.coverage.continuous || !page.coverage.caughtUp) && <Notice>{!page.coverage.continuous ? 'Some price history is missing. Observations are shown separately across the gaps.' : 'History is catching up. The latest market state may be newer than this chart.'}</Notice>}
			{error && <Notice error>{error}</Notice>}{loading && <Busy>Reading market history…</Busy>}
			<div className="live-history-actions"><span className="live-help">Pool spot · your fill price may differ</span><div className="live-actions"><button className="plain-btn" disabled={loading} onClick={() => void load()}><RefreshCw size={14} />Refresh history</button>{pointsNext && <button className="plain-btn" disabled={loading} onClick={() => void load('prices', pointsNext)}><History size={14} />Load older observations</button>}</div></div>
			{(trades.length > 0 || tradesNext) && <details className="live-history-details live-executed-fills"><summary><span>Executed trades <span className="live-history-count">{trades.length}</span></span><ChevronDown size={17} /></summary><div className="live-history-detail-body">
				<div className="live-table-wrap"><table className="live-table"><caption className="sr-only">Actual routed fills</caption><thead><tr><th>Time / block</th><th>Action</th><th>Collateral</th><th>Selected shares</th><th>Average execution price</th></tr></thead><tbody>{trades.map((trade, i) => <tr key={trade.hash + ':' + i}><td><span title={trade.hash}>{date(trade.timestamp)}</span><small>Block {trade.height}</small></td><td>{trade.action === 'mint-vault' ? 'Buy + vault' : trade.action === 'sell' ? 'Sell' : 'Buy'} {trade.outcome.toUpperCase()}</td><td>{exact(trade.collateralRaw)}</td><td>{exact(trade.sharesRaw, trade.outcome.toUpperCase())}{BigInt(trade.oppositeVaultSharesRaw) > 0n && <small>+ {exact(trade.oppositeVaultSharesRaw, trade.outcome === 'yes' ? 'NO in vault' : 'YES in vault')}</small>}</td><td>{trade.priceKind === 'combined-input-ratio' ? 'Combined position' : `${formatRatio(BigInt(trade.averagePriceNumerator), BigInt(trade.averagePriceDenominator), 6)} GNOT`}</td></tr>)}</tbody></table></div>
				<p className="live-help">These are executed receipt amounts. Selected shares are acquired on buys and consumed on sales. Buy + vault also creates opposite-side ownership, so one directional acquisition price is not assigned to the combined input.</p>
				{tradesNext && <button className="plain-btn" disabled={loading} onClick={() => void load('trades', tradesNext)}>Load older fills</button>}
			</div></details>}
		</>}
	</section>;
}

const historyDuration: Record<Range, number> = { '1D': 86_400_000, '1W': 7 * 86_400_000, '1M': 30 * 86_400_000, ALL: Infinity };

function PriceHistory({ points, continuous, coverage }: { points: HistoricalPricePoint[]; continuous: boolean; coverage?: HistoryCoverage }) {
	const id = useId();
	const [range, setRange] = useState<Range>('ALL');
	const visible = useMemo(() => {
		const cutoff = Date.now() - historyDuration[range];
		return points.filter(point => Date.parse(point.timestamp) >= cutoff);
	}, [points, range]);
	const [selection, setSelection] = useState(visible.length - 1);
	useEffect(() => setSelection(visible.length - 1), [visible]);
	const index = Math.max(0, Math.min(selection, visible.length - 1));
	const selected = visible[index];
	const series = useMemo(() => [{ id: 'yes', label: 'AMM YES spot', color: 'var(--yes)', interpolation: continuous ? 'step' as const : 'points' as const,
		points: visible.map(point => ({ time: Date.parse(point.timestamp), value: point.spotYesBps === null ? null : point.spotYesBps / 100, detail: `Block ${point.height}` })) }], [visible, continuous]);
	return <div className="live-price-history">
		{visible.length > 0 ? <ProbabilityChart key={range} series={series} selected="yes" range={range} selectedIndex={index} onInspect={setSelection} sliderLabel="Historical chart time, use arrow keys to explore blocks" formatValue={value => value === null ? 'Unavailable' : formatBps(Math.round(value * 100))} /> : <div className="live-history-empty"><History size={25} /><h3>No recorded prices in this period</h3><p>Choose a longer period or load older observations.</p></div>}
		<div className="range-bar"><div className="volume" title="Recorded observations in the selected period of loaded history"><strong>{visible.length.toLocaleString('en-US')}</strong> observations</div><div className="ranges" role="group" aria-label="Chart period">{ranges.map(value => <button type="button" key={value} onClick={() => setRange(value)} aria-pressed={value === range}>{value === 'ALL' ? 'All' : value}</button>)}</div></div>
		<details className="live-history-details"><summary><span><History size={16} />History details</span><ChevronDown size={17} /></summary><div className="live-history-detail-body">
			{selected && <><label className="live-field" htmlFor={id}>Select historical block<input id={id} type="range" min={0} max={visible.length - 1} value={index} onChange={event => setSelection(Number(event.target.value))} aria-valuetext={`Block ${selected.height}, ${selected.spotYesBps === null ? 'spot unavailable' : formatBps(selected.spotYesBps)}`} /></label>
			<output htmlFor={id} className="live-help">Block {selected.height} · {date(selected.timestamp)} · YES reserve {exact(selected.reserveYesRaw, 'shares')} · NO reserve {exact(selected.reserveNoRaw, 'shares')}{selected.resolved ? ` · resolved ${selected.outcome ? 'YES' : 'NO'}` : ''}.</output></>}
			{coverage && <Coverage coverage={coverage} />}
			<p className="live-help">Every point is an observed pool spot. The step line holds the last observation until the next one; no intermediate trades or candles are inferred. Missing observations break the line. All shows the loaded history; use Load older observations when available to extend it.</p>
		</div></details>
	</div>;
}
