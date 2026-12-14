import type { Contract, Direction, Outcome } from './market';
import { money, sideName as title } from './format';

/*
 * Practice trading against example order depth. Money is integer hundredths of a practice GNOT, shares
 * are whole, and one share pays 100 if its outcome happens. There are no fees and no settlement.
 *
 * The example book stands in for other traders. It is rebuilt in full from the contract prices for every
 * quote, so a trade never uses it up, and it never trades with a resting order. A resting order holds its
 * cash (buys) or shares (sells) until it is cancelled, and an order that would trade with one of the
 * account's own resting orders is refused. Yes and No positions on one contract are kept apart, not
 * netted, and a sale realizes profit or loss against the average cost of the shares held.
 */

export type Level = { price: number; size: number };

export type Draft = {
	outcome: Outcome;
	direction: Direction;
	mode: 'amount' | 'shares' | 'limit';
	/** Hundredths of GNOT to spend in amount mode, which only buys. Whole shares otherwise. */
	quantity: number;
	/** Limit price from 1 to 99, used in limit mode. */
	limit?: number;
};

/** Shares held in one outcome of one contract, including shares that resting sells hold back, and their cost. */
export type Position = { contractId: string; outcome: Outcome; shares: number; cost: number };

/** The unfilled part of a limit order. */
export type Order = {
	id: string;
	time: number;
	contractId: string;
	outcome: Outcome;
	direction: Direction;
	price: number;
	shares: number;
};

/** Shares traded at one price. `pnl` is a sale's proceeds minus the average cost of the shares sold, and null for a buy. */
export type Fill = {
	id: string;
	order: string;
	time: number;
	contractId: string;
	outcome: Outcome;
	direction: Direction;
	price: number;
	shares: number;
	pnl: number | null;
};

export type Account = {
	/** Settled cash, including the cash that resting buys hold back. */
	cash: number;
	positions: Position[];
	/** Resting orders, oldest first. */
	orders: Order[];
	/** Trades, oldest first. */
	fills: Fill[];
	/** Orders placed so far. The next order is `o${seq + 1}`. */
	seq: number;
};

export type Quote = {
	error: string | null;
	/** The shares requested, or the shares the amount buys, including any resting part. */
	shares: number;
	filled: number;
	resting: number;
	/** The most a buy costs, or the least a sale returns, counting the resting part at its limit. */
	total: number;
	/** What the filled part costs or returns now. */
	cost: number;
	/** Shares taken at each price, best price first. */
	levels: Level[];
};

const PAYOUT = 100;
const START = 100_000;
/** Notional depth in hundredths of a practice GNOT at five levels on the cheaper outcome. */
const DEPTH = [10_000, 20_000, 30_000, 40_000, 50_000];

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const gnot = (hundredths: number) => `${money(hundredths)} GNOT`;

/** The example book for one outcome. Asks rise and bids fall from index 0, the best price on each side. */
export function book(contract: Contract, outcome: Outcome): { asks: Level[]; bids: Level[] } {
	// Quote the same total shares on both outcomes so one practice order can
	// also close the resulting position. Combine levels at the 0.99 boundary.
	const cheaper = Math.min(contract.yes, contract.no);
	const offers = (best: number) => {
		const levels: Level[] = [];
		for (const [i, value] of DEPTH.entries()) {
			const size = Math.round(value / (cheaper + i));
			if (best + i < PAYOUT) levels.push({ price: best + i, size });
			else levels[levels.length - 1].size += size;
		}
		return levels;
	};
	return {
		asks: offers(contract[outcome]),
		// A bid for one outcome is an offer of the other at the complementary price.
		bids: offers(contract[outcome === 'yes' ? 'no' : 'yes']).map((l) => ({ price: PAYOUT - l.price, size: l.size })),
	};
}

export function newAccount(): Account {
	return { cash: START, positions: [], orders: [], fills: [], seq: 0 };
}

export function availableCash(account: Account): number {
	return account.cash - sum(account.orders.map((o) => (o.direction === 'buy' ? o.price * o.shares : 0)));
}

export function availableShares(account: Account, contractId: string, outcome: Outcome): number {
	const same = (p: Position | Order) => p.contractId === contractId && p.outcome === outcome;
	const held = account.positions.find(same)?.shares ?? 0;
	return held - sum(account.orders.map((o) => (o.direction === 'sell' && same(o) ? o.shares : 0)));
}

export function quote(account: Account, contract: Contract, draft: Draft): Quote {
	const { outcome, direction, mode, quantity } = draft;
	const limit = mode === 'limit' ? (draft.limit ?? 0) : 0;
	const buy = direction === 'buy';
	const name = title(outcome);
	const fail = (error: string): Quote => ({ error, shares: 0, filled: 0, resting: 0, total: 0, cost: 0, levels: [] });
	if (!Number.isSafeInteger(quantity) || quantity <= 0)
		return fail(
			mode === 'amount' ? 'Enter an amount above zero with at most two decimals.' : 'Enter a whole number of shares above zero.',
		);
	if (mode === 'amount' && !buy) return fail('Sales are entered in shares, not as an amount.');
	if (mode === 'limit' && !(Number.isInteger(limit) && limit >= 1 && limit < PAYOUT))
		return fail('Enter a limit price from 0.01 to 0.99 GNOT.');

	// Take each price in turn, best first. `left` is cash in amount mode and shares otherwise.
	const side = book(contract, outcome)[buy ? 'asks' : 'bids'];
	const levels: Level[] = [];
	let left = quantity;
	for (const { price, size } of side) {
		if (mode === 'limit' && (buy ? price > limit : price < limit)) break;
		const take = Math.min(size, mode === 'amount' ? Math.floor(left / price) : left);
		if (take > 0) levels.push({ price, size: take });
		left -= mode === 'amount' ? take * price : take;
		if (take < size) break;
	}
	const filled = sum(levels.map((l) => l.size));
	const cost = sum(levels.map((l) => l.price * l.size));
	const resting = mode === 'limit' ? left : 0;
	const total = cost + resting * limit;
	const result = (error: string | null): Quote => ({
		error,
		shares: mode === 'amount' ? filled : quantity,
		filled,
		resting,
		total,
		cost,
		levels,
	});

	const cash = availableCash(account);
	const free = availableShares(account, contract.id, outcome);
	const needs = (amount: number) => `This order needs ${gnot(amount)}, but only ${gnot(cash)} is available.`;
	if (!buy && quantity > free) return result(`You have ${free} ${name} shares available to sell.`);
	if (mode === 'amount' && quantity > cash) return result(needs(quantity));
	if (mode === 'amount' && filled === 0) return result(`This amount is too small to buy one ${name} share.`);
	// Change smaller than the next price stays as cash. Anything the whole book cannot absorb is refused.
	if (mode !== 'limit' && left > 0 && filled === sum(side.map((l) => l.size)))
		return result(
			mode === 'amount'
				? `The book offers ${filled} ${name} shares for ${gnot(cost)} in all. Lower the amount or set a limit price.`
				: `Only ${filled} ${name} shares are ${buy ? 'offered' : 'bid for'}. Lower the quantity or set a limit price.`,
		);
	if (buy && total > cash) return result(needs(total));

	// Compare in Yes terms: buying Yes or selling No bids for Yes, while selling Yes or buying No offers it.
	const bidsYes = (o: Outcome, d: Direction) => (o === 'yes') === (d === 'buy');
	const yesPrice = (o: Outcome, price: number) => (o === 'yes' ? price : PAYOUT - price);
	const bidding = bidsYes(outcome, direction);
	// The furthest price this order reaches: its limit if part of it rests, otherwise its last fill.
	const furthest = yesPrice(outcome, resting > 0 ? limit : levels[levels.length - 1].price);
	const own = account.orders.find((o) => {
		if (o.contractId !== contract.id || bidsYes(o.outcome, o.direction) === bidding) return false;
		const price = yesPrice(o.outcome, o.price);
		return bidding ? furthest >= price : furthest <= price;
	});
	if (!own) return result(null);
	const order = `${own.direction} ${title(own.outcome)} at ${gnot(own.price)}`;
	return result(`This would trade with your own order to ${order}. Cancel that order first.`);
}

/** Places an order on a copy of the account. Throws the quote's error if the order is not valid. */
export function place(account: Account, contract: Contract, draft: Draft, now: number): Account {
	const { error, levels, cost, resting } = quote(account, contract, draft);
	if (error) throw new Error(error);
	const { outcome, direction } = draft;
	const buy = direction === 'buy';
	const seq = account.seq + 1;
	const id = `o${seq}`;
	const same = (p: Position) => p.contractId === contract.id && p.outcome === outcome;
	let { shares, cost: basis } = account.positions.find(same) ?? { shares: 0, cost: 0 };
	const fills = levels.map(({ price, size }, i): Fill => {
		let pnl: number | null = null;
		if (buy) {
			shares += size;
			basis += price * size;
		} else {
			const soldCost = Math.round((basis * size) / shares);
			pnl = price * size - soldCost;
			shares -= size;
			basis -= soldCost;
		}
		return { id: `${id}-${i + 1}`, order: id, time: now, contractId: contract.id, outcome, direction, price, shares: size, pnl };
	});
	const position: Position = { contractId: contract.id, outcome, shares, cost: basis };
	const kept = shares > 0 ? [position] : [];
	const positions = account.positions.some(same)
		? account.positions.flatMap((p) => (same(p) ? kept : [p]))
		: [...account.positions, ...kept];
	const order: Order = { id, time: now, contractId: contract.id, outcome, direction, price: draft.limit ?? 0, shares: resting };
	return {
		cash: account.cash + (buy ? -cost : cost),
		positions,
		orders: resting > 0 ? [...account.orders, order] : account.orders,
		fills: [...account.fills, ...fills],
		seq,
	};
}

/** Cancels a resting order. An id that is not resting leaves the account as it is. */
export function cancel(account: Account, id: string): Account {
	if (!account.orders.some((o) => o.id === id)) return account;
	return { ...account, orders: account.orders.filter((o) => o.id !== id) };
}

/** Reads a saved account. Anything malformed, unknown, or inconsistent gives a new account instead. */
export function loadAccount(raw: string | null, contracts: Contract[]): Account {
	try {
		const account: Account = JSON.parse(raw ?? '');
		return consistent(account, contracts) ? account : newAccount();
	} catch {
		return newAccount();
	}
}

/** Checks the shape and the balances of parsed JSON. Throws on some malformed input, which loadAccount catches. */
function consistent(account: Account, contracts: Contract[]): boolean {
	const known = new Set(contracts.map((c) => c.id));
	const count = (value: unknown, min = 0) => Number.isSafeInteger(value) && (value as number) >= min;
	const listed = (p: Position | Order | Fill) => known.has(p.contractId) && (p.outcome === 'yes' || p.outcome === 'no');
	const trade = (t: Order | Fill) =>
		listed(t) &&
		(t.direction === 'buy' || t.direction === 'sell') &&
		count(t.price, 1) &&
		t.price < PAYOUT &&
		count(t.shares, 1) &&
		Number.isFinite(t.time);
	const placed = (id: unknown) =>
		typeof id === 'string' && /^o[1-9]\d*$/.test(id) && Number(id.slice(1)) <= account.seq;
	const unique = (keys: unknown[]) => new Set(keys).size === keys.length;
	return (
		count(account.cash) &&
		count(account.seq) &&
		account.positions.every((p) => listed(p) && count(p.shares, 1) && count(p.cost)) &&
		unique(account.positions.map((p) => `${p.contractId}:${p.outcome}`)) &&
		account.orders.every((o) => trade(o) && placed(o.id)) &&
		unique(account.orders.map((o) => o.id)) &&
		account.fills.every(
			(f) =>
				trade(f) &&
				placed(f.order) &&
				typeof f.id === 'string' &&
				(f.direction === 'buy' ? f.pnl === null : Number.isSafeInteger(f.pnl)),
		) &&
		availableCash(account) >= 0 &&
		account.orders.every((o) => availableShares(account, o.contractId, o.outcome) >= 0)
	);
}
