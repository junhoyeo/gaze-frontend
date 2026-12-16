import { useEffect, useState } from 'react';
import {
	BookOpen,
	Bookmark,
	BriefcaseBusiness,
	Check,
	ChevronDown,
	ChevronRight,
	CircleHelp,
	RotateCcw,
	Search,
	TrendingUp,
	Wallet,
	X,
} from 'lucide-react';
import { categories, categoryURL, markets, urlFor } from './catalog';
import { money } from './format';
import { availableCash, newAccount } from './trading';
import { categoryIcons, Modal } from './primitives';
import { useDesk, type Desk } from './useDesk';
import { Browse, MarketList } from './Browse';
import { Portfolio } from './Portfolio';
import { EventPage } from './EventPage';
import { asOf } from './market';
import { AppArt } from './AppArt';
import { AppHeader, AppFooter } from './AppHeader';

type Overlay = 'search' | 'account' | 'menu' | null;
const links = [
	{ href: '/app/markets/', label: 'Markets', icon: TrendingUp },
	{ href: '/app/watchlist/', label: 'Watchlist', icon: Bookmark },
	{ href: '/app/portfolio/', label: 'Portfolio', icon: BriefcaseBusiness },
	{ href: '/blog/', label: 'Research', icon: BookOpen },
];

function SearchMarkets({ close }: { close: () => void }) {
	const [query, setQuery] = useState('');
	const matches = markets.filter((m) =>
		`${m.title} ${m.category}`.toLowerCase().includes(query.trim().toLowerCase()),
	);
	return (
		<Modal title="Search markets" close={close} className="search-modal">
			<div className="search-field">
				<Search size={19} />
				<input
					autoComplete="off"
					data-focus
					placeholder="Search markets or categories"
					aria-label="Search markets or categories"
					value={query}
					onKeyDown={(e) => {
						if (e.key === 'Enter' && matches[0]) window.location.assign(urlFor(matches[0]));
					}}
					onChange={(e) => setQuery(e.target.value)}
				/>
				{query && (
					<button type="button" aria-label="Clear search" className="icon-btn" onClick={() => setQuery('')}>
						<X />
					</button>
				)}
			</div>
			<div className="search-results">
				{matches.length ? <MarketList events={matches} /> : <p>No markets found. Try another search.</p>}
			</div>
		</Modal>
	);
}

function Practice({ desk, close }: { desk: Desk; close: () => void }) {
	const [confirm, setConfirm] = useState(false);
	return (
		<Modal title={confirm ? 'Reset practice account?' : 'Practice account'} close={close}>
			{confirm ? (
				<>
					<p>
						This clears your positions, orders and trade history on this device and restores 1,000 GNOT of practice
						funds. Your watchlist stays.
					</p>
					<div className="pair-actions">
						<button className="plain-btn" onClick={() => setConfirm(false)}>
							Keep account
						</button>
						<button
							className="solid-btn negative"
							onClick={() => {
								desk.changeAccount(newAccount);
								desk.notify('Practice account reset');
								close();
							}}
						>
							Reset account
						</button>
					</div>
				</>
			) : (
				<>
					<div className="credit-box">
						<AppArt name="practice" />
						<span>Available to trade</span>
						<strong>{money(availableCash(desk.account))} GNOT</strong>
					</div>
					<p>
						Practice with a simulated balance. Prices, volume, order books and history are examples fixed at{' '}
						{new Date(asOf).toISOString().slice(0, 10)}. There is no wallet connection and no transaction leaves this
						browser.
					</p>
					<p>
						Each share pays 1 practice GNOT if its side wins. Quotes use sample depth that resets after each trade.
						Unfilled limits reserve funds or shares until you cancel them. There is no automatic settlement.
					</p>
					<p>
						{desk.unsaved
							? 'Storage is unavailable. Changes last only until you leave this page.'
							: 'Your positions, orders and watchlist are stored only in this browser.'}
					</p>
					<a className="solid-btn" href="/app/portfolio/">
						View portfolio <ChevronRight size={18} />
					</a>
					<button className="reset-link" onClick={() => setConfirm(true)}>
						<RotateCcw size={15} />
						Reset practice account
					</button>
				</>
			)}
		</Modal>
	);
}

export function MarketApp({ route }: { route: string }) {
	const desk = useDesk();
	const [overlay, setOverlay] = useState<Overlay>(null);
	const [category, setCategory] = useState('');
	const market = markets.find((m) => m.slug === route);
	const active = market?.category ?? category;
	const onMarkets = !!market || route === 'markets';
	const close = () => setOverlay(null);
	useEffect(() => {
		const filter = new URLSearchParams(location.search).get('category');
		if (route === 'markets' && filter && categories.includes(filter)) setCategory(filter);
		function key(e: KeyboardEvent) {
			if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !document.querySelector('dialog[open]')) {
				e.preventDefault();
				setOverlay('search');
			}
		}
		window.addEventListener('keydown', key);
		return () => window.removeEventListener('keydown', key);
	}, [route]);
	const linkActive = (url: string) => (url === '/app/markets/' ? onMarkets : url === `/app/${route}/`);
	return (
		<>
			<a href="#page" className="skip-link">
				Skip to content
			</a>
			<AppHeader mode="practice" modeInTitle={route === 'portfolio' || route === 'watchlist'} counterpart={route === 'portfolio' ? 'portfolio' : 'markets'} links={links.map(link => ({ ...link, active: linkActive(link.href) }))} onSearch={() => setOverlay('search')} onMenu={() => setOverlay('menu')} account={
					<button className="account practice-balance" onClick={() => setOverlay('account')} aria-haspopup="dialog">
						<Wallet size={16} aria-hidden="true" />
						<span className="sr-only">Practice account settings</span>
						<span className="balance">
							{desk.ready ? money(availableCash(desk.account)) : '—'} <span>GNOT</span>
						</span>
						<ChevronDown size={15} />
					</button>
			} secondary={route === 'markets' &&
					<nav className="category-nav" aria-label="Market categories">
						<a
							href="/app/markets/"
							className={route === 'markets' && !category ? 'current' : ''}
							aria-current={route === 'markets' && !category ? 'page' : undefined}
						>
							<TrendingUp />
							Trending
						</a>
						{categories.map((c) => {
							const Icon = categoryIcons[c];
							return (
								<a
									key={c}
									aria-current={active === c ? 'location' : undefined}
									className={active === c ? 'current' : ''}
									href={categoryURL(c)}
								>
									<Icon />
									{c}
								</a>
							);
						})}
					</nav>
			} />
			{desk.unsaved && (
				<div role="alert" className="unsaved">
					Storage unavailable. Changes will be lost when you leave this page.
				</div>
			)}
			<main className="wrap" id="page" tabIndex={-1}>
				{market ? (
					<EventPage market={market} desk={desk} />
				) : route === 'portfolio' ? (
					<Portfolio desk={desk} />
				) : (
					<Browse watchlist={route === 'watchlist'} category={category} desk={desk} />
				)}
			</main>
			<AppFooter actions={<button onClick={() => setOverlay('account')}><CircleHelp size={16} /> How it works</button>}>Practice markets. No real funds.</AppFooter>
			{overlay === 'search' && <SearchMarkets close={close} />}
			{overlay === 'account' && <Practice desk={desk} close={close} />}
			{overlay === 'menu' && (
				<Modal title="Menu" close={close} className="menu-modal">
					<nav aria-label="Main">
						{links.map(({ icon: Icon, ...l }) => (
							<a key={l.href} href={l.href} aria-current={linkActive(l.href) ? 'location' : undefined}>
								<Icon size={20} />
								{l.label}
								<ChevronRight size={16} />
							</a>
						))}
					</nav>
					<button className="menu-balance" onClick={() => setOverlay('account')}>
						Practice balance <b>{money(availableCash(desk.account))} GNOT</b>
						<ChevronRight size={16} />
					</button>
				</Modal>
			)}
			<div role="status">
				{desk.toast && (
					<div className="toast">
						<Check size={17} />
						{desk.toast}
					</div>
				)}
			</div>
		</>
	);
}
