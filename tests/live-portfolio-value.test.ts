import { describe, expect, test } from 'bun:test';
import { valueLivePosition } from '../src/live/data/portfolio-value';
import type { LiveMarket, LivePosition } from '../src/live/data/types';

const UNIT = 1_000_000n;
const ID = 'a'.repeat(64);
const ACCOUNT = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';

function market(overrides: Partial<LiveMarket> = {}): LiveMarket {
  return {
    id: ID, yesId: ID, noId: 'b'.repeat(64), title: 'Portfolio valuation fixture',
    creator: ACCOUNT, resolver: ACCOUNT, collateralDenom: 'ugnot', closeTime: 2_000_000_100n,
    resolved: false, outcome: null, open: true, bootstrapped: true, feeId: 'fixture',
    spotYesBps: 4_000, feeBps: 30, resolverFeeBps: 100,
    reserveYes: 6_000n * UNIT, reserveNo: 4_000n * UNIT, vaultYes: 100n * UNIT, vaultNo: 100n * UNIT,
    book: { yes: { asks: [], bids: [] }, no: { asks: [], bids: [] } },
    observedHeight: 42n, observedAt: 2_000_000_000n, ...overrides,
  };
}

function position(overrides: Partial<LivePosition> = {}): LivePosition {
  return {
    marketId: ID, account: ACCOUNT, walletYes: 0n, walletNo: 0n, vaultYes: 0n, vaultNo: 0n,
    claimable: 0n, pendingYes: 0n, pendingNo: 0n, claimableProceeds: 0n, rewards: 0n,
    accountingComplete: true, accountingReason: null, cooldownRemaining: 0n, unlockAt: 0n,
    hasYesDeposit: false, hasNoDeposit: false, hasUnrealizedReward: false,
    book: [], bookTruncated: false, observedHeight: 42n, observedAt: 2_000_000_000n,
    ...overrides,
  };
}

function mixedPosition(): LivePosition {
  return position({
    walletYes: 100n * UNIT, walletNo: 50n * UNIT, vaultYes: 20n * UNIT, vaultNo: 10n * UNIT,
    claimable: 3n * UNIT, pendingYes: 2n * UNIT, pendingNo: UNIT,
    claimableProceeds: 2n * UNIT, rewards: UNIT, hasYesDeposit: true, hasNoDeposit: true,
    book: [
      { marketId: ID, poolId: 'ask', isYes: true, isBid: false, priceBps: 4_000,
        units: 10n * UNIT, remaining: 10n * UNIT, claimable: 2n * UNIT, cycle: null },
      { marketId: ID, poolId: 'bid', isYes: false, isBid: true, priceBps: 6_000,
        units: 4n * UNIT, remaining: 4n * UNIT, claimable: 5n * UNIT, cycle: null },
    ],
  });
}

describe('live portfolio display valuation', () => {
  test('includes wallet, vault and both maker units without double-counting collateral', () => {
    const entry = { market: market(), position: mixedPosition() };
    const before = structuredClone(entry);
    // 130 YES at 0.40 + 65 NO at 0.60 = 91 GNOT. Add 5 claimable and 4 in bids.
    expect(valueLivePosition(entry)).toEqual({ estimated: 100n * UNIT, reserved: 4n * UNIT, claimable: 5n * UNIT });
    expect(entry).toEqual(before);
  });

  test.each([
    { outcome: true, expected: 139n * UNIT },
    { outcome: false, expected: 74n * UNIT },
  ])('uses gross winning redemption when the resolved outcome is $outcome', ({ outcome, expected }) => {
    expect(valueLivePosition({ market: market({ resolved: true, outcome, open: false, spotYesBps: null }), position: mixedPosition() }).estimated).toBe(expected);
  });

  test('leaves a share valuation unknown when the required price or resolved outcome is unavailable', () => {
    const held = mixedPosition();
    expect(valueLivePosition({ market: market({ spotYesBps: null }), position: held }).estimated).toBeNull();
    expect(valueLivePosition({ market: market({ resolved: true, outcome: null, open: false }), position: held }).estimated).toBeNull();
  });

  test('does not present a truncated maker preview as a complete position value', () => {
    expect(valueLivePosition({ market: market(), position: { ...mixedPosition(), bookTruncated: true } }).estimated).toBeNull();
  });

  test('can value collateral-only and empty positions without inventing an AMM price', () => {
    const unpriced = market({ spotYesBps: null });
    expect(valueLivePosition({ market: unpriced, position: position({ claimable: 3n * UNIT, pendingYes: 3n * UNIT, claimableProceeds: 3n * UNIT }) }).estimated).toBe(3n * UNIT);
    expect(valueLivePosition({ market: unpriced, position: position() }).estimated).toBe(0n);
  });

  test('retains raw amounts above JavaScript number precision', () => {
    const held = 9_007_199_254_740_993n;
    expect(valueLivePosition({ market: market({ spotYesBps: 10_000 }), position: position({ walletYes: held }) }).estimated).toBe(held);
  });

  test('preserves a complete pair through raw-unit rounding', () => {
    expect(valueLivePosition({ market: market({ spotYesBps: 3_333 }), position: position({ walletYes: 1n, walletNo: 1n }) }).estimated).toBe(1n);
  });

  test('marks owned locked assets without treating proceeds as profit or subtracting future costs', () => {
    const locked = { ...mixedPosition(), cooldownRemaining: 21_600n, unlockAt: 2_000_021_600n };
    const value = valueLivePosition({ market: market({ feeBps: 50, resolverFeeBps: 250 }), position: locked });
    expect(value).toEqual({ estimated: 100n * UNIT, reserved: 4n * UNIT, claimable: 5n * UNIT });
    expect(value).not.toHaveProperty('costBasis');
    expect(value).not.toHaveProperty('pnl');
  });
});
