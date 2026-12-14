import { useEffect, useRef, useState } from 'react';
import { ArrowRight, BookOpen, BriefcaseBusiness, Check, Clock, GitFork, Network, RefreshCw, Settings2, ShieldCheck, Wallet } from 'lucide-react';
import type { LiveMarket, LivePosition, MarketPage } from '../data/types';
import { formatBps } from '../data/pricing';
import { useLive, type LiveDesk } from './useLive';
import { amount, Busy, Dialog, Empty, errorText, External, Metric, Notice, Panel, short, timestamp } from './primitives';
import { TradePanel } from './TradePanel';
import { Portfolio, PositionPanel } from './Positions';
import { Activity, TransactionReview, TransactionStatus } from './Transaction';
import { MarketHistory, PositionPerformance } from './History';

type View = 'markets' | 'market' | 'portfolio' | 'activity';

export function LiveApp({ view, manifestURL }: { view: string; manifestURL: string }) {
	const desk = useLive(manifestURL);
	const [settings, setSettings] = useState(false);
	const selected = view as View;
	const unresolved = desk.pending.length + desk.signingAttempts.length;
	return <div className="live-app">
		<a href="#live-main" className="skip-link">Skip to content</a>
		<header className="live-header"><div className="wrap live-header-row">
			<a className="live-brand" href="/" aria-label="Gaze home"><img src="/landing/gaze-wordmark.svg" width="103" height="29" alt="Gaze" /></a>
			<nav className="live-mode" aria-label="Market mode"><a href="/app/markets/">Practice</a><a href="/app/live/markets/" aria-current="page">Live</a></nav>
			<nav className="live-nav" aria-label="Live navigation"><a href="/app/live/markets/" aria-current={selected === 'markets' || selected === 'market' ? 'page' : undefined}>Markets</a><a href="/app/live/portfolio/" aria-current={selected === 'portfolio' ? 'page' : undefined}>Portfolio</a><a href="/app/live/activity/" aria-current={selected === 'activity' ? 'page' : undefined}>Activity{unresolved > 0 ? ` (${unresolved})` : ''}</a></nav>
			<button className="live-network" onClick={() => setSettings(true)} disabled={desk.busy}><span className="status-dot" />{desk.readiness ? desk.manifest?.label ?? desk.manifest?.chainId : 'Configure network'}<Settings2 size={13} /></button>
			<button className="live-wallet" onClick={() => desk.account ? setSettings(true) : void desk.connect()} disabled={desk.loading}><Wallet size={15} />{desk.account ? short(desk.account, 5) : 'Connect Adena'}</button>
		</div></header>
		<main id="live-main" className="wrap" tabIndex={-1}>
			{desk.error && <Notice error>{desk.error}</Notice>}
			{desk.loading ? <Busy>Verifying deployment and node capabilities…</Busy> : !desk.api ? <Setup desk={desk} /> : <>
				{!desk.readiness?.canSign && <Notice>{desk.readiness?.reason ?? 'Signing is unavailable until the deployment is verified.'}</Notice>}
				{desk.wallet?.account && desk.manifest && (desk.wallet.account.chainId !== desk.manifest.chainId || desk.wallet.network?.rpcUrl !== desk.manifest.rpcUrl) && <Notice>Adena is using a different network. <button className="live-link" onClick={() => setSettings(true)}>Review network settings</button></Notice>}
				{selected === 'markets' ? <MarketList desk={desk} /> : selected === 'market' ? <MarketDetail desk={desk} /> : <>
					<div className="live-heading"><div><p className="eyebrow">Gaze / Live</p><h1>{selected === 'portfolio' ? 'Your positions.' : 'Transaction activity.'}</h1><p>{selected === 'portfolio' ? 'Wallet shares, vault exposure and maker positions, read directly from this deployment.' : 'Follow wallet requests through inclusion, execution and the final position refresh.'}</p></div><button className="live-btn small" onClick={() => void desk.refresh()}><RefreshCw size={14} />Refresh</button></div>
					{selected === 'portfolio' ? <><TransactionStatus desk={desk} /><Portfolio desk={desk} /></> : <Activity desk={desk} />}
				</>}
			</>}
		</main>
		<footer className="live-footer wrap"><span>Live mode · {desk.manifest?.label ?? desk.manifest?.chainId ?? 'No deployment selected'}{desk.readiness ? ` · Verified at block ${desk.readiness.status.height}` : ''}</span><div className="live-actions"><a href="/app/markets/">Practice</a><External href="https://docs.gno.land/users/wallets/">Gno wallets</External><button onClick={() => setSettings(true)} disabled={desk.busy}>Deployment settings</button></div></footer>
		{settings && <Dialog title="Wallet and deployment" close={() => setSettings(false)}><WalletSettings desk={desk} /><Setup desk={desk} compact /></Dialog>}
		{desk.review && <TransactionReview key={desk.review.memo} desk={desk} />}
	</div>;
}

function Setup({ desk, compact = false }: { desk: LiveDesk; compact?: boolean }) {
	const [url, setURL] = useState('');
	const [error, setError] = useState('');
	const form = <div className="live-pad live-stack">
		{!compact && <><p className="eyebrow" style={{ color: 'var(--live-accent)' }}>Gaze / Live</p><h1>Connect a deployment.</h1><p>Read real markets and positions, then sign trades with Adena. Start with your local Gno node using its generated deployment manifest.</p></>}
		<form onSubmit={e => { e.preventDefault(); if (url.trim()) void desk.configure(url.trim()); }}>
			<label className="live-field">Deployment manifest URL<input placeholder="http://localhost:4321/deployments/local.json" value={url} onChange={e => setURL(e.target.value)} autoComplete="off" /></label>
			<button className="live-btn primary" disabled={!url.trim() || desk.loading || desk.busy} type="submit">Verify deployment<ArrowRight size={16} /></button>
		</form>
		<label className="live-field">Or load a deployment manifest<input type="file" accept="application/json,.json" disabled={desk.loading || desk.busy} onChange={async e => {
			setError('');
			const file = e.target.files?.[0];
			if (!file) return;
			try { if (file.size > 64_000) throw new Error('This file is too large for a deployment manifest.'); await desk.configure(JSON.parse(await file.text())); } catch (err) { setError(errorText(err)); }
		}} /></label>
		{error && <Notice error>{error}</Notice>}
		{!compact && <><div className="live-feature-list"><div><Wallet size={21} /><h3>Native wallet signing</h3><p>Adena signs Gno contract calls. Positions refresh after successful execution.</p></div><div><GitFork size={21} /><h3>Explain every route</h3><p>Book, vault, AMM and mint allocations, with refunds and actual receipts.</p></div><div><ShieldCheck size={21} /><h3>Choose your exposure</h3><p>Trade a direction, or explicitly hold both outcomes with Buy + vault.</p></div></div><p>Desktop Chrome with Adena is the first signing target. You can inspect Live pages from other browsers. <External href="https://www.adena.app/">Get Adena</External></p></>}
	</div>;
	return compact ? form : <div className="live-setup"><Panel>{form}</Panel></div>;
}

function WalletSettings({ desk }: { desk: LiveDesk }) {
	const [error, setError] = useState('');
	async function network(action: 'add' | 'switch') {
		if (!desk.adapter || !desk.manifest) return;
		setError('');
		try { if (action === 'add') await desk.adapter.addNetwork(desk.manifest); else await desk.adapter.switchNetwork(desk.manifest); await desk.adapter.refresh(); }
		catch (e) { setError(errorText(e)); }
	}
	return <div className="live-stack"><dl className="live-definition"><div><dt>Wallet</dt><dd>{desk.account || 'Disconnected'}</dd></div><div><dt>Deployment</dt><dd>{desk.manifest?.deploymentId ?? 'Not configured'}</dd></div><div><dt>Chain</dt><dd>{desk.manifest?.chainId ?? '—'}</dd></div><div><dt>RPC</dt><dd>{desk.manifest?.rpcUrl ?? '—'}</dd></div><div><dt>Signing readiness</dt><dd>{desk.readiness?.canSign ? 'Node, API and deployment anchor verified' : 'Read-only until verified'}</dd></div></dl><div className="live-actions">{!desk.account && <button className="live-btn" onClick={() => void desk.connect()}>Connect Adena</button>}<button className="live-btn small" disabled={!desk.adapter || !desk.manifest || desk.busy} onClick={() => void network('add')}>Add network in Adena</button><button className="live-btn small" disabled={!desk.adapter || !desk.manifest || desk.busy} onClick={() => void network('switch')}>Switch Adena network</button>{desk.account && <button className="live-btn small" disabled={desk.busy} onClick={() => desk.adapter?.disconnectLocal()}>Disconnect this page</button>}</div>{error && <Notice error>{error}</Notice>}</div>;
}

function MarketList({ desk }: { desk: LiveDesk }) {
	const [markets, setMarkets] = useState<LiveMarket[]>([]);
	const [page, setPage] = useState<MarketPage | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState('');
	const [query, setQuery] = useState('');
	const generation = useRef(0);
	async function load(start: number) {
		if (!desk.api) return;
		const epoch = ++generation.current;
		setLoading(true); setError('');
		try { const result = await desk.api.markets(start, 20); if (epoch === generation.current) { setMarkets(prior => start ? [...prior, ...result.markets] : result.markets); setPage(result); } }
		catch (e) { if (epoch === generation.current) setError(errorText(e)); }
		finally { if (epoch === generation.current) setLoading(false); }
	}
	useEffect(() => { setMarkets([]); void load(0); return () => { generation.current++; }; }, [desk.api, desk.revision]);
	const filtered = markets.filter(m => (m.title + ' ' + m.id).toLowerCase().includes(query.toLowerCase()));
	return <><div className="live-heading"><div><p className="eyebrow">Gaze / Live markets</p><h1>Markets, on chain.</h1><p>Choose an outcome. See where your order will execute, then sign with your wallet.</p><div className="live-meta"><span className="live-pill active"><Check size={11} />{desk.manifest?.label ?? desk.manifest?.chainId}</span><span className="live-pill">{page?.total ?? '—'} markets</span></div></div><button className="live-btn small" onClick={() => void desk.refresh()} disabled={loading}><RefreshCw size={14} />Refresh</button></div>
		<label className="live-field" style={{ marginBottom: 24, maxWidth: 420 }}><span className="sr-only">Search loaded markets</span><input placeholder="Search loaded markets" value={query} onChange={e => setQuery(e.target.value)} /></label>
		{error && <Notice error>{error}</Notice>}
		<div className="live-market-grid">{filtered.map(market => <a className="live-market-card" key={market.id} href={'/app/live/market/?id=' + encodeURIComponent(market.id)}><div className="live-card-top"><Network size={24} className="live-card-mark" /><span className={'live-pill ' + (market.open ? 'active' : '')}>{market.resolved ? `Resolved ${market.outcome ? 'YES' : 'NO'}` : market.open ? 'Trading' : 'Awaiting resolution'}</span></div><h2>{market.title}</h2><footer><span>{market.spotYesBps === null ? 'AMM price unavailable' : `YES · ${formatBps(market.spotYesBps)} AMM spot`}</span><ArrowRight size={16} /></footer></a>)}</div>
		{loading && <Busy />}
		{!loading && !error && !filtered.length && <Panel><Empty title={query ? 'No matching loaded markets' : 'No markets in this deployment'} icon={<BookOpen size={28} />}><p>{query ? 'Try another search or load more markets.' : 'Seed a market on the selected node, then refresh this page.'}</p></Empty></Panel>}
		{page?.nextOffset !== null && page?.nextOffset !== undefined && <button className="live-btn" style={{ marginTop: 24 }} disabled={loading} onClick={() => void load(page.nextOffset!)}>Load more markets</button>}
		<p className="live-help" style={{ marginTop: 22 }}>Spot prices describe the pool’s current state. Your quote and receipt show the average execution price and actual payout multiple for your size.</p>
	</>;
}

function MarketDetail({ desk }: { desk: LiveDesk }) {
	const [id, setId] = useState('');
	const [market, setMarket] = useState<LiveMarket | null>(null);
	const [position, setPosition] = useState<LivePosition | null>(null);
	const [error, setError] = useState('');
	const [loading, setLoading] = useState(true);
	useEffect(() => { setId(new URLSearchParams(location.search).get('id') ?? ''); }, []);
	useEffect(() => {
		let valid = true; setPosition(null); setError('');
		if (!desk.api || !id) { setLoading(false); return; }
		setLoading(true);
		void desk.api.market(id).then(async next => {
			if (!valid) return;
			setMarket(next);
			if (desk.account) { const owned = await desk.api!.position(id, desk.account); if (valid) setPosition(owned); }
		}).catch(e => { if (valid) setError(errorText(e)); }).finally(() => { if (valid) setLoading(false); });
		return () => { valid = false; };
	}, [id, desk.api, desk.account, desk.revision]);
	if (error) return <Notice error>{error}</Notice>;
	if (loading) return <Busy />;
	if (!market) return <Panel><Empty title="Choose a live market"><p>Open a market from the current deployment’s market list.</p><a className="live-btn primary" href="/app/live/markets/">Browse markets</a></Empty></Panel>;
	return <><div className="live-heading"><div><a className="live-link" href="/app/live/markets/">← All markets</a><h1 style={{ marginTop: 20 }}>{market.title}</h1><div className="live-meta"><span className={'live-pill ' + (market.open ? 'active' : '')}>{market.resolved ? `Resolved ${market.outcome ? 'YES' : 'NO'}` : market.open ? 'Trading open' : 'Awaiting resolution'}</span><span className="live-pill"><Clock size={11} />Closes {timestamp(market.closeTime)}</span><span className="live-pill">Block {market.observedHeight.toString()}</span></div></div><button className="live-btn small" onClick={() => void desk.refresh()}><RefreshCw size={14} />Refresh</button></div>
		<div className="live-two-column"><div className="live-stack">
			<TransactionStatus desk={desk} />
			<MarketHistory desk={desk} marketId={market.id} />
			<Panel title="Current liquidity" eyebrow="On-chain snapshot"><div className="live-pad"><dl className="live-metrics"><Metric label="AMM YES spot" value={market.spotYesBps === null ? 'Unavailable' : formatBps(market.spotYesBps)} detail="Pool spot, not an order’s average fill." /><Metric label="AMM swap fee" value={market.feeBps === null ? 'Unavailable' : formatBps(market.feeBps)} /><Metric label="AMM YES reserve" value={amount(market.reserveYes)} /><Metric label="AMM NO reserve" value={amount(market.reserveNo)} /><Metric label="Vault YES inventory" value={amount(market.vaultYes)} /><Metric label="Vault NO inventory" value={amount(market.vaultNo)} /></dl><p className="live-help" style={{ marginTop: 22 }}>Inventory is not a promise of executable liquidity. Vault eligibility also depends on history, sustained depth and rounding. The quote checks the requested size.</p></div></Panel>
			<Panel title="Pooled orderbook"><Orderbook market={market} /></Panel>
			{position ? <PositionPanel desk={desk} market={market} position={position} /> : <Panel><Empty title="Your position" icon={<BriefcaseBusiness size={25} />}><p>Connect Adena to read both outcome balances and your vault and limit positions.</p></Empty></Panel>}
			{position && <PositionPerformance desk={desk} marketId={market.id} />}
			<Panel title="Market details"><dl className="live-definition live-pad"><div><dt>Market ID</dt><dd className="live-code">{market.id}</dd></div><div><dt>Creator</dt><dd className="live-code">{market.creator}</dd></div><div><dt>Resolver</dt><dd className="live-code">{market.resolver}</dd></div><div><dt>Gross redemption</dt><dd>1 GNOT per winning displayed share</dd></div><div><dt>Settlement fee</dt><dd>{formatBps(market.resolverFeeBps)}</dd></div></dl></Panel>
		</div><aside className="live-trade-column" aria-label="Live trade ticket"><TradePanel key={market.id} desk={desk} market={market} position={position} /></aside></div>
	</>;
}

function Orderbook({ market }: { market: LiveMarket }) {
	const [yes, setYes] = useState(true);
	const book = yes ? market.book.yes : market.book.no;
	return <div className="live-stack"><div className="live-segment live-outcomes" style={{ marginInline: 24 }}><button className="yes" aria-pressed={yes} onClick={() => setYes(true)}>YES</button><button className="no" aria-pressed={!yes} onClick={() => setYes(false)}>NO</button></div><div className="live-table-wrap"><table className="live-table"><caption className="sr-only">{yes ? 'YES' : 'NO'} pooled book</caption><thead><tr><th>Side</th><th>Price / share</th><th>Remaining depth</th></tr></thead><tbody>{book.asks.map(level => <tr key={'ask' + level.priceBps}><td className="no">Ask</td><td>{(level.priceBps / 10000).toFixed(4)} GNOT</td><td>{amount(level.depth, 'shares')}</td></tr>)}{book.bids.map(level => <tr key={'bid' + level.priceBps}><td className="yes">Bid</td><td>{(level.priceBps / 10000).toFixed(4)} GNOT</td><td>{amount(level.depth, 'GNOT escrow')}</td></tr>)}{!book.asks.length && !book.bids.length && <tr><td colSpan={3}>No pooled orders at this snapshot.</td></tr>}</tbody></table></div><p className="live-help" style={{ padding: '0 24px 24px' }}>Ask depth is shares; bid depth is collateral. A bid’s possible future fill is separate from shares already acquired.</p></div>;
}
