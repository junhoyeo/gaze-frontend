import { useEffect, useMemo, useState } from 'react';
import {
	ArrowDownUp,
	ArrowRight,
	ArrowUpRight,
	CalendarPlus,
	Check,
	ChevronDown,
	ChevronRight,
	Clock3,
	Download,
	ExternalLink,
	Layers,
	Share2,
	Sparkles,
} from 'lucide-react';
import { type Contract, type Market, type Outcome, type Range, ranges } from './market';
import { markets, categoryURL, volume } from './catalog';
import { contractURL, dayLabel, download, money, number, sideName } from './format';
import { historyFor, historyCSV } from './history';
import { book, type Level } from './trading';
import { Change, Modal, Thumb } from './primitives';
import { PriceChart } from './PriceChart';
import { MarketList, SaveButton } from './Browse';
import { Activity, OpenOrders } from './Portfolio';
import { TradeTicket, type Intent } from './TradeTicket';
import type { Desk } from './useDesk';

const compact = '(max-width: 940px)';
const initial = (contract: Contract): Intent => ({ contractId: contract.id, direction: 'buy', outcome: 'yes' });

function OrderDepth({
	contract: c,
	outcome,
	setSide,
	trade,
}: {
	contract: Contract;
	outcome: Outcome;
	setSide: (o: Outcome) => void;
	trade: (i: Intent) => void;
}) {
	const { bids, asks } = book(c, outcome);
	const max = Math.max(...[...bids, ...asks].map((l) => l.size));
	function column(label: string, levels: Level[], buy: boolean) {
		return (
			<div className={`levels ${buy ? 'asks' : 'bids'}`}>
				<div>
					<strong>{label}</strong>
					<span>Shares</span>
				</div>
				{levels.map((l) => (
					<button
						type="button"
						key={l.price}
						onClick={() => trade({ contractId: c.id, direction: buy ? 'buy' : 'sell', outcome, limit: l.price })}
					>
						<span className="level-bar" style={{ width: `${(100 * l.size) / max}%` }} />
						<span>
							<span className="sr-only">
								{buy ? 'Buy' : 'Sell'} {sideName(outcome)} at{' '}
							</span>
							{money(l.price)}
							<span className="sr-only"> GNOT, </span>
						</span>
						<span>
							{number(l.size)}
							<span className="sr-only"> shares available</span>
						</span>
					</button>
				))}
			</div>
		);
	}
	return (
		<div className="depth" id={`book-${c.id}`}>
			<div className="depth-title">
				<Layers size={15} />
				<strong>Order book</strong>
				<div className="segmented">
					{(['yes', 'no'] as const).map((s) => (
						<button type="button" key={s} aria-pressed={s === outcome} onClick={() => setSide(s)}>
							{sideName(s)}
						</button>
					))}
				</div>
			</div>
			<div className="depth-grid">
				{column('Bids', bids, false)}
				{column('Asks', asks, true)}
			</div>
			<p className="detail-caption">Sample prices in GNOT. Choose a level to set a limit price.</p>
		</div>
	);
}

function Details({ market, contract: c }: { market: Market; contract: Contract }) {
	function reminder() {
		const date = (timestamp: number) => new Date(timestamp).toISOString().replaceAll(/[-:]/g, '').replace('.000', '');
		const when = Date.parse(c.closes);
		const body = [
			'BEGIN:VCALENDAR',
			'VERSION:2.0',
			'PRODID:-//Gaze//Markets//EN',
			'BEGIN:VEVENT',
			`UID:${c.id}@gazeprotocol.org`,
			`DTSTAMP:${date(Date.now())}`,
			`DTSTART:${date(when)}`,
			`DTEND:${date(when + 60000)}`,
			`SUMMARY:Gaze practice market closes: ${market.title.replaceAll(',', '\\,')}`,
			`URL:${location.origin}${contractURL(market, c)}`,
			'END:VEVENT',
			'END:VCALENDAR',
			'',
		];
		download(body.join('\r\n'), 'text/calendar', `${c.id}.ics`);
	}
	return (
		<div className="details-list">
			<details open>
				<summary>
					<h2>About this market</h2>
					<ChevronDown />
				</summary>
				<p>{market.about}</p>
				{market.slug === 'openai-ceo' && (
					<p className="photo-credit">
						Photo:{' '}
						<a
							href="https://commons.wikimedia.org/wiki/File:Sam_Altman_speaking_at_TED.jpg"
							target="_blank"
							rel="noreferrer"
						>
							Steve Jurvetson
						</a>
						,{' '}
						<a href="https://creativecommons.org/licenses/by/2.0/" target="_blank" rel="noreferrer">
							CC BY 2.0
						</a>
						, via Wikimedia Commons (cropped).
					</p>
				)}
			</details>
			<details>
				<summary>
					<h2>Market rules</h2>
					<ChevronDown />
				</summary>
				<p>{market.rule}</p>
				<p>
					The example uses{' '}
					<a href={market.source.url} rel="noreferrer" target="_blank">
						{market.source.label} <ExternalLink size={13} />
					</a>{' '}
					as the reference source. This practice market is not affiliated with the source.
				</p>
			</details>
			<details>
				<summary>
					<h2>Timeline and payout</h2>
					<ChevronDown />
				</summary>
				<ul className="timeline">
					<li>
						<Clock3 size={16} />
						Trading opens <time>{dayLabel(market.opened)} · 00:00 UTC</time>
					</li>
					<li>
						<Clock3 size={16} />
						{c.label} closes <time>{dayLabel(c.closes)} · 00:00 UTC</time>
					</li>
				</ul>
				<p>
					A winning share pays 1 GNOT. A losing share pays nothing. This example is a fixed snapshot. It does not
					settle or pay real funds.
				</p>
				<button className="plain-btn" onClick={reminder}>
					<CalendarPlus size={16} /> Add close to calendar
				</button>
			</details>
		</div>
	);
}

function MarketActivity({ market, desk }: { market: Market; desk: Desk }) {
	const ids = market.contracts.map((c) => c.id);
	const [tab, setTab] = useState('Your trades');
	return (
		<section className="personal">
			<div className="section-tabs">
				{['Your trades', 'Open orders'].map((choice) => (
					<button type="button" key={choice} aria-pressed={tab === choice} onClick={() => setTab(choice)}>
						{choice}
					</button>
				))}
				<a href="/app/portfolio/">
					Portfolio <ArrowUpRight size={16} />
				</a>
			</div>
			{tab === 'Your trades' ? <Activity account={desk.account} ids={ids} /> : <OpenOrders desk={desk} ids={ids} />}
		</section>
	);
}

export function EventPage({ market, desk }: { market: Market; desk: Desk }) {
	const [intent, setIntent] = useState<Intent>(() => initial(market.contracts[0]));
	const [range, setRange] = useState<Range>('ALL');
	const [openBook, setOpenBook] = useState<string>();
	const [descending, setDescending] = useState(false);
	const [sheet, setSheet] = useState(false);
	const [copy, setCopy] = useState('');
	const [copied, setCopied] = useState(false);
	const [ticketKey, setTicketKey] = useState(0);
	const selected = market.contracts.find((c) => c.id === intent.contractId) ?? market.contracts[0];
	const series = useMemo(() => historyFor(market, range), [market, range]);
	const outcomes = descending ? [...market.contracts].sort((a, b) => b.chance - a.chance) : market.contracts;
	const related = markets
		.filter((m) => m !== market)
		.sort((a, b) => Number(b.category === market.category) - Number(a.category === market.category))
		.slice(0, 3);

	useEffect(() => {
		const media = matchMedia(compact);
		const resize = () => {
			if (!media.matches) setSheet(false);
		};
		const search = new URLSearchParams(location.search);
		const contract = market.contracts.find((c) => c.id === search.get('contract'));
		if (contract) {
			const sell = search.get('action') === 'sell';
			setIntent({
				contractId: contract.id,
				outcome: search.get('side') === 'no' ? 'no' : 'yes',
				direction: sell ? 'sell' : 'buy',
			});
			setTicketKey((key) => key + 1);
			if (sell && media.matches) setSheet(true);
		}
		media.addEventListener('change', resize);
		return () => media.removeEventListener('change', resize);
	}, [market]);
	useEffect(() => {
		if (!copied) return;
		const reset = window.setTimeout(() => setCopied(false), 2200);
		return () => clearTimeout(reset);
	}, [copied]);
	function select(next: Intent, open = false) {
		setIntent(next);
		if (open || next.contractId !== intent.contractId || next.direction !== intent.direction)
			setTicketKey((key) => key + 1);
		if (next.contractId !== openBook) setOpenBook(undefined);
		if (open && matchMedia(compact).matches) setSheet(true);
	}
	// Changes made outside the form must not relabel a review or a receipt.
	function changeBookSide(outcome: Outcome) {
		if (outcome === intent.outcome) return;
		setIntent({ contractId: selected.id, direction: intent.direction, outcome });
		setTicketKey((key) => key + 1);
	}
	function trade(next: Intent) {
		select(next, true);
	}
	function pick(id: string) {
		if (id !== selected.id) {
			select({ ...intent, contractId: id, limit: undefined });
			setOpenBook(undefined);
		}
	}
	async function share() {
		const link = location.origin + contractURL(market, selected, intent.outcome);
		try {
			await navigator.clipboard.writeText(link);
			setCopied(true);
			desk.notify('Market link copied');
		} catch {
			setCopy(link);
		}
	}
	const tradeProps = { market, contract: selected, desk, intent, select };
	return (
		<div className="event-layout">
			<article className="event">
				<header className="event-head">
					<Thumb market={market} />
					<div className="event-lead">
						<div className="crumb">
							<a href="/app/markets/">Markets</a>
							<ChevronRight size={13} />
							<a href={categoryURL(market.category)}>{market.category}</a>
						</div>
						<h1>{market.title}</h1>
					</div>
					<div className="event-actions">
						<SaveButton market={market} desk={desk} />
						<button
							type="button"
							className="icon-btn"
							title="Copy market link"
							aria-label="Copy market link"
							onClick={share}
						>
							{copied ? <Check /> : <Share2 />}
						</button>
						<button
							type="button"
							className="icon-btn"
							title="Download chart data"
							aria-label="Download chart data"
							onClick={() => download(historyCSV(series), 'text/csv', `${market.slug}-${range.toLowerCase()}.csv`)}
						>
							<Download />
						</button>
					</div>
				</header>
				<PriceChart key={range} range={range} series={series} selected={selected.id} onSelect={pick} />
				<div className="range-bar">
					<div className="volume" title="Illustrative volume in practice GNOT">
						<strong>{number(volume(market))}</strong> GNOT vol.
					</div>
					<div className="ranges" role="group" aria-label="Chart period">
						{ranges.map((r) => (
							<button key={r} onClick={() => setRange(r)} aria-pressed={r === range}>
								{r === 'ALL' ? 'All' : r}
							</button>
						))}
					</div>
				</div>
				<details className="brief">
					<summary>
						<Sparkles />
						<b>Market brief</b>
						<span>{market.brief}</span>
						<ChevronDown />
					</summary>
					<div>
						<p>{market.rule}</p>
						<a href={market.source.url} rel="noreferrer" target="_blank">
							{market.source.label} <ExternalLink size={14} />
						</a>
					</div>
				</details>
				<section className="contracts" aria-label="Contracts">
					<div className="contracts-head">
						<span>Contract</span>
						{market.contracts.length > 1 ? (
							<button
								onClick={() => setDescending(!descending)}
								aria-label={descending ? 'Chance, sort by deadline' : 'Sort by highest chance'}
								title={descending ? 'Sort by deadline' : 'Sort by highest chance'}
							>
								Chance <ArrowDownUp size={14} />
							</button>
						) : (
							<span>Chance</span>
						)}
						<span className="unit-label">Price in GNOT</span>
					</div>
					{outcomes.map((c) => {
						const active = c.id === selected.id;
						return (
							<div className={`contract-item${active ? ' selected' : ''}`} key={c.id}>
								<div className="contract-row">
									<button
										type="button"
										className="contract-label"
										aria-expanded={openBook === c.id}
										onClick={() => {
											pick(c.id);
											setOpenBook(openBook === c.id ? undefined : c.id);
										}}
										title="View order book"
									>
										<i style={{ backgroundColor: c.color }} />
										{c.label}
										<ChevronDown size={16} />
									</button>
									<span className="chance">
										<strong>{c.chance}%</strong>
										<Change value={c.change} />
									</span>
									<div className="contract-prices">
										{(['yes', 'no'] as const).map((o) => (
											<button
												key={o}
												className={o}
												aria-label={`Buy ${sideName(o)} ${money(c[o])} GNOT, ${c.label}`}
												aria-pressed={active && o === intent.outcome && intent.direction === 'buy'}
												onClick={() => trade({ contractId: c.id, direction: 'buy', outcome: o })}
											>
												{sideName(o)} <span>{money(c[o])}</span>
											</button>
										))}
									</div>
								</div>
								{openBook === c.id && (
									<OrderDepth contract={c} outcome={intent.outcome} trade={trade} setSide={changeBookSide} />
								)}
							</div>
						);
					})}
				</section>
				<Details market={market} contract={selected} />
				<MarketActivity desk={desk} market={market} />
				<section className="related">
					<div>
						<h2>More markets</h2>
						<a href="/app/markets/">
							See all <ArrowRight size={14} />
						</a>
					</div>
					<MarketList events={related} />
				</section>
			</article>
			<aside className="desktop-ticket">
				{!sheet && <TradeTicket key={ticketKey} {...tradeProps} focusEntry={ticketKey > 0} />}
			</aside>
			<div className="mobile-tray">
				<div>
					<span>Trade · {selected.label}</span>
					<strong>{selected.chance}% chance</strong>
				</div>
				<button type="button" onClick={() => setSheet(true)}>
					Trade <ArrowRight size={17} />
				</button>
			</div>
			{sheet && (
				<Modal className="ticket-sheet" title="Trade" close={() => setSheet(false)}>
					<TradeTicket key={ticketKey} {...tradeProps} close={() => setSheet(false)} />
				</Modal>
			)}
			{copy && (
				<Modal title="Share market" close={() => setCopy('')}>
					<input data-focus readOnly aria-label="Market link" value={copy} onFocus={(e) => e.target.select()} />
				</Modal>
			)}
		</div>
	);
}
