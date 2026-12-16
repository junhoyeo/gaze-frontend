import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { LiveMarket, LivePosition } from '../src/live/data/types';
import { PositionPanel } from '../src/live/ui/Positions';
import { TradePanel } from '../src/live/ui/TradePanel';
import type { LiveDesk } from '../src/live/ui/useLive';

const account = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
const bookOnly: LiveMarket = {
	id: 'a'.repeat(64), yesId: 'a'.repeat(64), noId: 'b'.repeat(64), title: 'A payout market',
	creator: account, resolver: account, collateralDenom: 'ugnot', closeTime: 2_000_000_100n,
	resolved: false, outcome: null, open: true, bootstrapped: false, feeId: '',
	spotYesBps: null, feeBps: null, resolverFeeBps: 0, reserveYes: 0n, reserveNo: 0n,
	vaultYes: 0n, vaultNo: 0n, book: { yes: { asks: [], bids: [] }, no: { asks: [], bids: [] } },
	observedHeight: 1n, observedAt: 2_000_000_000n,
};
const bootstrapped: LiveMarket = { ...bookOnly, bootstrapped: true };
const position: LivePosition = {
	marketId: bookOnly.id, account, walletYes: 1_000_000n, walletNo: 1_000_000n, vaultYes: 0n, vaultNo: 0n,
	claimable: 0n, pendingYes: 0n, pendingNo: 0n, claimableProceeds: 0n, rewards: 0n,
	accountingComplete: true, accountingReason: null, cooldownRemaining: 0n, unlockAt: 0n,
	hasYesDeposit: false, hasNoDeposit: false, hasUnrealizedReward: false, book: [], bookTruncated: false,
	observedHeight: 1n, observedAt: 2_000_000_000n,
};
const desk = { account, balance: 1_000_000n } as LiveDesk;

test('an unbootstrapped market exposes buy and sell as limit orders without a prefilled price', () => {
	const ticket = renderToStaticMarkup(<TradePanel desk={desk} market={bookOnly} position={position} />);
	expect(ticket).toContain('Limit orders only');
	expect(ticket).toMatch(/<button type="button" aria-pressed="true">Buy<\/button>/);
	expect(ticket).toMatch(/<button type="button" aria-pressed="false">Sell<\/button>/);
	expect(ticket).toMatch(/aria-label="Limit price"[^>]*value=""/);
	expect(ticket).toContain('Review limit order');
	expect(ticket).not.toContain('Order type');
	expect(ticket).not.toContain('Buy + vault');
	expect(ticket).not.toContain('Get quote');
});

test('bootstrapped markets still offer market quotes and Buy + vault', () => {
	const ticket = renderToStaticMarkup(<TradePanel desk={desk} market={bootstrapped} position={position} />);
	expect(ticket).toContain('Order type');
	expect(ticket).toContain('Buy + vault');
	expect(ticket).toContain('Get quote');
	expect(ticket).not.toContain('Limit orders only');
});

test('the unbootstrapped position keeps wallet, limit positions and lifecycle, with no vault tab', () => {
	const panel = renderToStaticMarkup(<PositionPanel desk={desk} market={bookOnly} position={position} />);
	expect(panel).toContain('>Wallet</button>');
	expect(panel).toContain('>Limit positions</button>');
	expect(panel).toContain('>Lifecycle</button>');
	expect(panel).toContain('Limit sell YES');
	expect(panel).toContain('action=sell&amp;outcome=yes');
	expect(panel).not.toContain('>Vault</button>');
	expect(renderToStaticMarkup(<PositionPanel desk={desk} market={bootstrapped} position={position} />)).toContain('>Vault</button>');
});
