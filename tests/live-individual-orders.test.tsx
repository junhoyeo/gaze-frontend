import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { createOrder } from '../src/live/data/actions';
import type { IndividualOrder, LiveMarket } from '../src/live/data/types';
import { limitDrift, limitText, OrderCard, OrderForm, orderAmounts } from '../src/live/ui/IndividualOrders';
import type { LiveDesk } from '../src/live/ui/useLive';

const account = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
const id = 'a'.repeat(64);
const market = {
	id, yesId: id, noId: 'b'.repeat(64), title: 'Order editing', creator: account, resolver: account, collateralDenom: 'ugnot',
	closeTime: 2_000_000_100n, resolved: false, outcome: null, open: true, bootstrapped: false, feeId: '', spotYesBps: null, feeBps: null,
	resolverFeeBps: 0, reserveYes: 0n, reserveNo: 0n, vaultYes: 0n, vaultNo: 0n, book: { yes: { asks: [], bids: [] }, no: { asks: [], bids: [] } },
	fifo: { registered: true, truncated: false, yes: { asks: [], bids: [] }, no: { asks: [], bids: [] } }, observedHeight: 1n, observedAt: 2_000_000_000n,
} satisfies LiveMarket;
const desk = { account, balance: 50_000_000n } as LiveDesk;
// A bid for 10 shares at 0.40 GNOT, with 2 shares already filled for 0.8 GNOT.
const bid: IndividualOrder = {
	id: 'c'.repeat(64), marketId: id, account, isYes: true, isBid: true, priceBps: 4000, shares: 10_000_000n, collateral: 4_000_000n,
	sharesFilled: 2_000_000n, collateralFilled: 800_000n, remaining: 3_200_000n, claimable: 2_000_000n, active: true, partialFill: true,
	fillable: true, expiresAt: 2_000_000_050n, expired: false,
};
const ask: IndividualOrder = { ...bid, isBid: false, remaining: 8_000_000n, claimable: 800_000n };
const inputValue = (html: string, label: string) => new RegExp(`${label}<input[^>]*value="([^"]*)"`).exec(html)?.[1];

describe('individual order amounts', () => {
	test('a bid price rounds the total down and an ask price rounds it up', () => {
		expect(orderAmounts('1.000001', '0.333333', false, true).collateral).toBe(333_333n);
		expect(orderAmounts('1.000001', '0.333333', false, false).collateral).toBe(333_334n);
	});

	test('a price on the routable edge is pulled back inside instead of rejected, and says so', () => {
		expect(orderAmounts('1.000001', '0.9999', false, false)).toMatchObject({ shares: 1_000_001n, collateral: 999_900n, adjusted: true });
		expect(orderAmounts('1.000001', '0.0001', false, true)).toMatchObject({ shares: 1_000_001n, collateral: 101n, adjusted: true });
		expect(orderAmounts('1', '0.9999', false, false).adjusted).toBe(false);
		// The actions layer still refuses a total past the edge, so the clamp is the only way through.
		const ctx = { manifest: { realms: { pmrouter: 'gno.land/r/gaze/pmrouter' }, gas: { maxDepositRaw: '250000' } } as never, account };
		const terms = { marketId: id, isYes: true, isBid: false, expiresAt: 2_000_000_050n, partialFill: true };
		expect(() => createOrder(ctx, { ...terms, shares: 1_000_001n, collateral: 999_901n })).toThrow(/Rounding to whole units.*larger size/);
		// A price that is itself past the edge gets no size advice.
		expect(() => createOrder(ctx, { ...terms, shares: 1_000_000n, collateral: 999_950n })).toThrow(/outside the routable range/);
		expect(() => createOrder(ctx, { ...terms, isBid: true, shares: 1_000_000n, collateral: 50n })).toThrow(/outside the routable range/);
		expect(() => createOrder(ctx, { ...terms, isBid: true, shares: 1_000_001n, collateral: 100n })).toThrow(/Rounding to whole units.*larger size/);
	});

	test('a size too small to move safely is refused with the size to use, not repriced', () => {
		expect(() => orderAmounts('0.005', '0.9999', false, false)).toThrow(/at least 0.01 shares/);
		expect(() => orderAmounts('0.01', '0.9999', false, false)).not.toThrow();
		expect(() => orderAmounts('1', '1', false, false)).toThrow(/below 1 GNOT/);
	});

	test('the original limit is shown in the maker-safe direction', () => {
		expect(limitText(bid)).toBe('0.4');
		expect(limitText({ collateral: 1n, shares: 3n, isBid: true })).toBe('0.333333');
		expect(limitText({ collateral: 1n, shares: 3n, isBid: false })).toBe('0.333334');
	});
});

describe('editing an individual order', () => {
	test('opens in price-per-share mode at the order price, not the remaining total', () => {
		const html = renderToStaticMarkup(<OrderForm desk={desk} market={market} order={bid} isYes isBid />);
		expect(html).toContain('Limit price · GNOT/share');
		expect(html).not.toContain('Order total · GNOT');
		expect(inputValue(html, 'Limit price · GNOT/share')).toBe('0.4');
		expect(inputValue(html, 'YES shares')).toBe('8');
		expect(html).not.toContain('changes the limit price');
	});

	test('changing the size at the same price keeps the limit; entering the old total would not', () => {
		expect(limitDrift(orderAmounts('5', '0.4', false, true), bid)).toBe(false);
		const total = orderAmounts('5', '3.2', true, true);
		expect(total.collateral).toBe(3_200_000n);
		expect(limitDrift(total, bid)).toBe(true);
		expect(limitDrift(orderAmounts('8', '0.40005', false, true), bid)).toBe(false);
		expect(limitDrift(orderAmounts('8', '0.4002', false, true), bid)).toBe(true);
	});

	test('growing an ask is checked against the wallet shares the card was given', () => {
		const card = (walletShares?: bigint | null) => renderToStaticMarkup(<OrderCard desk={desk} market={market} order={ask} walletShares={walletShares} />);
		expect(card(3_000_000n)).toContain('Wallet balance');
		expect(card(3_000_000n)).toContain('3 YES');
		expect(card()).not.toContain('Wallet balance');
	});

	test('an ask whose wallet balance could not be read says so instead of skipping the check', () => {
		const html = renderToStaticMarkup(<OrderCard desk={desk} market={market} order={ask} walletShares={null} />);
		expect(html).toContain('Wallet balance');
		expect(html).toContain('Unavailable');
		expect(html).toContain('The chain checks your shares');
	});
});
