import { expect, test } from 'bun:test';
import { bookPosition, vaultPosition, type BookPool, type BookStake, type VaultSide, type VaultStake } from '../src/live/history/pool-math';
const F = 10n ** 18n, P = 10n ** 45n, V = 10n ** 36n;
function pool(): BookPool { return { cycle: '1', inventory: 100n, earned: 0n, claimed: 0n, positions: {}, cycles: { '1': { scale: 0, product: P, segmentDepth: 100n, segmentEarned: 0n, earned: 0n, sums: { '0': 0n } } } }; }
function maker(): BookStake { return { cycle: '1', amount: 100n * F, product: P, sum: 0n, scale: 0, taken: 0n, accrued: 0n }; }
test('pooled views preserve inventory and exact paid consideration across partial and full cycles', () => {
  const p = pool(), owner = maker(); expect(bookPosition(p, owner)).toEqual({ remaining: 100n, pending: 0n });
  p.inventory = 60n; p.earned = 24n; p.cycles['1']!.earned = 24n;
  expect(bookPosition(p, owner)).toEqual({ remaining: 60n, pending: 24n });
  p.inventory = 0n; p.earned = 60n; p.cycles['1']!.earned = 60n; p.cycle = '2';
  expect(bookPosition(p, owner)).toEqual({ remaining: 0n, pending: 60n });
  owner.amount = 0n; owner.accrued = 0n; owner.taken = 60n * F; p.claimed = 60n;
  expect(bookPosition(p, owner)).toEqual({ remaining: 0n, pending: 0n });
});
test('multiple providers retain proportional receivables and the actual unpaid cap', () => {
  const p = pool(), a = maker(), b = maker(); a.amount = 25n * F; b.amount = 75n * F;
  p.inventory = 40n; p.earned = 40n; p.cycles['1']!.earned = 40n;
  expect(bookPosition(p, a)).toEqual({ remaining: 10n, pending: 10n });
  expect(bookPosition(p, b)).toEqual({ remaining: 30n, pending: 30n });
  p.claimed = 35n; expect(bookPosition(p, b).pending).toBe(5n);
});
test('missing cycle provenance never becomes a guessed provider balance', () => {
  const p = pool(); p.cycles = {}; expect(() => bookPosition(p, maker())).toThrow('missing');
});
function side(): VaultSide { return { total: 100n, product: V, scale: 0, sums: { '0': 0n }, times: { '0': 0n }, collateral: 0n, award: { pot: 0n, exposure: 0n, dt: 0n } }; }
function stake(): VaultStake { return { amount: 100n * V, product: V, scale: 0, sum: 0n, time: 0n, pending: 0n, pendingRewards: 0n, claimed: 0n, score: 0n, realized: false }; }
test('vault view separates compounding inventory, sale receivable and funded time rewards', () => {
  const v = side(), s = stake(); expect(vaultPosition(v, s)).toEqual({ shares: 100n, proceeds: 0n, rewards: 0n, claimable: 0n });
  v.total = 60n; v.product = V * 3n / 5n; v.sums['0'] = V * 3n / 10n; v.collateral = 30n;
  v.times['0'] = V * 10n; v.award = { pot: 7n, exposure: 100n * V * 10n, dt: 0n };
  expect(vaultPosition(v, s)).toEqual({ shares: 60n, proceeds: 30n, rewards: 7n, claimable: 37n });
  s.claimed = 30n; s.realized = true; s.pendingRewards = 7n; s.pending = 7n; v.collateral = 0n;
  expect(vaultPosition(v, s)).toEqual({ shares: 60n, proceeds: 0n, rewards: 7n, claimable: 7n });
});
test('legacy category uncertainty never invents a sale or reward split', () => {
  const s = stake(); s.pending = 13n; s.pendingRewards = null;
  expect(vaultPosition(side(), s)).toEqual({ shares: 100n, proceeds: null, rewards: null, claimable: 13n });
});
test('time projection uses the observed share-time interval without changing inventory', () => {
  const v = side(); v.award = { pot: 5n, exposure: 100n * V * 9n, dt: 9n };
  expect(vaultPosition(v, stake())).toEqual({ shares: 100n, proceeds: 0n, rewards: 5n, claimable: 5n });
});

import { newReplayState, replayTransactions, replaySnapshot } from '../src/live/history/replay';
import type { DeploymentManifest } from '../src/live/core/manifest';
import type { LiveMarket } from '../src/live/data/types';
import type { HistoryAction, HistoryTransaction } from '../src/live/history/types';
const OWNER = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5', ID = 'a'.repeat(64), NO = 'b'.repeat(64);
const realms = { router: 'gno.land/r/gauge/router', pamm: 'gno.land/r/gauge/pamm', shares: 'gno.land/r/gauge/shares', orderbook: 'gno.land/r/gauge/orderbook' };
const manifest = { realms } as DeploymentManifest;
function market(): LiveMarket { return { id: ID, yesId: ID, noId: NO, closeTime: 1000n, resolved: false, outcome: null, bootstrapped: false, spotYesBps: null, observedHeight: 0n, observedAt: 0n, reserveYes: 0n, reserveNo: 0n, feeId: '' } as LiveMarket; }
function event(type: string, attributes: Record<string, string>, packagePath = realms.orderbook): HistoryAction { return { type, packagePath, attributes: { version: '1', marketId: ID, ...attributes } }; }
function replay(actions: HistoryAction[], state = newReplayState(), m = market(), height = '1', success = true) {
  const tx = { height, success, marketIds: [ID], actions } as HistoryTransaction;
  replayTransactions(state, m, [tx], manifest, new Set(), height, 10n); return { state, market: m };
}
const cycle = (earned: string) => JSON.stringify({ scale: '0', product: P.toString(), segmentDepth: '100', segmentEarned: '0', earned, indices: [{ scale: '0', sum: '0' }] });
function bookSnapshot(inventory: string, earned: string, cycleId = '1') {
  return event('BookAccountingSnapshot', { poolId: 'book', isYes: 'true', isBid: 'false', level: JSON.stringify({ inventory, earned, claimed: '0', cycle: cycleId }), live: cycle(earned) });
}
test('bounded execution checkpoints reconstruct passive maker fills and preserve ended cycles', () => {
  const owner = event('BookPositionSnapshot', { poolId: 'book', owner: OWNER, state: JSON.stringify({ cycle: '1', amount: (100n * F).toString(), product: P.toString(), sum: '0', scale: '0', taken: '0', accrued: '0', paid: '0' }) });
  const { state, market: m } = replay([bookSnapshot('100', '0'), owner]);
  expect(replaySnapshot(state, ID, OWNER, '1').yes).toBe(100n);
  replay([bookSnapshot('60', '24')], state, m, '2');
  expect(replaySnapshot(state, ID, OWNER, '2').containers['ask:book']).toEqual({ side: 'yes', bid: false, inventory: 60n, pending: 24n });
  replay([event('BookCycleSnapshot', { poolId: 'book', cycle: '1', state: cycle('60') }), bookSnapshot('0', '60', '2')], state, m, '3');
  expect(replaySnapshot(state, ID, OWNER, '3').collateral).toBe(60n);
});
test('replay never applies rolled-back ownership or mutable accounting events', () => {
  const mint = event('ShareMint', { tokenId: ID, amount: '123', to: OWNER }, realms.shares);
  const { state } = replay([mint], undefined, undefined, '1', false);
  expect(replaySnapshot(state, ID, OWNER, '1').yes).toBe(0n);
  replay([mint], state); expect(replaySnapshot(state, ID, OWNER, '1').yes).toBe(123n);
});
test('missing deployment checkpoint support fails with explicit coverage provenance', () => {
  const { state } = replay([event('SharesDeposited', { poolId: 'book', caller: OWNER })]);
  expect(state.complete).toBe(false); expect(state.reasons.join(' ')).toContain('maker accounting checkpoints');
});
function vaultCheckpoint(poolId = 'pool') {
  const side = JSON.stringify({ total: '0', product: V.toString(), scale: '0', collateral: '0', ownedTime: '0', unowned: '0', awarded: false, pot: '0', resetIndices: false, indices: [{ scale: '0', sum: '0', time: '0' }], award: { pot: '0', exposure: '0', dt: '0' } });
  return event('VaultAccountingSnapshot', { poolId, budget: JSON.stringify({ amount: '0', start: '0', last: '0', priced: false, baseline: '0', frozen: true, priceBps: '5000', allocated: '0' }), yes: side, no: side }, realms.router);
}
function poolCheckpoint(poolId = 'pool') {
  return event('PoolSnapshot', { poolId, id0: ID, id1: NO, yesIsToken0: 'true', liquid: 'true', active: 'true', reserve0: '60', reserve1: '40', supply: '10', spotYesBps: '4000', yesProbability: '400000000000000000', probabilityScale: F.toString(), yesCumulative: '0', lastTime: '10', cumulativeAtClose: '0', close: '1000', resolved: 'false' }, 'gno.land/r/gauge/amm');
}
test('price requires explicit router pool selection and accepts omitted fee metadata', () => {
  const { state, market: m } = replay([poolCheckpoint('arbitrary')]);
  expect(m.spotYesBps).toBeNull();
  replay([vaultCheckpoint(), poolCheckpoint()], state, m, '2');
  expect(m.spotYesBps).toBe(4000); expect(state.priceHeight).toBe('2');
  replay([event('Closed', { closedAt: '5' }, realms.pamm)], state, m, '3');
  expect(m.closeTime).toBe(5n); expect(m.open).toBe(false); expect(state.priceHeight).toBe('2');
});
test('vault reset checkpoint clears obsolete scales while normal delta checkpoints merge them', () => {
  const first = vaultCheckpoint(); const { state, market: m } = replay([first]);
  const next = vaultCheckpoint(); const side = JSON.parse(next.attributes.yes!);
  side.indices = [{ scale: '1', sum: '8', time: '9' }]; side.scale = '1'; next.attributes.yes = JSON.stringify(side);
  replay([next], state, m, '2'); expect(state.vault!.yes.sums).toEqual({ '0': 0n, '1': 8n });
  side.resetIndices = true; next.attributes.yes = JSON.stringify(side);
  replay([next], state, m, '3'); expect(state.vault!.yes.sums).toEqual({ '1': 8n });
});

import { readFileSync } from 'node:fs';
import { decodeCheckpoint, type AccountSnapshot } from '../src/live/history/accounting';
import { realmAddress, transactionHash } from '../src/live/history/wire';
test('retained native execution checkpoints reproduce independently queried wallet, maker, vault and reward balances', async () => {
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/live/native/history-replay.json', import.meta.url), 'utf8')) as {
    realms: DeploymentManifest['realms']; sourceDigest: string;
    blocks: { height: string; timestamp: string; transactions: HistoryTransaction[] }[];
    expected: { account: string; marketId: string; authoritative: { yes: string; no: string; collateral: string; snapshot: unknown } }[];
  };
  expect(fixture.sourceDigest).toBe('d6c02366e5b4bd00e0e24ebb25871b64b34927b6e54edc9025b124be21fd80f7');
  const m = { realms: fixture.realms } as DeploymentManifest;
  const custody = new Set(await Promise.all([...Object.values(m.realms), m.realms.pamm.replace(/\/pamm$/, '/amm')].map(realmAddress)));
  const registry = new Map<string, { market: LiveMarket; replay: ReturnType<typeof newReplayState> }>();
  for (const block of fixture.blocks) {
    for (const tx of block.transactions) {
      expect(await transactionHash(tx.txBytes)).toBe(tx.hash);
      if (!tx.success) continue;
      for (const e of tx.actions) if (e.packagePath === m.realms.pamm && e.type === 'Created') {
        const a = e.attributes;
        registry.set(a.marketId!, { market: { ...market(), id: a.marketId!, yesId: a.marketId!, noId: a.noId!, closeTime: BigInt(a.close!) }, replay: newReplayState() });
      }
    }
    const time = BigInt(Math.floor(Date.parse(block.timestamp) / 1000));
    for (const state of registry.values()) replayTransactions(state.replay, state.market, block.transactions, m, custody, block.height, time);
  }
  expect(registry.size).toBe(3); expect(fixture.expected.length).toBe(5);
  for (const expected of fixture.expected) {
    const state = registry.get(expected.marketId)!; expect(state.replay.complete).toBe(true);
    const actual = replaySnapshot(state.replay, expected.marketId, expected.account, fixture.blocks.at(-1)!.height);
    const authoritative = decodeCheckpoint<AccountSnapshot>(JSON.stringify(expected.authoritative.snapshot));
    expect([actual.yes.toString(), actual.no.toString(), actual.collateral.toString()]).toEqual([expected.authoritative.yes, expected.authoritative.no, expected.authoritative.collateral]);
    expect(actual.containers).toEqual(authoritative.containers); expect(actual.vault).toEqual(authoritative.vault);
  }
});
