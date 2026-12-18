import { expect, test, describe } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import mainnet from '../public/deployments/mainnet.json';
import onyx from '../public/deployments/onyx.json';
import { validateManifest } from '../src/live/core/manifest';
import { applyActionBudgets } from '../src/live/core/budgets';
import { liquiditySupported, provideLiquidity, redeemMany, removeLiquidity } from '../src/live/data/actions';
import { LiveApi } from '../src/live/data/api';
import { lpShareValue, previewAddLiquidity, previewRemoveLiquidity } from '../src/live/data/liquidity';
import { payoutStatusText, readPayoutCondition } from '../src/live/data/payout';
import { valueLivePosition } from '../src/live/data/portfolio-value';
import { hasPosition, marketStatus } from '../src/live/data/pricing';
import type { LiveMarket, LivePosition } from '../src/live/data/types';
import { PositionPanel } from '../src/live/ui/Positions';
import type { LiveDesk } from '../src/live/ui/useLive';

const ACCOUNT = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
const ID = 'a'.repeat(64), NO = 'b'.repeat(64), POOL = 'c'.repeat(64);
const manifest = validateManifest(mainnet);
const ctx = { manifest, account: ACCOUNT };
const market: LiveMarket = {
  id: ID, yesId: ID, noId: NO, title: 'Liquidity', creator: ACCOUNT, resolver: ACCOUNT, collateralDenom: 'ugnot', closeTime: 2_000_000_100n,
  resolved: false, outcome: null, open: true, bootstrapped: true, feeId: '30', spotYesBps: 5000, feeBps: 30, resolverFeeBps: 100,
  reserveYes: 0n, reserveNo: 0n, vaultYes: 0n, vaultNo: 0n, book: { yes: { asks: [], bids: [] }, no: { asks: [], bids: [] } }, observedHeight: 1n, observedAt: 1n,
};
const position: LivePosition = {
  marketId: ID, account: ACCOUNT, walletYes: 0n, walletNo: 0n, vaultYes: 0n, vaultNo: 0n, claimable: 0n, pendingYes: 0n, pendingNo: 0n,
  claimableProceeds: 0n, rewards: 0n, accountingComplete: true, accountingReason: null, cooldownRemaining: 0n, unlockAt: 0n,
  hasYesDeposit: false, hasNoDeposit: false, hasUnrealizedReward: false, book: [], bookTruncated: false, observedHeight: 1n, observedAt: 1n,
};

describe('liquidity actions', () => {
  test('provide sends the full collateral, skips the vault and maps minimums to pool order', () => {
    const message = provideLiquidity(ctx, { marketId: ID, collateral: 5_000_000n, minYes: 11n, minNo: 22n, yesIs0: false, deadline: 2_000_000_000n });
    expect(message.value.pkg_path).toBe(manifest.realms.router);
    expect(message.value.func).toBe('ProvideLiquidity');
    expect(message.value.args).toEqual([ID, '5000000', '0', '0', '5000000', '22', '11', ACCOUNT, '2000000000']);
    expect(message.value.send).toBe('5000000ugnot');
    expect(applyActionBudgets(manifest, [message])[0]!.value.max_deposit).toBe('5000000ugnot');
  });
  test('remove passes the fee tier and sends no coins', () => {
    const message = removeLiquidity(ctx, { marketId: ID, feeId: '30', liquidity: 7n, minYes: 1n, minNo: 2n, minCollateral: 3n, yesIs0: true, deadline: 9n });
    expect(message.value.pkg_path).toBe(manifest.realms.pamm);
    expect(message.value.args).toEqual([ID, '30', '7', '1', '2', '3', ACCOUNT, '9']);
    expect(message.value.send).toBe('');
    expect(applyActionBudgets(manifest, [message])[0]!.value.max_deposit).toBe('1000000ugnot');
    expect(() => removeLiquidity(ctx, { marketId: ID, feeId: '30', liquidity: 0n, minYes: 0n, minNo: 0n, minCollateral: 0n, yesIs0: true, deadline: 9n })).toThrow();
  });
  test('both shipped deployments budget the liquidity calls', () => {
    expect(liquiditySupported(manifest)).toBe(true);
    expect(liquiditySupported(validateManifest(onyx))).toBe(true);
    const bare = validateManifest({ ...mainnet, gas: { ...mainnet.gas, actions: {} } });
    expect(liquiditySupported(bare)).toBe(false);
  });
  test('batch redeem uses one pamm.Claim per market, bounded at 16', () => {
    const messages = redeemMany(ctx, [ID, 'd'.repeat(64), ID]);
    expect(messages.map(message => [message.value.func, message.value.args[0]])).toEqual([['Claim', ID], ['Claim', 'd'.repeat(64)]]);
    expect(() => redeemMany(ctx, [])).toThrow();
    expect(() => redeemMany(ctx, Array(17).fill(ID))).toThrow();
  });
});

describe('LP math', () => {
  const pool = { reserveYes: 6_000_000n, reserveNo: 4_000_000n, lpSupply: 5_000_000n, lpBalance: 1_000_000n };
  test('pro-rata value rounds down like the pool', () => {
    expect(lpShareValue(1_000_000n, 5_000_000n, 6_000_000n, 4_000_001n)).toEqual({ yes: 1_200_000n, no: 800_000n });
    expect(lpShareValue(0n, 5n, 6n, 4n)).toEqual({ yes: 0n, no: 0n });
  });
  test('adding at a skewed ratio returns the imbalanced remainder', () => {
    const preview = previewAddLiquidity(1_000_000n, pool, 100);
    expect(preview).toMatchObject({ usedYes: 1_000_000n, usedNo: 666_666n, returnedYes: 0n, returnedNo: 333_334n, lpMinted: 833_332n, minYes: 990_000n, minNo: 659_999n });
    const first = previewAddLiquidity(1_000_000n, { reserveYes: 0n, reserveNo: 0n, lpSupply: 0n }, 0);
    expect(first.lpMinted).toBe(999_000n);
  });
  test('removal merges pairs before resolution and redeems the winner after', () => {
    expect(previewRemoveLiquidity(1_000_000n, pool, market, 0)).toMatchObject({ yes: 1_200_000n, no: 800_000n, collateral: 800_000n, returnedYes: 400_000n, returnedNo: 0n });
    expect(previewRemoveLiquidity(1_000_000n, pool, { ...market, resolved: true, outcome: true }, 0)).toMatchObject({ collateral: 1_188_000n, returnedYes: 0n, returnedNo: 800_000n });
    expect(() => previewRemoveLiquidity(2_000_000n, pool, market, 0)).toThrow();
  });
  test('LP-only holders count as positions and carry value', () => {
    const liquidity = { marketId: ID, feeId: '30', poolId: POOL, yesIs0: true, ...pool, yes: 1_200_000n, no: 800_000n };
    expect(hasPosition(position)).toBe(false);
    expect(hasPosition({ ...position, liquidity })).toBe(true);
    expect(valueLivePosition({ market, position: { ...position, liquidity } }).estimated).toBe(1_000_000n);
  });
  test('the API reads pool state from pamm and the LP balance from shares', async () => {
    const reads: string[] = [];
    const api = new LiveApi({ getBalance: async () => 0n, evaluateJSON: async <T,>(path: string, expression: string) => {
      reads.push(path);
      return (path === manifest.realms.pamm ? { id0: NO, poolId: POOL, reserve0: '4000000', reserve1: '6000000', supply: '5000000' } : { balance: '1000000' }) as T;
    } }, manifest);
    const value = await api.liquidity(market, ACCOUNT);
    expect(reads).toEqual([manifest.realms.pamm, manifest.realms.shares]);
    expect(value).toMatchObject({ yesIs0: false, reserveYes: 6_000_000n, reserveNo: 4_000_000n, yes: 1_200_000n, no: 800_000n, lpBalance: 1_000_000n });
  });
});

describe('payout and market status', () => {
  const pending = { registered: true, blockNumberMin: 99116440n, blockNumber: 0n, numerator: '', denominator: '', settled: false, outcome: false };
  test('only a settled binding reports an outcome', () => {
    expect(payoutStatusText(pending)).toBe('Waiting for a reported Polygon payout (minimum block 99116440).');
    expect(payoutStatusText({ ...pending, outcome: true })).toContain('Waiting');
    expect(payoutStatusText({ ...pending, settled: true, outcome: false, blockNumber: 99200000n, numerator: '0', denominator: '1' }))
      .toBe('Settled NO at Polygon block 99200000 (payout 0/1).');
    expect(payoutStatusText({ ...pending, registered: false })).toContain('No Polygon payout binding');
  });
  test('the payout read targets the v3 payoutresolver and requires the pinned mainnet', async () => {
    const calls: string[] = [];
    const rpc = { evaluate: async (path: string, expression: string) => { calls.push(path + '.' + expression); return [true, 1n, 0n, '', '', false, false]; } };
    expect((await readPayoutCondition(rpc as never, manifest, ID)).blockNumberMin).toBe(1n);
    expect(calls[0]).toStartWith('gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/v3/payoutresolver.func()');
    expect(calls[0]).toContain(`ConditionOf("${ID}")`);
    await expect(readPayoutCondition(rpc as never, validateManifest(onyx), ID)).rejects.toThrow();
  });
  test('status wording is shared', () => {
    expect(marketStatus({ resolved: false, open: false, outcome: null })).toBe('Awaiting resolution');
    expect(marketStatus({ resolved: true, open: false, outcome: true })).toBe('Resolved YES');
  });
});

test('the lifecycle tab has separate labeled inputs and no duplicate redeem button', () => {
  const desk = { account: ACCOUNT, balance: 0n, manifest } as unknown as LiveDesk;
  const resolved = { ...market, resolved: true, outcome: true, open: false };
  const html = renderToStaticMarkup(<PositionPanel desk={desk} market={resolved} position={{ ...position, walletYes: 1n }} />);
  expect(html).toContain('>Liquidity</button>');
  expect(html.match(/Redeem winning shares/g)).toHaveLength(1);
  expect(html).not.toContain('Redeem winnings<');
});
