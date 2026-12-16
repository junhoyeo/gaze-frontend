import { useState } from 'react';
import { ArrowRight, BriefcaseBusiness, History, ListFilter, X } from 'lucide-react';
import type { Desk } from './useDesk';
import { AppArt } from './AppArt';
import { ModeSwitch } from './AppHeader';
import { Thumb } from './primitives';
import { availableCash, availableShares, book, cancel, type Account } from './trading';
import { money, contractURL, number, sideName, marketFor, tradeTime } from './format';
import type { Outcome } from './market';

function EmptyPortfolio({ art, title, children }: {
	art: 'positions' | 'orders' | 'activity';
	title: string;
	children: string;
}) {
	return (
		<div className="empty-state">
			<AppArt name={art} />
			<h2>{title}</h2>
			<p>{children}</p>
			<a className="solid-btn" href="/app/markets/">
				Explore markets <ArrowRight size={16} />
			</a>
		</div>
	);
}

function ContractName({ id, side }: { id: string; side: Outcome }) {
	const { market, contract } = marketFor(id);
	return (
		<a className="contract-name" href={contractURL(market, contract, side)}>
			<Thumb market={market} />
			<div>
				<strong>{market.title}</strong>
				<span>
					<b className={side}>{sideName(side)}</b> · {contract.label}
				</span>
			</div>
		</a>
	);
}

export function Activity({ account, ids }: { account: Account; ids?: string[] }) {
	const fills = account.fills.filter((f) => !ids || ids.includes(f.contractId)).reverse();
	if (!fills.length) {
		const copy = 'Your completed trades will appear here.';
		return ids ? <p className="empty-copy">{copy}</p> : <EmptyPortfolio art="activity" title="No trades yet">{copy}</EmptyPortfolio>;
	}
	return (
		<ul className="records">
			{fills.map((f) => (
				<li key={f.id}>
					<ContractName id={f.contractId} side={f.outcome} />
					<div className="record-amount">
						<strong>
							{f.direction === 'buy' ? 'Bought' : 'Sold'} {number(f.shares)} × {money(f.price)}
						</strong>
						<span>{tradeTime(f.time)}</span>
					</div>
					<div className="record-net">
						<strong>
							{f.direction === 'buy' ? '−' : '+'}
							{money(f.price * f.shares)} GNOT
						</strong>
						{f.pnl !== null && (
							<span className={f.pnl >= 0 ? 'yes' : 'no'}>
								{f.pnl >= 0 ? '+' : ''}
								{money(f.pnl)} realized
							</span>
						)}
					</div>
				</li>
			))}
		</ul>
	);
}

export function OpenOrders({ desk, ids }: { desk: Desk; ids?: string[] }) {
	const orders = desk.account.orders.filter((o) => !ids || ids.includes(o.contractId)).reverse();
	if (!orders.length) {
		const copy = 'Unfilled limit orders appear here.';
		return ids ? <p className="empty-copy">No open orders. {copy}</p> : <EmptyPortfolio art="orders" title="No open orders">{copy}</EmptyPortfolio>;
	}
	return (
		<ul className="records">
			{orders.map((o) => (
				<li key={o.id}>
					<ContractName id={o.contractId} side={o.outcome} />
					<div className="record-amount">
						<strong>
							{o.direction === 'buy' ? 'Buy' : 'Sell'} {number(o.shares)} × {money(o.price)}
						</strong>
						<span>
							{o.direction === 'buy' ? `${money(o.shares * o.price)} GNOT` : `${number(o.shares)} shares`} reserved
						</span>
					</div>
					<button
						className="plain-btn"
						aria-label={`Cancel ${sideName(o.outcome)} order for ${o.shares} shares`}
						onClick={() => {
							desk.changeAccount((a) => cancel(a, o.id));
							desk.notify('Order canceled');
						}}
					>
						<X size={16} />
						Cancel
					</button>
				</li>
			))}
		</ul>
	);
}

function positionValue(p: Account['positions'][number]) {
	const { contract } = marketFor(p.contractId);
	return book(contract, p.outcome).bids[0].price * p.shares;
}

function Holdings({ desk }: { desk: Desk }) {
	const { account } = desk;
	if (!account.positions.length)
		return (
			<EmptyPortfolio art="positions" title="No positions yet">
				Buy YES or NO shares in a practice market to track their value here.
			</EmptyPortfolio>
		);
	return (
		<>
			<ul className="records">
				{account.positions.map((p) => {
					const { market, contract } = marketFor(p.contractId);
					const mark = positionValue(p);
					const pnl = mark - p.cost;
					const free = availableShares(account, p.contractId, p.outcome);
					return (
						<li key={p.contractId + p.outcome}>
							<ContractName id={p.contractId} side={p.outcome} />
							<div className="record-amount">
								<strong>{number(p.shares)} shares</strong>
								<span>{(p.cost / p.shares / 100).toFixed(3)} avg. price</span>
							</div>
							<div className="record-net">
								<strong>{money(mark)} GNOT</strong>
								<span className={pnl < 0 ? 'no' : 'yes'}>
									{pnl > 0 ? '+' : ''}
									{money(pnl)} P&amp;L
								</span>
							</div>
							{free > 0 ? (
								<a className="plain-btn" href={`${contractURL(market, contract, p.outcome)}&action=sell`}>
									Sell
									<ArrowRight size={15} />
								</a>
							) : (
								<span className="restrained">Reserved</span>
							)}
						</li>
					);
				})}
			</ul>
			<p className="detail-caption">Values use the best bid. A sale can fill at multiple prices.</p>
		</>
	);
}

export function Portfolio({ desk }: { desk: Desk }) {
	const [tab, setTab] = useState('Positions');
	const { account } = desk;
	const heading = (
		<header className="title-line">
			<h1>Portfolio</h1>
			<ModeSwitch mode="practice" counterpart="portfolio" />
			<span className="eyebrow">Simulated GNOT</span>
		</header>
	);
	if (!desk.ready)
		return (
			<section className="directory portfolio" aria-busy="true">
				{heading}
				<p className="empty-copy">Loading practice account…</p>
			</section>
		);
	const available = availableCash(account);
	const marked = account.positions.reduce((v, p) => v + positionValue(p), 0);
	const realized = account.fills.reduce((v, f) => v + (f.pnl ?? 0), 0);
	const tabs = [
		{ title: 'Positions', icon: BriefcaseBusiness },
		{ title: 'Open orders', icon: ListFilter },
		{ title: 'Activity', icon: History },
	];
	return (
		<section className="directory portfolio">
			{heading}
			<dl className="overview" aria-label="Simulated balances in GNOT">
				<div>
					<dt>Portfolio value</dt>
					<dd>{money(account.cash + marked)}</dd>
				</div>
				<div>
					<dt>Available cash</dt>
					<dd>{money(available)}</dd>
				</div>
				<div>
					<dt>Reserved cash</dt>
					<dd>{money(account.cash - available)}</dd>
				</div>
				<div>
					<dt>Realized P&amp;L</dt>
					<dd className={realized === 0 ? '' : realized > 0 ? 'yes' : 'no'}>
						{realized > 0 ? '+' : ''}
						{money(realized)}
					</dd>
				</div>
			</dl>
			<div className="section-tabs">
				{tabs.map(({ title, icon: Icon }) => (
					<button key={title} aria-pressed={tab === title} onClick={() => setTab(title)}>
						<Icon size={16} />
						{title}
						{title === 'Open orders' && !!account.orders.length && ` (${account.orders.length})`}
					</button>
				))}
			</div>
			{tab === 'Positions' ? (
				<Holdings desk={desk} />
			) : tab === 'Open orders' ? (
				<OpenOrders desk={desk} />
			) : (
				<Activity account={account} />
			)}
		</section>
	);
}
