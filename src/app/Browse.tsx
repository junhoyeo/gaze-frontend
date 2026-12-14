import { useState } from 'react';
import { ArrowRight, Bookmark, ChevronRight, Search, X } from 'lucide-react';
import { markets, urlFor, volume, categoryURL } from './catalog';
import { number, contractURL } from './format';
import type { Market } from './market';
import { Change, Thumb } from './primitives';
import type { Desk } from './useDesk';

export function MarketList({ events }: { events: Market[] }) {
	return (
		<ul className="market-list">
			{events.map((m) => (
				<li key={m.slug}>
					<a href={urlFor(m)}>
						<Thumb market={m} />
						<div className="list-body">
							<strong>{m.title}</strong>
							<span>
								{m.contracts[0].label} · {m.category}
							</span>
						</div>
						<b>{m.contracts[0].chance}%</b>
						<ChevronRight size={16} />
					</a>
				</li>
			))}
		</ul>
	);
}

export function SaveButton({ market, desk }: { market: Market; desk: Desk }) {
	const saved = desk.saved.includes(market.slug);
	const label = saved ? 'Remove from watchlist' : 'Save to watchlist';
	return (
		<button
			type="button"
			className="icon-btn save"
			aria-pressed={saved}
			aria-label={label}
			title={label}
			onClick={() => desk.toggleSaved(market.slug)}
		>
			<Bookmark fill={saved ? 'currentColor' : 'none'} />
		</button>
	);
}

export function Browse({ watchlist, category, desk }: { watchlist: boolean; category: string; desk: Desk }) {
	const [query, setQuery] = useState('');
	const [sort, setSort] = useState('volume');
	const events = markets.filter(
		(m) =>
			(!watchlist || desk.saved.includes(m.slug)) &&
			(!category || m.category === category) &&
			`${m.title} ${m.category}`.toLowerCase().includes(query.trim().toLowerCase()),
	);
	const movement = (market: Market) => Math.max(...market.contracts.map((c) => Math.abs(c.change)));
	events.sort((a, b) => (sort === 'volume' ? volume(b) - volume(a) : movement(b) - movement(a)));
	return (
		<section className="directory">
			<header className="title-line">
				<h1>{watchlist ? 'Watchlist' : category || 'Trending markets'}</h1>
				{category && (
					<a className="all-link" href="/app/markets/">
						All markets <X size={16} />
					</a>
				)}
			</header>
			<div className="filter-row">
				<label className="search-field">
					<Search size={17} />
					<input
						aria-label={watchlist ? 'Filter watchlist' : 'Filter markets'}
						type="search"
						value={query}
						placeholder={watchlist ? 'Filter watchlist' : 'Filter markets'}
						onChange={(e) => setQuery(e.target.value)}
					/>
				</label>
				<select value={sort} aria-label="Sort markets" onChange={(e) => setSort(e.target.value)}>
					<option value="volume">Most volume</option>
					<option value="change">Biggest movers</option>
				</select>
			</div>
			{!events.length ? (
				<div className="empty-state">
					{watchlist && !desk.saved.length ? (
						<>
							<Bookmark />
							<h2>{desk.ready ? 'Your watchlist is empty' : 'Loading watchlist'}</h2>
							<p>Save a market to track its prices here.</p>
							<a className="solid-btn" href="/app/markets/">
								Explore markets <ArrowRight size={16} />
							</a>
						</>
					) : (
						<>
							<Search />
							<h2>No matches</h2>
							<button className="plain-btn" onClick={() => setQuery('')}>
								Clear search
							</button>
						</>
					)}
				</div>
			) : (
				<div className="market-grid">
					{events.map((m) => (
						<article className="market-card" key={m.slug}>
							<header>
								<Thumb market={m} />
								<a href={categoryURL(m.category)} className="eyebrow">
									{m.category}
								</a>
								<SaveButton market={m} desk={desk} />
							</header>
							<h2>
								<a href={urlFor(m)}>{m.title}</a>
							</h2>
							{m.contracts.map((c) => (
								<a className="card-price" href={contractURL(m, c)} key={c.id}>
									<span style={{ backgroundColor: c.color }} />
									{c.label}
									<b>{c.chance}%</b>
									<Change value={c.change} />
								</a>
							))}
							<footer>
								<span>{number(volume(m))} GNOT vol.</span>
								<a href={urlFor(m)}>
									Trade <ArrowRight size={14} />
								</a>
							</footer>
						</article>
					))}
				</div>
			)}
		</section>
	);
}
