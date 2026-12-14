import { describe, expect, test } from 'bun:test';
import { actionBudget, applyActionBudgets, gasBudgetForCalls } from '../src/live/core/budgets';
import { validateManifest, type ActionBudget, type DeploymentManifest } from '../src/live/core/manifest';
import { makeCall } from '../src/live/core/messages';
import { LiveApi } from '../src/live/data/api';
import { decodeBookPositionPage, decodePosition, decodeVaultAccounting } from '../src/live/data/schema';

const ACCOUNT = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
const OTHER = 'g18e22n23g462drp4pyszyl6e6mwxkaylthgeeq4';
const ID = 'a'.repeat(64);
function manifest(): DeploymentManifest {
  return validateManifest({ schemaVersion: 1, deploymentId: 'budgets-1', chainId: 'gaze-local', rpcUrl: 'http://127.0.0.1:26657',
    protocolRevision: '1'.repeat(40), gnoRevision: '2'.repeat(40), coinDenom: 'ugnot', shareDecimals: 6,
    realms: { router: 'gno.land/r/gauge/router', pamm: 'gno.land/r/gauge/pamm', shares: 'gno.land/r/gauge/shares', orderbook: 'gno.land/r/gauge/orderbook' },
    gas: { wanted: '1000000000', feeRaw: '1000000', maxDepositRaw: '100000000', actions: {
      'router.BuyWithPolicy': { wanted: '500000000', feeRaw: '500000', maxDepositRaw: '10000000' },
      'router.ClaimProceeds': { wanted: '125000000', feeRaw: '125000', maxDepositRaw: '500000' },
    } }, capabilities: { qevalJson: true, simulation: true } });
}
const call = (functionName = 'BuyWithPolicy', cap = 100_000_000n) => makeCall({ caller: ACCOUNT, packagePath: 'gno.land/r/gauge/router', functionName, args: [], maxDepositRaw: cap });
const side = (proceeds: string, rewards: string) => ({ accountingComplete: true, claimableRaw: String(BigInt(proceeds) + BigInt(rewards)), saleProceedsRaw: proceeds, rewardsRaw: rewards });
function accounting() {
  return { schemaVersion: 1, marketId: ID, account: ACCOUNT, ...side('70', '30'), accountingReason: null,
    yes: side('20', '10'), no: side('50', '20'), cooldownRemaining: '30', unlockAt: '2000000030', observedHeight: '42', observedAt: '2000000000' };
}
function position() {
  return { ...accounting(), walletYesRaw: '9007199254740993', walletNoRaw: '1', vaultYesRaw: '2', vaultNoRaw: '3',
    pendingYesRaw: '30', pendingNoRaw: '70', hasYesDeposit: true, hasNoDeposit: true, hasUnrealizedReward: true, book: [], bookTruncated: false };
}
function bookPage() {
  return { schemaVersion: 1, account: ACCOUNT, positions: [{ marketId: ID, poolId: 'pool-a', isYes: true, isBid: false,
    priceBps: 4000, unitsRaw: '9007199254740993', remainingRaw: '1000', claimableRaw: '200' }],
    nextCursor: 'opaque-next', hasMore: true, observedHeight: '42', observedAt: '2000000000' };
}

describe('Per-action signing ceilings', () => {
  test('storage caps only narrow and original messages remain untouched', () => {
    const original = [call(), call('ClaimProceeds', 10n)];
    const bounded = applyActionBudgets(manifest(), original);
    expect(bounded.map(value => value.value.max_deposit)).toEqual(['10000000ugnot', '10ugnot']);
    expect(original[0]!.value.max_deposit).toBe('100000000ugnot');
    expect(actionBudget(manifest(), call('UnlistedAction')).wanted).toBe('1000000000');
    expect(() => actionBudget(manifest(), { ...call(), value: { ...call().value, pkg_path: 'gno.land/r/unconfigured/path' } })).toThrow('unconfigured');
  });
  test('multi-call ceilings sum until the transaction-wide limit', () => {
    expect(gasBudgetForCalls(manifest(), [call(), call('ClaimProceeds')])).toEqual({ wanted: '625000000', feeRaw: '625000', maxDepositRaw: '100000000' });
    expect(gasBudgetForCalls(manifest(), [call(), call(), call()]).wanted).toBe('1000000000');
    expect(() => gasBudgetForCalls(manifest(), [])).toThrow();
    expect(() => gasBudgetForCalls(manifest(), Array.from({ length: 17 }, () => call()))).toThrow();
  });
  test('invalid aliases, unsafe gas and action ceilings above the global budget fail', () => {
    const invalidProfiles: Record<string, ActionBudget>[] = [
      { 'router.BuyWithPolicy': { wanted: '1000000001', feeRaw: '1', maxDepositRaw: '0' } },
      { 'missing.BuyWithPolicy': { wanted: '1', feeRaw: '1', maxDepositRaw: '0' } },
      { 'router.unexported': { wanted: '1', feeRaw: '1', maxDepositRaw: '0' } },
      { 'router.BuyWithPolicy': { wanted: '1', feeRaw: '01', maxDepositRaw: '0' } },
    ];
    for (const patch of invalidProfiles) { const value = manifest(); value.gas.actions = patch; expect(() => validateManifest(value)).toThrow(); }
    const value = manifest(); value.gas.wanted = '9007199254740992'; expect(() => validateManifest(value)).toThrow('safe integer');
  });
  test('history URL allows browser-reachable HTTPS and local HTTP only', () => {
    expect(validateManifest({ ...manifest(), historyUrl: 'https://history.example.test/' }).historyUrl).toBe('https://history.example.test');
    for (const historyUrl of ['http://remote.example.test', 'https://user:password@example.test', 'https://example.test/?token=secret']) expect(() => validateManifest({ ...manifest(), historyUrl })).toThrow();
  });
});

describe('Exact vault category accounting', () => {
  test('side totals and aggregate categories conserve claimable raw amounts', () => {
    const result = decodeVaultAccounting(accounting());
    expect(result.claimable).toBe(100n); expect(result.proceeds).toBe(70n); expect(result.rewards).toBe(30n);
    expect(result.yes.proceeds! + result.no.proceeds!).toBe(result.proceeds!);
    const held = decodePosition(position());
    expect(held.walletYes).toBe(9_007_199_254_740_993n); expect(held.accountingComplete).toBe(true);
  });
  test('fabricated exact categories, inconsistent sides and mixed completeness fail', () => {
    expect(() => decodeVaultAccounting({ ...accounting(), rewardsRaw: '31' })).toThrow('reconcile');
    expect(() => decodeVaultAccounting({ ...accounting(), yes: side('21', '10') })).toThrow('reconcile');
    expect(() => decodeVaultAccounting({ ...accounting(), accountingComplete: false })).toThrow('Incomplete');
    expect(() => decodePosition({ ...position(), saleProceedsRaw: null })).toThrow('reconcile');
  });
  test('legacy attribution stays unknown while combined collateral is preserved', () => {
    const reason = 'legacy_pending_collateral_not_attributed';
    const result = decodeVaultAccounting({ ...accounting(), accountingComplete: false, accountingReason: reason,
      saleProceedsRaw: null, rewardsRaw: null, yes: { accountingComplete: false, claimableRaw: '30', saleProceedsRaw: null, rewardsRaw: null } });
    expect(result.claimable).toBe(100n); expect(result.proceeds).toBeNull(); expect(result.rewards).toBeNull();
    expect(result.no.proceeds).toBe(50n); expect(result.accountingReason).toBe(reason);
    expect(decodePosition({ ...position(), accountingComplete: undefined, accountingReason: undefined, saleProceedsRaw: null, rewardsRaw: null }).accountingReason).toBe('accounting_api_unavailable');
  });
});

describe('Full maker pagination', () => {
  test('opaque cursors, both sides and exact quantities survive decoding', () => {
    const value = bookPage(); value.positions.push({ ...value.positions[0]!, isBid: true });
    const page = decodeBookPositionPage(value);
    expect(page.positions).toHaveLength(2); expect(page.positions[0]!.units).toBe(9_007_199_254_740_993n);
    expect(page.nextCursor).toBe('opaque-next');
  });
  test('duplicated positions, empty continuations and mismatched cursor flags fail', () => {
    const value = bookPage();
    expect(() => decodeBookPositionPage({ ...value, positions: [value.positions[0], value.positions[0]] })).toThrow('Duplicate');
    expect(() => decodeBookPositionPage({ ...value, positions: [] })).toThrow('continuation');
    expect(() => decodeBookPositionPage({ ...value, hasMore: false })).toThrow('continuation');
    expect(() => decodeBookPositionPage({ ...value, positions: Array.from({ length: 101 }, () => value.positions[0]) })).toThrow();
  });
  test('API binds returned owner and cursor without treating transport height as an archival guarantee', async () => {
    const requests: string[] = [];
    let response: unknown = bookPage();
    const api = new LiveApi({ evaluateJSON: async <T>(_realm: string, expression: string, height?: string) => { requests.push(expression + '@' + height); return response as T; }, getBalance: async () => 0n }, manifest());
    await api.bookPositions(ACCOUNT, 'prior', 100, '12');
    expect(requests[0]).toContain('"prior", 100)@12');
    // Pinned Gno can return latest VM objects and header metadata at requested 12.
    response = { ...bookPage(), account: OTHER };
    await expect(api.bookPositions(ACCOUNT)).rejects.toThrow('owner');
    response = bookPage(); await expect(api.bookPositions(ACCOUNT, 'opaque-next')).rejects.toThrow('cursor');
    await expect(api.bookPositions(ACCOUNT, '', 101)).rejects.toThrow('request');
  });
});
