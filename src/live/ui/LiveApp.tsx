import { useEffect, useRef, useState } from 'react';
import { ArrowRight, BookOpen, ChartNoAxesCombined, Check, ChevronDown, ChevronRight, Clock, GitFork, RefreshCw, Search, Settings2, ShieldCheck, TrendingUp, Wallet } from 'lucide-react';
import { AppArt } from '../../app/AppArt';
import { liveHref } from '../../app/networks';
import { MainnetActivation } from './MainnetActivation';
import { AppHeader, AppFooter, ModeSwitch } from '../../app/AppHeader';
import type { BookLevel, LiveMarket, LivePosition, MarketPage } from '../data/types';
import { bestAsk, formatBps } from '../data/pricing';
import { useLive, useMainnetRecheck, type LiveDesk } from './useLive';
import { amount, Busy, Dialog, Empty, errorText, External, Metric, Notice, Panel, short, timestamp } from './primitives';
import { TradePanel } from './TradePanel';
import { TradeSurface } from './TradeSurface';
import { Portfolio, PositionPanel } from './Positions';
import { Activity, TransactionReview, TransactionStatus } from './Transaction';
import { MarketHistory, PositionPerformance } from './History';
import { marketQuestion, MarketMark, MarketResolution } from './MarketPresentation';

type View = 'markets' | 'market' | 'portfolio' | 'activity';
type MarketFilter = 'all' | 'open' | 'resolved';
const marketURL = (id: string) => liveHref('/app/live/market/?id=' + encodeURIComponent(id));
const marketStatus = (market: LiveMarket) => market.resolved ? `Resolved ${market.outcome ? 'YES' : 'NO'}` : market.open ? 'Trading open' : 'Awaiting resolution';

export function LiveApp({ view, manifestURL }: { view: string; manifestURL: string }) {
	const desk = useLive(manifestURL);
	const [overlay, setOverlay] = useState<'settings' | 'search' | 'menu' | null>(null);
	const [filter, setFilter] = useState<MarketFilter>('all');
	const selected = view as View;
	const directory = selected === 'portfolio' || selected === 'activity';
	const counterpart = selected === 'portfolio' ? 'portfolio' : 'markets';
	// Static HTML has no query string. Bind navigation to the selected network after hydration.
	const href = (url: string) => desk.liveNetwork ? liveHref(url) : url;
	const mainnet = desk.liveNetwork === 'mainnet';
	const showActivation = mainnet && !desk.api && (!desk.loading || !!desk.pendingRealm);
	const network = desk.loading ? 'Connecting…' : desk.pendingRealm ? 'Mainnet activation' : desk.readiness
		? desk.manifest?.chainId === 'onyx-1' ? 'Onyx testnet' : desk.manifest?.label || desk.manifest?.chainId
		: 'Configure network';
	const unresolved = desk.pending.length + desk.signingAttempts.length;
	useEffect(() => {
		const value = new URLSearchParams(location.search).get('status');
		setFilter(value === 'open' || value === 'resolved' ? value : 'all');
		const onKey = (event: KeyboardEvent) => {
			if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && !document.querySelector('dialog[open]')) { event.preventDefault(); setOverlay('search'); }
		};
		window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
	}, []);
	const links = [
		{ href: href('/app/live/markets/'), label: 'Markets', active: selected === 'markets' || selected === 'market' },
		{ href: href('/app/live/portfolio/'), label: 'Portfolio', active: selected === 'portfolio' },
		{ href: href('/app/live/activity/'), label: `Activity${unresolved > 0 ? ` (${unresolved})` : ''}`, active: selected === 'activity' },
		{ href: '/blog/', label: 'Research' },
	];
	return <div className="live-app">
		<a href="#live-main" className="skip-link">Skip to content</a>
		<AppHeader
			mode="live" liveNetwork={desk.liveNetwork} busy={desk.busy || !!desk.review} counterpart={counterpart} links={links}
			modeInTitle={directory && !!desk.api && !desk.loading}
			onSearch={() => setOverlay('search')} onMenu={() => setOverlay('menu')}
			network={
				<button className="icon-btn network-settings" onClick={() => setOverlay('settings')} disabled={desk.busy} aria-haspopup="dialog" aria-label="Network settings" title={`Network settings · ${network}`}>
					<Settings2 size={17} />
				</button>
			}
			account={!showActivation && (!directory || !!desk.account) && (
				<button className="account shell-wallet" onClick={() => desk.account ? setOverlay('settings') : void desk.connect()}
					disabled={desk.loading || (!desk.account && !desk.readiness)} aria-haspopup={desk.account ? 'dialog' : undefined}>
					{desk.balance !== null && <span className="balance">{amount(desk.balance, 'GNOT')}</span>}
					<Wallet size={16} /><span className="wallet-address">{desk.account ? short(desk.account, 5) : 'Connect Adena'}</span>
					{desk.account && <ChevronDown size={15} />}
				</button>
			)}
			secondary={selected === 'markets' && !showActivation && (
				<nav className="category-nav" aria-label="Live market filters">
					{(['all', 'open', 'resolved'] as const).map(value =>
						<a key={value} href={href('/app/live/markets/' + (value === 'all' ? '' : `?status=${value}`))}
							className={filter === value ? 'current' : ''} aria-current={filter === value ? 'page' : undefined}>
							{value === 'all' ? <TrendingUp /> : value === 'open' ? <ChartNoAxesCombined /> : <Check />}
							{value === 'all' ? 'All markets' : value === 'open' ? 'Open' : 'Resolved'}
						</a>
					)}
				</nav>
			)}
		/>
		<main id="live-main" className="wrap" tabIndex={-1}>
			{!showActivation && desk.error && <Notice error>{desk.error}</Notice>}
			{showActivation ? <MainnetActivation desk={desk} /> : desk.loading ? <Busy>Verifying network…</Busy> : !desk.api ? <Setup desk={desk} /> : <>
				{!desk.readiness?.canSign && <Notice>{desk.readiness?.reason ?? 'Signing is unavailable until the deployment is verified.'}</Notice>}
				{desk.wallet?.account && desk.manifest && !desk.walletMatches && <Notice>Adena must use {desk.manifest.chainId} at {desk.manifest.rpcUrl}. <button className="live-link" onClick={() => setOverlay('settings')}>Review network settings</button></Notice>}
				{selected === 'markets' ? <MarketList desk={desk} filter={filter} /> : selected === 'market' ? <MarketDetail desk={desk} /> : <section className="directory live-directory">
					<header className="title-line">
						<h1>{selected === 'portfolio' ? 'Portfolio' : 'Activity'}</h1>
						<ModeSwitch mode="live" liveNetwork={desk.liveNetwork} busy={desk.busy || !!desk.review} counterpart={counterpart} />
						{selected === 'activity' && desk.account && <button aria-label="Refresh activity" className="plain-btn refresh-activity" onClick={() => void desk.refresh()}><RefreshCw size={14} /><span>Refresh</span></button>}
					</header>
					{selected === 'portfolio' ? <><TransactionStatus desk={desk} /><Portfolio desk={desk} /></> : <Activity desk={desk} />}
				</section>}
			</>}
		</main>
		<AppFooter actions={<button onClick={() => setOverlay('settings')} disabled={desk.busy}><Settings2 size={15} />Wallet &amp; network</button>} />
		{overlay === 'settings' && <Dialog title="Wallet and deployment" close={() => setOverlay(null)}><WalletSettings desk={desk} /><details className="live-disclosure"><summary>Deployment settings<ChevronDown size={16} /></summary><Setup desk={desk} compact /></details></Dialog>}
		{overlay === 'search' && <MarketSearch desk={desk} close={() => setOverlay(null)} />}
		{overlay === 'menu' && <Dialog title="Menu" close={() => setOverlay(null)}><nav className="live-menu" aria-label="Main">{links.map(link => <a key={link.href} href={link.href} aria-current={link.active ? 'page' : undefined}>{link.label}<ChevronRight size={16} /></a>)}</nav><button className="plain-btn" onClick={() => setOverlay('settings')}>Wallet and network</button></Dialog>}
		{desk.review && <TransactionReview key={desk.review.memo} desk={desk} />}
	</div>;
}

function Setup({ desk, compact = false }: { desk: LiveDesk; compact?: boolean }) {
	const [url, setURL] = useState('');
	const [error, setError] = useState('');
	const form = <div className="live-pad live-stack">
		{!compact && <><p className="eyebrow" style={{ color: 'var(--live-accent)' }}>Gaze / Live</p><h1>Couldn’t load live markets.</h1><p>Try the default network or choose another deployment.</p></>}
		<button type="button" className="live-btn" disabled={desk.loading || desk.busy} onClick={() => void desk.configureDefault()}>Use {desk.defaultLabel}<RefreshCw size={15} /></button>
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
		if (!desk.readiness || !desk.manifest) return;
		setError('');
		try {
			const adapter = desk.requestAdapter();
			if (action === 'add') await adapter.addNetwork(desk.manifest);
			else await adapter.switchNetwork(desk.manifest);
		}
		catch (e) { setError(errorText(e)); }
	}
	return (
		<div className="live-stack wallet-settings">
			<AppArt name="wallet" className="wallet-art" />
			<dl className="live-definition">
				<div><dt>Wallet</dt><dd>{desk.account || 'Disconnected'}</dd></div>
				<div><dt>Deployment</dt><dd>{desk.manifest?.deploymentId ?? 'Not configured'}</dd></div>
				<div><dt>Chain</dt><dd>{desk.manifest?.chainId ?? '—'}</dd></div>
				<div><dt>RPC</dt><dd>{desk.manifest?.rpcUrl ?? '—'}</dd></div>
				<div><dt>Signing readiness</dt><dd>{desk.readiness?.canSign ? 'Node, API and deployment anchor verified' : 'Read-only until verified'}</dd></div>
			</dl>
			<div className="live-actions">
				{!desk.account && <button className="live-btn primary" disabled={!desk.readiness || desk.busy} onClick={() => void desk.connect()}>Connect Adena</button>}
				<button className="live-btn small" disabled={!desk.readiness || desk.busy} onClick={() => void network('add')}>Add network in Adena</button>
				<button className="live-btn small" disabled={!desk.readiness || desk.busy} onClick={() => void network('switch')}>Switch Adena network</button>
				{desk.api && <button className="live-btn small" disabled={desk.busy} onClick={() => void desk.refresh()}>Refresh network</button>}
				{desk.account && <button className="live-btn small" disabled={desk.busy} onClick={desk.disconnect}>Disconnect</button>}
			</div>
			{error && <Notice error>{error}</Notice>}
		</div>
	);
}

function useMarketDirectory(desk: LiveDesk) {
	const [markets, setMarkets] = useState<LiveMarket[]>([]);
	const [page, setPage] = useState<MarketPage | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState('');
	const generation = useRef(0);
	async function load(start: number) {
		if (!desk.api) { setLoading(false); return; }
		const epoch = ++generation.current; setLoading(true); setError('');
		try { const result = await desk.api.markets(start, 20); if (epoch === generation.current) { setMarkets(prior => start ? [...prior, ...result.markets] : result.markets); setPage(result); } }
		catch (e) { if (epoch === generation.current) setError(errorText(e)); }
		finally { if (epoch === generation.current) setLoading(false); }
	}
	useEffect(() => { setMarkets([]); setPage(null); void load(0); return () => { generation.current++; }; }, [desk.api, desk.revision]);
	return { markets, page, loading, error, load };
}

function MarketSearch({ desk, close }: { desk: LiveDesk; close: () => void }) {
	const { markets, page, loading, error, load } = useMarketDirectory(desk);
	const [query, setQuery] = useState('');
	const matches = markets.filter(market => (market.title + ' ' + market.id).toLowerCase().includes(query.trim().toLowerCase()));
	return <Dialog title="Search markets" close={close}><label className="search-field"><Search size={17} /><input type="search" data-focus aria-label="Search live markets" placeholder="Search live markets" value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && matches[0]) location.assign(marketURL(matches[0].id)); }} /></label>
		{!desk.api ? <p className="live-help">{desk.pendingRealm ? 'Search will open when mainnet activates.' : 'Choose a verified network to browse markets.'}</p> : <><div className="search-results"><ul className="market-list">{matches.map(market => <li key={market.id}><a href={marketURL(market.id)}><MarketMark manifest={desk.manifest} market={market} /><div className="list-body"><strong>{marketQuestion(desk.manifest, market)}</strong><span>{marketStatus(market)}</span></div><ChevronRight size={16} /></a></li>)}</ul>{!loading && !matches.length && <p>No matching loaded markets. {query && <button className="live-link" onClick={() => setQuery('')}>Clear search</button>}</p>}</div>
		{error && <Notice error>{error}</Notice>}{loading && <Busy />}{page?.nextOffset != null && <button className="plain-btn" disabled={loading} onClick={() => void load(page.nextOffset!)}>Load more markets</button>}<p className="live-help">Searching {markets.length} of {page?.total ?? '—'} markets.</p></>}
	</Dialog>;
}

function displayedPrice(market: LiveMarket, side: 'yes' | 'no', card = false) {
	if (!market.bootstrapped) {
		const best = bestAsk(market, side);
		return best ? `${best.indicative ? '≈ ' : ''}${(best.priceBps / 10000).toFixed(4)}` : '—';
	}
	if (market.spotYesBps === null) return '—';
	const bps = side === 'yes' ? market.spotYesBps : 10000 - market.spotYesBps;
	return card ? formatBps(bps) : (bps / 10000).toFixed(2);
}

function MarketList({ desk, filter }: { desk: LiveDesk; filter: MarketFilter }) {
	const { markets, page, loading, error, load } = useMarketDirectory(desk);
	const [query, setQuery] = useState('');
	const [sort, setSort] = useState('listed');
	// Activation and the first market can land in separate blocks.
	useMainnetRecheck(desk.liveNetwork === 'mainnet' && page?.total === 0 && !loading, () => load(0));
	const filtered = markets.filter(market => (market.title + ' ' + market.id).toLowerCase().includes(query.trim().toLowerCase()) && (filter === 'all' || (filter === 'open' ? market.open : market.resolved)));
	if (sort === 'closing') filtered.sort((a, b) => a.closeTime < b.closeTime ? -1 : a.closeTime > b.closeTime ? 1 : 0);
	return <section className="directory"><header className="title-line"><h1>{filter === 'open' ? 'Open markets' : filter === 'resolved' ? 'Resolved markets' : 'Live markets'}</h1><button className="plain-btn" onClick={() => void desk.refresh()} disabled={loading}><RefreshCw size={14} />Refresh</button></header>
		<div className="filter-row"><label className="search-field"><Search size={17} /><input type="search" aria-label="Search loaded markets" placeholder="Filter markets" value={query} onChange={event => setQuery(event.target.value)} /></label><select aria-label="Sort markets" value={sort} onChange={event => setSort(event.target.value)}><option value="listed">Listed order</option><option value="closing">Closing soon</option></select></div>
		{error && <Notice error>{error}</Notice>}
		<div className="market-grid live-market-grid">{filtered.map(market => <article className="market-card" key={market.id}><header><MarketMark manifest={desk.manifest} market={market} /><span className="eyebrow">{desk.manifest?.label ?? 'Live market'}</span><span className={'live-pill live-card-status ' + (market.open ? 'active' : '')}>{market.resolved ? 'Resolved' : market.open ? 'Open' : 'Closed'}</span></header><h2><a href={marketURL(market.id)}>{marketQuestion(desk.manifest, market)}</a></h2>
			<div className="card-price positive"><span />YES<b>{displayedPrice(market, 'yes', true)}</b></div><div className="card-price negative"><span />NO<b>{displayedPrice(market, 'no', true)}</b></div>
			<footer><span>{market.bootstrapped ? 'AMM spot' : 'Best ask in GNOT'} · {market.resolved ? 'Settled' : 'Closes ' + new Date(Number(market.closeTime) * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span><a href={marketURL(market.id)}>Trade<ArrowRight size={14} /></a></footer></article>)}</div>
		{loading && <Busy />}{!loading && !error && !filtered.length && <Empty title={query || filter !== 'all' ? 'No matching loaded markets' : 'No markets in this deployment'} icon={query ? <Search size={25} /> : <BookOpen size={25} />}><p>{query || filter !== 'all' ? 'Try another filter or load more markets.' : 'Markets will appear here when they are available on this network.'}</p>{query && <button className="live-btn" onClick={() => setQuery('')}>Clear search</button>}</Empty>}
		<div className="live-directory-meta"><p className="live-help">{markets.length} of {page?.total ?? '—'} markets loaded. Prices show pool spot estimates or the best sell order on each side.</p>{page?.nextOffset != null && <button className="plain-btn" disabled={loading} onClick={() => void load(page.nextOffset!)}>Load more markets</button>}</div>
	</section>;
}

function MarketDetail({ desk }: { desk: LiveDesk }) {
	const [id, setId] = useState('');
	const [market, setMarket] = useState<LiveMarket | null>(null);
	const [position, setPosition] = useState<LivePosition | null>(null);
	const [error, setError] = useState('');
	const [loading, setLoading] = useState(true);
	const [ticketOpen, setTicketOpen] = useState(false);
	const [intent, setIntent] = useState<{ key: number; buyYes: boolean }>();
	useEffect(() => {
		const params = new URLSearchParams(location.search); setId(params.get('id') ?? '');
		if (['buy', 'sell'].includes(params.get('action') ?? '') && ['yes', 'no'].includes(params.get('outcome') ?? '')) setTicketOpen(true);
	}, []);
	useEffect(() => {
		let valid = true; setPosition(null); setError('');
		if (!desk.api || !id) { setLoading(false); return; }
		setLoading(true);
		void desk.api.market(id).then(async next => {
			if (!valid) return; setMarket(next);
			if (desk.account) { const owned = await desk.api!.position(id, desk.account); if (valid) setPosition(owned); }
		}).catch(e => { if (valid) setError(errorText(e)); }).finally(() => { if (valid) setLoading(false); });
		return () => { valid = false; };
	}, [id, desk.api, desk.account, desk.revision]);
	if (/\bNOT_FOUND market not found\b/.test(error)) return <Panel><Empty title="Market not found on this network"><p>This ID is not a market on {desk.manifest?.label ?? 'the selected network'}. It may belong to another network.</p><a className="live-btn primary" href={liveHref('/app/live/markets/')}>Browse markets</a></Empty></Panel>;
	if (error) return <Notice error>{error}</Notice>;
	if (loading && !market) return <Busy />;
	if (!market) return <Panel><Empty title="Choose a live market"><p>Open a market from the current deployment’s market list.</p><a className="live-btn primary" href={liveHref('/app/live/markets/')}>Browse markets</a></Empty></Panel>;
	function selectOutcome(buyYes: boolean) { if (!desk.busy) { setIntent(previous => ({ key: (previous?.key ?? 0) + 1, buyYes })); setTicketOpen(true); } }
	return <div className="event-layout live-market-layout"><article className="event live-market-content">
		<header className="event-head"><MarketMark manifest={desk.manifest} market={market} /><div className="event-lead"><div className="crumb"><a href={liveHref('/app/live/markets/')}>Markets</a><ChevronRight size={13} /><a href={liveHref('/app/live/markets/')}>{desk.manifest?.label ?? 'Live markets'}</a></div><h1>{marketQuestion(desk.manifest, market)}</h1></div><div className="event-actions"><button className="icon-btn" aria-label="Refresh market" title="Refresh market" disabled={loading} onClick={() => void desk.refresh()}><RefreshCw size={17} /></button></div></header>
		<div className="live-market-meta"><span className={'live-pill ' + (market.open ? 'active' : '')}>{marketStatus(market)}</span><span><Clock size={13} />Closes {timestamp(market.closeTime)}</span></div>
		<TransactionStatus desk={desk} />
		<MarketHistory desk={desk} marketId={market.id} />
		<section className="live-outcome-market" aria-label="Market outcomes"><div className="live-outcome-label"><strong>{market.bootstrapped ? 'Trade an outcome' : 'Place a limit order'}</strong><span>{market.bootstrapped ? 'Indicative AMM spot' : 'Best ask in GNOT'}</span></div><div className="contract-prices"><button className="yes" disabled={!market.open || desk.busy} onClick={() => selectOutcome(true)}>Buy YES <strong>{displayedPrice(market, 'yes')}</strong></button><button className="no" disabled={!market.open || desk.busy} onClick={() => selectOutcome(false)}>Buy NO <strong>{displayedPrice(market, 'no')}</strong></button></div></section>
		<MarketResolution manifest={desk.manifest} market={market} />
		<details className="live-disclosure live-market-section" open><summary><h2>Order book</h2><ChevronDown size={17} /></summary><Orderbook market={market} /></details>
		<section className="live-market-section"><h2>Your position</h2>{position ? <PositionPanel desk={desk} market={market} position={position} /> : <div className="live-position-connect"><p>Connect your wallet to see your shares and orders.</p><button className="plain-btn" onClick={() => void desk.connect()}><Wallet size={15} />Connect Adena</button></div>}</section>
		{position && <details className="live-disclosure live-market-section"><summary><h2>Position performance</h2><ChevronDown size={17} /></summary><PositionPerformance desk={desk} marketId={market.id} /></details>}
		<details className="live-disclosure live-market-section" open><summary><h2>Liquidity & market details</h2><ChevronDown size={17} /></summary><div className="live-stack"><dl className="live-metrics"><Metric label="AMM YES spot" value={market.spotYesBps === null ? 'Unavailable' : formatBps(market.spotYesBps)} /><Metric label="AMM swap fee" value={market.feeBps === null ? 'Unavailable' : formatBps(market.feeBps)} /><Metric label="AMM YES reserve" value={amount(market.reserveYes)} /><Metric label="AMM NO reserve" value={amount(market.reserveNo)} /><Metric label="Vault YES inventory" value={amount(market.vaultYes)} /><Metric label="Vault NO inventory" value={amount(market.vaultNo)} /></dl><p className="live-help">Vault availability depends on history, sustained depth and trade size. Your quote checks the available routes.</p><dl className="live-definition"><div><dt>Market ID</dt><dd className="live-code">{market.id}</dd></div><div><dt>Creator</dt><dd className="live-code">{market.creator}</dd></div><div><dt>Resolver</dt><dd className="live-code">{market.resolver}</dd></div><div><dt>Gross redemption</dt><dd>1 GNOT per winning displayed share</dd></div><div><dt>Settlement fee</dt><dd>{formatBps(market.resolverFeeBps)}</dd></div><div><dt>Observed block</dt><dd>{market.observedHeight.toString()}</dd></div></dl></div></details>
	</article><TradeSurface open={ticketOpen} onOpenChange={setTicketOpen} reviewing={!!desk.review} summary={market.spotYesBps === null ? marketStatus(market) : `YES ${formatBps(market.spotYesBps)}`}><TradePanel key={market.id} desk={desk} market={market} position={position} intent={intent} /></TradeSurface></div>;
}

function BookSide({ levels, bids }: { levels: Array<BookLevel & { source?: string }>; bids: boolean }) {
	const max = levels.reduce((largest, level) => level.depth > largest ? level.depth : largest, 1n);
	return <section className={bids ? 'live-depth-bids' : 'live-depth-asks'}><h3>{bids ? 'Buy orders' : 'Sell orders'}<span>{bids ? 'GNOT escrow' : 'Shares'}</span></h3><div className="live-depth-head"><span>Price · GNOT</span><span>Remaining</span></div><div className="live-depth-levels">{levels.map((level, index) => <div className="live-depth-row" key={`${level.priceBps}:${index}`}><span className="live-depth-bar" style={{ width: `${Number(level.depth * 10000n / max) / 100}%` }} aria-hidden="true" /><span>{(level.priceBps / 10000).toFixed(4)}{level.source && <small>{level.source}</small>}</span><strong>{amount(level.depth)}</strong></div>)}{!levels.length && <p className="live-help">No orders</p>}</div></section>;
}

function Orderbook({ market }: { market: LiveMarket }) {
	const [yes, setYes] = useState(true);
	const outcome = yes ? 'yes' : 'no';
	const pooled = market.book[outcome];
	const individual = market.fifo?.registered ? market.fifo[outcome] : null;
	function levels(side: 'asks' | 'bids') {
		if (!individual) return pooled[side];
		return [...pooled[side].map(row => ({ ...row, source: 'Pooled' })), ...individual[side].map(row => ({ ...row, source: 'Individual' }))]
			.sort((a, b) => side === 'asks' ? a.priceBps - b.priceBps : b.priceBps - a.priceBps);
	}
	return <div className="live-orderbook"><div className="live-book-toolbar"><div className="live-segment live-outcomes"><button className="yes" aria-pressed={yes} onClick={() => setYes(true)}>YES</button><button className="no" aria-pressed={!yes} onClick={() => setYes(false)}>NO</button></div><span className="live-help">{individual ? 'Pooled + individual' : 'Pooled liquidity'}</span></div><div className="depth-grid live-depth-grid" aria-label={`${yes ? 'YES' : 'NO'} ${individual ? 'combined' : 'pooled'} book`}><BookSide levels={levels('bids')} bids /><BookSide levels={levels('asks')} bids={false} /></div><p className="live-help">Buy orders hold collateral; sell orders hold shares. Depth is shown in each side’s own unit.{individual && ' Individual prices are indicative. The router compares exact prices, then fills pooled liquidity first on ties.'}{market.fifo?.truncated && ' Additional individual orders may not be shown.'}</p></div>;
}
