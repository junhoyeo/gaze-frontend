import { useLayoutEffect, useRef, useState, type SubmitEvent } from 'react';
import { ArrowLeft, ArrowRight, Check, ChevronDown, CircleHelp, Minus, Plus, X } from 'lucide-react';
import { book, quote, availableCash, availableShares, place, type Draft, type Quote } from './trading';
import type { Contract, Direction, Market, Outcome } from './market';
import type { Desk } from './useDesk';
import { dayLabel, hundredths, money, number, sideName } from './format';

export interface Intent {
	contractId: string;
	outcome: Outcome;
	direction: Direction;
	limit?: number;
}

export type TicketFocus = 'contract' | 'direction' | 'amount';

interface TicketProps {
	market: Market;
	contract: Contract;
	desk: Desk;
	intent: Intent;
	select: (intent: Intent, focus?: TicketFocus) => void;
	close?: () => void;
	focus?: TicketFocus;
}

function numeric(text: string, isBudget: boolean) {
	if (isBudget) return hundredths(text);
	return /^\d+$/.test(text) && Number.isSafeInteger(Number(text)) ? Number(text) : null;
}

export function TradeTicket({ market, contract: c, desk, intent, select, close, focus }: TicketProps) {
	const { account } = desk;
	const { outcome, direction } = intent;
	const buying = direction === 'buy';
	const side = sideName(outcome);
	const [mode, setMode] = useState<Draft['mode']>(intent.limit ? 'limit' : buying ? 'amount' : 'shares');
	const [text, setText] = useState('');
	const [price, setPrice] = useState(
		money(intent.limit ?? (buying ? c[outcome] : 100 - c[outcome === 'yes' ? 'no' : 'yes'])),
	);
	const [review, setReview] = useState(false);
	const [receipt, setReceipt] = useState<Quote>();
	const [warning, setWarning] = useState('');
	const [showWhy, setShowWhy] = useState(false);
	const panel = useRef<HTMLElement>(null);
	const returning = useRef(false);
	useLayoutEffect(() => {
		// Browsing contracts and inspecting depth should leave keyboard focus where it was.
		const targets = {
			contract: '.ticket-contract select',
			direction: '.trade-tabs [aria-pressed="true"]',
			amount: '#order-size',
		};
		const entry = returning.current ? 'amount' : focus;
		const target = receipt ? 'h3' : review ? '.review-back' : entry && targets[entry];
		if (target) panel.current?.querySelector<HTMLElement>(target)?.focus();
		returning.current = review || !!receipt;
	}, [review, receipt, focus]);
	const budget = mode === 'amount';
	const limitOrder = mode === 'limit';
	const liquid = availableCash(account);
	const held = availableShares(account, c.id, outcome);
	const { asks, bids } = book(c, outcome);
	const levels = buying ? asks : bids;
	const lastPrice = levels[0].price;
	const amount = numeric(text, budget);
	const limit = hundredths(price);
	const draft: Draft = {
		outcome,
		direction,
		mode,
		quantity: amount ?? 0,
		...(limitOrder && limit !== null ? { limit } : {}),
	};
	const plan = quote(account, c, draft);
	const q = receipt ?? plan;
	const error =
		warning ||
		(limitOrder && (!limit || limit > 99)
			? 'Set a limit between 0.01 and 0.99.'
			: text === ''
				? ''
				: amount === null
					? budget
						? 'Enter an amount with up to two decimals.'
						: 'Enter a whole number of shares.'
					: plan.error);
	const maxSell = limitOrder
		? held
		: Math.min(
				held,
				bids.reduce((size, l) => size + l.size, 0),
			);
	const locked = !desk.ready || !amount || !!error || !!plan.error;
	const cap = () => {
		if (!buying) return maxSell;
		if (limitOrder && (!limit || limit >= 100)) return 0;
		let cash = liquid,
			size = 0,
			total = 0;
		for (const l of asks) {
			if (limitOrder && limit && l.price > limit) break;
			const n = Math.min(l.size, Math.floor(cash / l.price));
			cash -= n * l.price;
			size += n;
			total += n * l.price;
		}
		if (limitOrder && limit) return size + Math.floor(cash / limit);
		return budget ? total : size;
	};
	const maximum = cap();
	function changePrice(value: string) {
		setPrice(value);
		setWarning('');
	}
	function changeAmount(value: string) {
		setText(value);
		setWarning('');
	}
	function quick(size: number) {
		const n = size ? (amount ?? 0) + size * (budget ? 100 : 1) : maximum;
		changeAmount(budget ? (n / 100).toFixed(2).replace(/\.00$/, '') : String(n));
	}
	function submit(e: SubmitEvent<HTMLFormElement>) {
		e.preventDefault();
		if (locked) {
			setReview(false);
			return;
		}
		if (!review) {
			setReview(true);
			return;
		}
		try {
			desk.changeAccount((latest) => place(latest, c, draft, Date.now()));
			setReceipt(plan);
		} catch (error) {
			setWarning(error instanceof Error ? error.message : 'Order could not be placed.');
			setReview(false);
		}
	}
	function setKind(action: Direction) {
		if (action !== direction) select({ contractId: c.id, outcome, direction: action }, 'direction');
	}
	function switchMode(next: Draft['mode']) {
		setMode(next);
		changeAmount('');
	}
	const badge = <span className={outcome}>{side}</span>;
	const receiptTitle = q.resting ? (q.filled ? 'Partially filled' : 'Limit order placed') : 'Order filled';
	const buttonText = buying ? 'Buy' : 'Sell';
	return (
		<section
			ref={panel}
			className={`ticket ${outcome === 'yes' ? 'positive' : 'negative'}`}
			aria-label="Order ticket"
		>
			{receipt ? (
				<div className="receipt">
					<span className="success-icon">
						<Check size={29} />
					</span>
					<h3 tabIndex={-1}>{receiptTitle}</h3>
					<div className="eyebrow">Practice trade</div>
					<p>{market.title}</p>
					<strong>
						{c.label} · {badge}
					</strong>
					<dl className="summary">
						{q.filled > 0 && (
							<div>
								<dt>{buying ? 'Bought' : 'Sold'}</dt>
								<dd>{number(q.filled)} shares</dd>
							</div>
						)}
						{q.filled > 0 && (
							<div>
								<dt>{buying ? 'Cost' : 'Received'}</dt>
								<dd>{money(q.cost)} GNOT</dd>
							</div>
						)}
						{q.resting > 0 && limit !== null && (
							<div>
								<dt>Open at {money(limit)}</dt>
								<dd>{number(q.resting)} shares</dd>
							</div>
						)}
						<div>
							<dt>Available cash</dt>
							<dd>{money(liquid)} GNOT</dd>
						</div>
					</dl>
					<a className="solid-btn" href="/app/portfolio/">
						View portfolio <ArrowRight size={18} />
					</a>
					<button
						className="reset-link"
						onClick={() => {
							if (close) close();
							else {
								setReceipt(undefined);
								setReview(false);
								changeAmount('');
							}
						}}
					>
						Done
					</button>
				</div>
			) : (
				<form onSubmit={submit}>
					<div className="ticket-top">
						{review ? (
							<button
								type="button"
								className="review-back"
								aria-label="Review order, back to editing"
								onClick={() => setReview(false)}
							>
								<ArrowLeft size={18} />
								Review order
							</button>
						) : (
							<>
								<div className="trade-tabs">
									{(['buy', 'sell'] as const).map((action) => (
										<button
											key={action}
											type="button"
											aria-pressed={direction === action}
											onClick={() => setKind(action)}
										>
											{action === 'buy' ? 'Buy' : 'Sell'}
										</button>
									))}
								</div>
								<label className="picker">
									<select
										aria-label="Order type"
										value={mode}
										onChange={(e) => switchMode(e.target.value as Draft['mode'])}
									>
										{buying && <option value="amount">GNOT</option>}
										<option value="shares">Shares</option>
										<option value="limit">Limit</option>
									</select>
									<ChevronDown size={14} />
								</label>
							</>
						)}
						{close && (
							<button className="icon-btn" type="button" onClick={close} aria-label="Close ticket">
								<X />
							</button>
						)}
					</div>
					<div className="ticket-body">
						<div className="ticket-question">{market.title}</div>
						{review ? (
							<h3 className="ticket-contract">
								{buttonText} {badge} · {c.label}
							</h3>
						) : (
							<label className="ticket-contract picker">
								<select
									aria-label="Select contract"
									value={c.id}
									onChange={(e) => select({ contractId: e.target.value, outcome, direction }, 'contract')}
								>
									{market.contracts.map((option) => (
										<option key={option.id} value={option.id}>
											{option.label}
										</option>
									))}
								</select>
								<ChevronDown size={16} />
							</label>
						)}
						{!review && (
							<>
								<div className="select-side">
									{(['yes', 'no'] as const).map((o) => {
										const rate = buying ? c[o] : 100 - c[o === 'yes' ? 'no' : 'yes'];
										return (
											<button
												key={o}
												type="button"
												className={o}
												aria-pressed={o === outcome}
												onClick={() => {
													if (o === outcome) return;
													changePrice(money(rate));
													select({ direction, outcome: o, contractId: c.id });
												}}
											>
												{sideName(o)} <b>{money(rate)}</b>
											</button>
										);
									})}
								</div>
								{limitOrder && (
									<div className="amount-input">
										<label htmlFor="limit-price">Limit price</label>
										<div className="price-input">
											<button
												type="button"
												aria-label="Decrease limit price"
												disabled={!limit || limit <= 1}
												onClick={() => changePrice(money((limit ?? 2) - 1))}
											>
												<Minus size={14} />
											</button>
											<input
												id="limit-price"
												type="text"
												inputMode="decimal"
												maxLength={12}
												value={price}
												onChange={(e) => changePrice(e.target.value)}
											/>
											<button
												type="button"
												aria-label="Increase limit price"
												disabled={!!limit && limit >= 99}
												onClick={() => changePrice(money((limit ?? 0) + 1))}
											>
												<Plus size={14} />
											</button>
										</div>
									</div>
								)}
								<div className="amount-input">
									<label htmlFor="order-size">{budget ? 'Amount' : 'Shares'}</label>
									<input
										id="order-size"
										inputMode={budget ? 'decimal' : 'numeric'}
										type="text"
										autoComplete="off"
										maxLength={12}
										placeholder={budget ? '0.00' : '0'}
										value={text}
										onChange={(e) => changeAmount(e.target.value)}
										aria-invalid={!!error}
									/>
									{budget && <span>GNOT</span>}
								</div>
								<div className="shortcuts">
									{[1, 10, 50, 100, 0].map((value) => (
										<button
											key={value}
											type="button"
											disabled={!desk.ready || (!buying && held === 0) || (value === 0 && maximum === 0)}
											onClick={() => quick(value)}
										>
											{value ? `+${value}` : 'Max'}
										</button>
									))}
								</div>
								<div className="available">
									<span>Available</span>
									<span>
										{!desk.ready ? '—' : buying ? `${money(liquid)} GNOT` : `${number(held)} ${side} shares`}
									</span>
								</div>
							</>
						)}
						{error && (
							<p role="alert" className="input-error">
								{error}
							</p>
						)}
						{desk.ready && buying && maximum === 0 && !review && !error && (
							<p className="empty-copy">Not enough available cash to buy one {side} share.</p>
						)}
						{desk.ready && !buying && held === 0 && !review && !error && (
							<p className="empty-copy">You have no available {side} shares for this contract.</p>
						)}
						<dl className="summary" aria-live="polite">
							<div>
								<dt>{limitOrder ? 'Limit price' : 'Average price'}</dt>
								<dd>
									{limitOrder
										? limit
											? money(limit)
											: '—'
										: !locked && q.shares
											? (q.total / q.shares / 100).toFixed(3)
											: money(lastPrice)}{' '}
									GNOT
								</dd>
							</div>
							<div>
								<dt>Shares</dt>
								<dd>{locked ? '0' : number(q.shares)}</dd>
							</div>
							{buying && (
								<div>
									<dt>{q.resting ? 'Cost + reserved' : 'Total cost'}</dt>
									<dd>{locked ? '0.00' : money(q.total)} GNOT</dd>
								</div>
							)}
							{!locked && q.resting > 0 && (
								<div>
									<dt>Fill now / resting</dt>
									<dd>
										{number(q.filled)} / {number(q.resting)}
									</dd>
								</div>
							)}
							<div className="payout">
								<dt>
									{buying ? 'Max payout' : q.resting ? 'Min. proceeds if filled' : 'Proceeds'}
									<button
										type="button"
										aria-label="Explain payout"
										aria-expanded={showWhy}
										onClick={() => setShowWhy(!showWhy)}
									>
										<CircleHelp size={14} />
									</button>
								</dt>
								<dd>
									{locked ? '0.00' : money(buying ? q.shares * 100 : q.total)} <span>GNOT</span>
								</dd>
							</div>
						</dl>
						{showWhy && (
							<p className="fineprint">
								{buying
									? `One practice GNOT per winning share if fully filled. Contract closes ${dayLabel(c.closes)} UTC. No automatic settlement.`
									: 'Proceeds use the simulated bid levels. Unfilled shares earn nothing until sold.'}
							</p>
						)}
						{limitOrder && (
							<p className="fineprint">
								{review && q.resting > 0
									? `${number(q.resting)} ${q.resting === 1 ? 'share' : 'shares'} will remain open. `
									: ''}
								This sample book resets after each trade. Open orders never fill later and reserve{' '}
								{buying ? 'cash' : 'shares'} until canceled.
							</p>
						)}
						{review && <p className="fineprint">Simulated trade only. No fees, wallet or real funds.</p>}
						<button className="solid-btn trade-cta" type="submit" disabled={locked}>
							{review ? `Confirm practice ${direction}` : 'Review order'}
							<ArrowRight size={18} />
						</button>
					</div>
				</form>
			)}
		</section>
	);
}
