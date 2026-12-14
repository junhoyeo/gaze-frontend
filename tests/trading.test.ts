/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { contracts as examples } from '../src/app/catalog';
import type { Contract, Direction } from '../src/app/market';
import {
	availableCash,
	availableShares,
	book,
	cancel,
	loadAccount,
	newAccount,
	place,
	quote,
	type Account,
	type Draft,
} from '../src/app/trading';

const tight: Contract = {
	id: 'ceo-2026',
	label: 'Before 2027',
	closes: '2026-12-31',
	chance: 47,
	change: 0,
	yes: 47,
	no: 54,
	color: '#ffffff',
	volume: 0,
};
// Yes asks from 47 and Yes bids from 44, so orders can rest inside the spread.
const wide: Contract = { ...tight, id: 'ceo-2027', label: 'Before 2028', no: 56 };
// Only two prices, 98 and 99, are left below the payout.
const thin: Contract = { ...tight, id: 'ceo-2028', label: 'Before 2029', yes: 98, no: 3 };
const contracts = [tight, wide, thin];

const yesOrder =
	(direction: Direction) =>
	(mode: Draft['mode'], quantity: number, limit?: number): Draft => ({ outcome: 'yes', direction, mode, quantity, limit });
const buyYes = yesOrder('buy');
const sellYes = yesOrder('sell');
const reload = (account: Account) => loadAccount(JSON.stringify(account), contracts);

describe('book', () => {
	test('offers rising asks and bids at the complement of the other outcome', () => {
		const yes = book(tight, 'yes');
		const no = book(tight, 'no');
		expect(yes.asks).toEqual([
			{ price: 47, size: 213 },
			{ price: 48, size: 417 },
			{ price: 49, size: 612 },
			{ price: 50, size: 800 },
			{ price: 51, size: 980 },
		]);
		expect(yes.bids.map((l) => l.price)).toEqual([46, 45, 44, 43, 42]);
		expect(yes.bids).toEqual(no.asks.map((l) => ({ price: 100 - l.price, size: l.size })));
		expect(no.bids).toEqual(yes.asks.map((l) => ({ price: 100 - l.price, size: l.size })));
		expect(book(thin, 'yes').asks.map((l) => l.price)).toEqual([98, 99]);
	});
});

describe('market orders', () => {
	test('can close a full starting balance purchase in a single sale on every sample book', () => {
		for (const contract of examples) {
			for (const outcome of ['yes', 'no'] as const) {
				const full = newAccount();
				const position = place(full, contract, { outcome, direction: 'buy', mode: 'amount', quantity: full.cash }, 1);
				const quantity = availableShares(position, contract.id, outcome);
				const result = place(position, contract, { outcome, direction: 'sell', mode: 'shares', quantity }, 2);
				expect(result.positions).toHaveLength(0);
				expect(result.cash).toBeGreaterThan(position.cash);
				expect(result.cash).toBeLessThan(full.cash);
			}
		}
	});

	test('buys shares at each ask price, and the book is not used up', () => {
		const draft = buyYes('shares', 300);
		const levels = [
			{ price: 47, size: 213 },
			{ price: 48, size: 87 },
		];
		expect(quote(newAccount(), tight, draft)).toEqual({ error: null, shares: 300, filled: 300, resting: 0, total: 14187, cost: 14187, levels });

		const account = place(newAccount(), tight, draft, 1000);
		expect(account.cash).toBe(100_000 - 14187);
		expect(account.positions).toEqual([{ contractId: tight.id, outcome: 'yes', shares: 300, cost: 14187 }]);
		expect(account.orders).toEqual([]);
		expect(account.fills).toEqual([
			{ id: 'o1-1', order: 'o1', time: 1000, contractId: tight.id, outcome: 'yes', direction: 'buy', price: 47, shares: 213, pnl: null },
			{ id: 'o1-2', order: 'o1', time: 1000, contractId: tight.id, outcome: 'yes', direction: 'buy', price: 48, shares: 87, pnl: null },
		]);
		expect(quote(account, tight, draft).levels).toEqual(levels);
	});

	test('spends an amount in whole shares and keeps change below the next price', () => {
		expect(quote(newAccount(), tight, buyYes('amount', 10_000))).toMatchObject({ error: null, shares: 212, cost: 9964, total: 9964 });
		expect(quote(newAccount(), tight, buyYes('amount', 10_058))).toMatchObject({ error: null, shares: 213, cost: 10_011 });
		expect(place(newAccount(), tight, buyYes('amount', 10_000), 0).cash).toBe(100_000 - 9964);
		const cost = 98 * 3333 + 99 * 24810;
		const funded = { ...newAccount(), cash: cost + 1 };
		expect(quote(funded, thin, buyYes('amount', cost))).toMatchObject({ error: null, shares: 28143, cost });
		expect(quote(funded, thin, buyYes('amount', cost + 1)).error).toContain('The book offers 28143 Yes shares');
		expect(quote(newAccount(), tight, buyYes('amount', 46)).error).toBe('This amount is too small to buy one Yes share.');
	});

	test('stops at the cash and the depth available', () => {
		expect(quote(newAccount(), tight, buyYes('shares', 2041))).toMatchObject({ error: null, cost: 99_965 });
		expect(quote(newAccount(), tight, buyYes('shares', 2042)).error).toBe('This order needs 1,000.15 GNOT, but only 1,000.00 GNOT is available.');
		expect(quote(newAccount(), tight, buyYes('amount', 100_001)).error).toBe(
			'This order needs 1,000.01 GNOT, but only 1,000.00 GNOT is available.',
		);
		expect(quote(newAccount(), tight, buyYes('shares', 3023)).error).toBe(
			'Only 3022 Yes shares are offered. Lower the quantity or set a limit price.',
		);
	});

	test('sells at each bid, credits the proceeds and realizes profit or loss on average cost', () => {
		const bought = place(newAccount(), tight, buyYes('shares', 300), 0);
		const once = place(bought, tight, sellYes('shares', 50), 1);
		expect(once.cash).toBe(85_813 + 2300);
		expect(once.fills.at(-1)).toMatchObject({ direction: 'sell', price: 46, shares: 50, pnl: 2300 - 2365 });
		expect(once.positions).toEqual([{ contractId: tight.id, outcome: 'yes', shares: 250, cost: 14187 - 2365 }]);

		const closed = place(once, tight, sellYes('shares', 250), 2);
		expect(closed.fills.slice(-2).map((f) => [f.price, f.shares, f.pnl])).toEqual([
			[46, 213, -274],
			[45, 37, -85],
		]);
		expect(closed.positions).toEqual([]);
		expect(closed.cash - 100_000).toBe(-65 - 274 - 85);

		// The same contract after its price rose: Yes bids now start at 60.
		const sold = place(bought, { ...tight, yes: 61, no: 40 }, sellYes('shares', 300), 3);
		expect(sold.cash).toBe(85_813 + 250 * 60 + 50 * 59);
		expect(sold.fills.slice(-2).map((f) => f.pnl)).toEqual([3177, 586]);
	});

	test('never sells more than the free shares, on either outcome', () => {
		const bought = place(newAccount(), tight, buyYes('shares', 300), 0);
		expect(quote(bought, tight, sellYes('shares', 301)).error).toBe('You have 300 Yes shares available to sell.');
		expect(quote(bought, tight, { outcome: 'no', direction: 'sell', mode: 'shares', quantity: 1 }).error).toBe(
			'You have 0 No shares available to sell.',
		);
		expect(() => place(newAccount(), tight, sellYes('shares', 1), 0)).toThrow('You have 0 Yes shares available to sell.');
	});

	test('keeps holdings and activity for every contract in one account', () => {
		const yes = place(newAccount(), tight, buyYes('shares', 10), 0);
		const both = place(yes, wide, { outcome: 'no', direction: 'buy', mode: 'shares', quantity: 10 }, 1);
		expect(both.positions).toEqual([
			{ contractId: tight.id, outcome: 'yes', shares: 10, cost: 470 },
			{ contractId: wide.id, outcome: 'no', shares: 10, cost: 560 },
		]);
		expect(both.fills.map((f) => f.id)).toEqual(['o1-1', 'o2-1']);
		expect(both.cash).toBe(100_000 - 470 - 560);
		expect(yes.positions).toHaveLength(1);
	});
});

describe('limit orders', () => {
	test('fill at the limit or better and reserve cash for the rest until cancelled', () => {
		expect(quote(newAccount(), tight, buyYes('limit', 1000, 48))).toEqual({
			error: null,
			shares: 1000,
			filled: 630,
			resting: 370,
			total: 30_027 + 370 * 48,
			cost: 30_027,
			levels: [
				{ price: 47, size: 213 },
				{ price: 48, size: 417 },
			],
		});
		const account = place(newAccount(), tight, buyYes('limit', 1000, 48), 5);
		expect(account.cash).toBe(100_000 - 30_027);
		expect(availableCash(account)).toBe(100_000 - 30_027 - 370 * 48);
		expect(account.orders).toEqual([
			{ id: 'o1', time: 5, contractId: tight.id, outcome: 'yes', direction: 'buy', price: 48, shares: 370 },
		]);

		const reloaded = reload(account);
		expect(reloaded).toEqual(account);
		expect(availableCash(reloaded)).toBe(100_000 - 30_027 - 370 * 48);

		const cancelled = cancel(reloaded, 'o1');
		expect(cancelled.orders).toEqual([]);
		expect(availableCash(cancelled)).toBe(cancelled.cash);
		expect(cancelled.positions).toEqual(account.positions);
		expect(cancel(cancelled, 'o1')).toBe(cancelled);
		expect(place(cancelled, tight, buyYes('limit', 10, 40), 6).orders.map((o) => o.id)).toEqual(['o2']);
	});

	test('reserve shares for a resting sale, which survives a reload', () => {
		const bought = place(newAccount(), tight, buyYes('shares', 300), 0);
		const listed = place(bought, tight, sellYes('limit', 200, 60), 1);
		expect(listed.fills).toEqual(bought.fills);
		expect(listed.orders).toMatchObject([{ id: 'o2', direction: 'sell', price: 60, shares: 200 }]);
		expect(quote(bought, tight, sellYes('limit', 200, 60))).toMatchObject({ filled: 0, resting: 200, total: 12_000, cost: 0 });

		const reloaded = reload(listed);
		expect(availableShares(reloaded, tight.id, 'yes')).toBe(100);
		expect(quote(reloaded, tight, sellYes('shares', 101)).error).toBe('You have 100 Yes shares available to sell.');
		const sold = place(reloaded, tight, sellYes('shares', 100), 2);
		expect(availableShares(sold, tight.id, 'yes')).toBe(0);
		expect(availableShares(cancel(sold, 'o2'), tight.id, 'yes')).toBe(200);
	});

	test('rest what the depth cannot fill and stop at the cash', () => {
		expect(quote(newAccount(), tight, buyYes('limit', 400, 47))).toMatchObject({ error: null, filled: 213, resting: 187, total: 400 * 47 });
		expect(quote(newAccount(), tight, buyYes('limit', 2500, 40)).error).toBeNull();
		expect(quote(newAccount(), tight, buyYes('limit', 2501, 40)).error).toBe(
			'This order needs 1,000.40 GNOT, but only 1,000.00 GNOT is available.',
		);
	});

	test('never trade against resting orders from the same account', () => {
		const bought = place(newAccount(), wide, buyYes('shares', 100), 0);
		const bid = place(bought, wide, buyYes('limit', 50, 45), 1);
		expect(quote(bid, wide, sellYes('shares', 10)).error).toBe(
			'This would trade with your own order to buy Yes at 0.45 GNOT. Cancel that order first.',
		);
		expect(quote(bid, wide, sellYes('limit', 10, 46)).error).toBeNull();

		// A resting buy of No at 54 offers Yes at 46.
		const no = place(newAccount(), wide, { outcome: 'no', direction: 'buy', mode: 'limit', quantity: 10, limit: 54 }, 0);
		expect(quote(no, wide, buyYes('shares', 10)).error).toBe(
			'This would trade with your own order to buy No at 0.54 GNOT. Cancel that order first.',
		);
		expect(quote(no, wide, buyYes('limit', 10, 45)).error).toBeNull();
		expect(quote(cancel(no, 'o1'), wide, buyYes('shares', 10)).error).toBeNull();
	});
});

describe('input', () => {
	test('rejects quantities, limits and modes that cannot trade', () => {
		const account = newAccount();
		for (const quantity of [0, -5, 12.5, Number.NaN])
			expect(quote(account, tight, buyYes('amount', quantity)).error).toBe('Enter an amount above zero with at most two decimals.');
		for (const quantity of [0, 2.5, Number.POSITIVE_INFINITY])
			expect(quote(account, tight, buyYes('shares', quantity)).error).toBe('Enter a whole number of shares above zero.');
		for (const limit of [undefined, 0, 100, 47.5])
			expect(quote(account, tight, buyYes('limit', 10, limit)).error).toBe('Enter a limit price from 0.01 to 0.99 GNOT.');
		expect(quote(account, tight, sellYes('amount', 1000)).error).toBe('Sales are entered in shares, not as an amount.');
	});

	test('ignores a limit outside limit mode', () => {
		expect(quote(newAccount(), tight, buyYes('shares', 10, Number.NaN))).toMatchObject({ error: null, total: 470 });
	});

	test('place and cancel copy the account instead of changing it', () => {
		const account = place(place(newAccount(), tight, buyYes('shares', 300), 0), tight, sellYes('limit', 100, 60), 1);
		const before = structuredClone(account);
		place(account, tight, sellYes('shares', 100), 2);
		place(account, tight, buyYes('shares', 10), 3);
		cancel(account, 'o2');
		expect(account).toEqual(before);
	});
});

describe('loadAccount', () => {
	const saved = place(place(newAccount(), tight, buyYes('shares', 300), 0), tight, sellYes('limit', 100, 60), 1);
	const broken = (patch: object) => loadAccount(JSON.stringify({ ...saved, ...patch }), contracts);

	test('starts over for missing, malformed or unknown data', () => {
		for (const raw of [null, '', '{', 'null', '[]', '42', '{"cash":100000}'])
			expect(loadAccount(raw, contracts)).toEqual(newAccount());
		expect(loadAccount(JSON.stringify(saved), [wide])).toEqual(newAccount());
	});

	test('starts over when the balances or ids do not add up', () => {
		const order = saved.orders[0];
		const fill = saved.fills[0];
		for (const patch of [
			{ cash: -1 },
			{ cash: 1.5 },
			{ seq: 1 },
			{ orders: [{ ...order, shares: 301 }] },
			{ orders: [{ ...order, direction: 'buy', shares: 100_000 }] },
			{ orders: [order, order] },
			{ positions: [{ ...saved.positions[0], shares: 0 }] },
			{ fills: [{ ...fill, pnl: 3 }] },
			{ fills: [{ ...fill, price: 100 }] },
		])
			expect(broken(patch)).toEqual(newAccount());
		expect(reload(saved)).toEqual(saved);
	});
});
