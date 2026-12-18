import { describe, expect, test } from 'bun:test';
import { HistoryClient } from '../src/live/history/client';
import { newReplayState, replayOwners, replaySnapshot, replayTransactions } from '../src/live/history/replay';
import { makeSnapshot, emptySnapshot, openingLedger, applyBlockAccounting, publicPosition, blockEffects, encodeCheckpoint, decodeCheckpoint, type BlockEffects } from '../src/live/history/accounting';
import { decodeIndexedTransaction, decodeHistoryTx, transactionHash, realmAddress, decodeHistoryBlock } from '../src/live/history/wire';
import { HistoryStore } from '../tools/indexer/store';
import { historyHandler } from '../tools/indexer/server';
import type { DeploymentManifest } from '../src/live/core/manifest';
import type { LiveMarket, LivePosition, VaultAccounting } from '../src/live/data/types';
import type { HistoricalTradePoint, HistoryTransaction } from '../src/live/history/types';
import { readFileSync } from 'node:fs';
import { normalizeTxHash } from '../src/live/core/encoding';

const A = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5', B = 'g1wfjhxmmvwejhyh6lta047h6lta047h6ly7qcew';
const ID = 'a'.repeat(64), NO = 'b'.repeat(64), HASH = 'CC'.repeat(32), TIME = '2026-12-14T00:00:00Z';
const manifest: DeploymentManifest = { schemaVersion: 1, deploymentId: 'history-test', chainId: 'dev', rpcUrl: 'http://127.0.0.1:26657', protocolRevision: '1'.repeat(40), gnoRevision: '2'.repeat(40), coinDenom: 'ugnot', shareDecimals: 6,
  realms: { router: 'gno.land/r/gaze/router', pamm: 'gno.land/r/gaze/pamm', shares: 'gno.land/r/gaze/shares', orderbook: 'gno.land/r/gaze/orderbook' }, gas: { wanted: '1000000', feeRaw: '1', maxDepositRaw: '1' }, capabilities: { qevalJson: true, simulation: true }, anchor: { height: '1', blockHash: HASH } };
const market: LiveMarket = { id: ID, yesId: ID, noId: NO, title: 'Real market', creator: A, resolver: A, collateralDenom: 'ugnot', closeTime: 2_000_000_000n, resolved: false, outcome: null, open: true, bootstrapped: true, feeId: '', spotYesBps: 4000, feeBps: 30, resolverFeeBps: 0, reserveYes: 100n, reserveNo: 100n, vaultYes: 0n, vaultNo: 0n, book: { yes: { asks: [], bids: [] }, no: { asks: [], bids: [] } }, observedHeight: 1n, observedAt: 0n };
function effects(): BlockEffects { return { acquisitions: [], disposals: [], transfers: [], flux: new Map(), uncertain: new Map(), trades: [] }; }
function tx(height = '1'): HistoryTransaction { return { hash: HASH, height, index: 0, timestamp: TIME, success: true, error: null, callers: [A], accounts: [A], marketIds: [ID], calls: [{ type: '/vm.m_call', caller: A, packagePath: manifest.realms.router, functionName: 'BuyWithPolicy', args: [ID], sendRaw: '100' }], actions: [], memo: '', gasFeeRaw: '1', storageDepositRaw: '2', storageRefundRaw: '0', txBytes: '' }; }
function block(height: string, hash = HASH) { return { height, hash, previousHash: null, timestamp: TIME, encodedTransactions: [], results: [] }; }
function fakeFetch(handler: (request: Request) => Response): typeof fetch { return (async (url: string | URL | Request) => handler(new Request(url))) as typeof fetch; }

describe('history native data', () => {
  test('derives protocol realm addresses by the pinned Gno algorithm', async () => {
    expect(await realmAddress(manifest.realms.pamm)).toBe('g1z2drj2m0vf9p0jtvxuveaqw5dfgyh4fzm4j0d2');
    expect(await realmAddress(manifest.realms.router)).toBe('g1drquunl5pyf2cw4xnadswsne9rc8y6al300tyu');
  });
  test('decodes independently retained real native MsgCall bytes', async () => {
    const fixtureTransaction = JSON.parse(readFileSync(new URL('./fixtures/live/native/buy-tx.json', import.meta.url), 'utf8'));
    const decoded = decodeHistoryTx(fixtureTransaction.result.tx);
    expect(decoded.calls[0]!.type).toBe('/vm.m_call');
    expect(decoded.calls[0]!.functionName).toBe('BuyWithPolicy');
    expect(decoded.feeRaw).not.toBeNull();
    expect(await transactionHash(fixtureTransaction.result.tx)).toBe(normalizeTxHash(fixtureTransaction.result.hash));
  });
  test('requires block identity and a one-to-one execution-result association', () => {
    const wire = { block_meta: { block_id: { hash: HASH } }, block: { header: { chain_id: 'dev', height: '1', time: TIME }, data: { txs: [] } } };
    expect(decodeHistoryBlock(wire, { height: '1', results: { deliver_tx: [] } }, 'dev', 1n).hash).toBe(HASH);
    expect(() => decodeHistoryBlock(wire, { height: '1', results: { deliver_tx: [{}] } }, 'dev', 1n)).toThrow('count');
    expect(() => decodeHistoryBlock(wire, { height: '1', results: {} }, 'different', 1n)).toThrow('identity');
  });
});

describe('exact cost, custody and proceeds accounting', () => {
  test('buy, partial sale, and reload preserve exact remaining acquisition cost', () => {
    const ledger = openingLedger(emptySnapshot(A, ID, '0'), true), ledgers = new Map([[A, ledger]]);
    const e = effects(); e.acquisitions.push({ account: A, side: 'yes', quantity: 250n, cost: 100n });
    applyBlockAccounting(ledgers, new Map([[A, { ...emptySnapshot(A, ID, '1'), yes: 250n }]]), e, [tx()]);
    const next = effects(); next.disposals.push({ account: A, side: 'yes', quantity: 50n, proceeds: 30n });
    applyBlockAccounting(ledgers, new Map([[A, { ...emptySnapshot(A, ID, '2'), yes: 200n }]]), next, []);
    const restored = decodeCheckpoint<typeof ledger>(encodeCheckpoint(ledger)), p = publicPosition(restored, market);
    expect(p.remainingCostBasisRaw).toBe('80'); expect(p.realizedPnlRaw).toBe('10'); expect(p.unrealizedPnlRaw).toBe('0');
    expect(p.gasFeeRaw).toBe('1'); expect(p.storageDepositRaw).toBe('2');
  });
  test('book deposit/withdraw are custody, passive fill realizes exactly once, claim does not', () => {
    const ledger = openingLedger(emptySnapshot(A, ID, '0'), true); ledger.yes = { quantity: 100n, cost: 40n }; ledger.snapshot.yes = 100n;
    const ledgers = new Map([[A, ledger]]), deposited = { ...emptySnapshot(A, ID, '1'), yes: 100n, containers: { 'ask:pool': { side: 'yes' as const, bid: false, inventory: 100n, pending: 0n } } };
    const first = effects(); first.flux.set(`${A}/ask:pool`, { inventoryIn: 100n, inventoryOut: 0n, pendingOut: 0n, rewardOut: 0n });
    applyBlockAccounting(ledgers, new Map([[A, deposited]]), first, []); expect(ledger.realized).toBe(0n);
    const filled = { ...deposited, height: '2', yes: 60n, collateral: 24n, containers: { 'ask:pool': { side: 'yes' as const, bid: false, inventory: 60n, pending: 24n } } };
    applyBlockAccounting(ledgers, new Map([[A, filled]]), effects(), []); expect(ledger.realized).toBe(8n); expect(ledger.yes.cost).toBe(24n);
    const claim = effects(); claim.flux.set(`${A}/ask:pool`, { inventoryIn: 0n, inventoryOut: 60n, pendingOut: 24n, rewardOut: 0n });
    applyBlockAccounting(ledgers, new Map([[A, { ...emptySnapshot(A, ID, '3'), yes: 60n }]]), claim, []);
    expect(ledger.realized).toBe(8n); expect(ledger.yes.cost).toBe(24n);
  });
  test('bid fills acquire cost basis from collateral consumed, acquired shares survive claim', () => {
    const base = emptySnapshot(A, ID, '0'); base.collateral = 100n; base.containers['bid:pool'] = { side: 'no', bid: true, inventory: 100n, pending: 0n };
    const ledger = openingLedger(emptySnapshot(A, ID, '0'), true); ledger.snapshot = base;
    const after = { ...emptySnapshot(A, ID, '1'), no: 50n, collateral: 80n, containers: { 'bid:pool': { side: 'no' as const, bid: true, inventory: 80n, pending: 50n } } };
    applyBlockAccounting(new Map([[A, ledger]]), new Map([[A, after]]), effects(), []);
    expect(ledger.no).toEqual({ quantity: 50n, cost: 20n }); expect(ledger.realized).toBe(0n);
  });
  test('vault fills separate sale profit from reward income; claim preserves lifetime totals', () => {
    const ledger = openingLedger(emptySnapshot(A, ID, '0'), true); ledger.no = { quantity: 100n, cost: 50n }; ledger.snapshot.no = 100n; ledger.snapshot.vault.no.shares = 100n;
    const after = emptySnapshot(A, ID, '1'); after.no = 60n; after.collateral = 34n; after.vault.no = { shares: 60n, proceeds: 30n, rewards: 4n };
    const ledgers = new Map([[A, ledger]]); applyBlockAccounting(ledgers, new Map([[A, after]]), effects(), []);
    expect(ledger.realized).toBe(10n); expect(ledger.rewards).toBe(4n);
    const claim = effects(); claim.flux.set(`${A}/vault:no`, { inventoryIn: 0n, inventoryOut: 0n, pendingOut: 30n, rewardOut: 4n });
    const claimed = emptySnapshot(A, ID, '2'); claimed.no = 60n; claimed.vault.no.shares = 60n;
    applyBlockAccounting(ledgers, new Map([[A, claimed]]), claim, []);
    expect(ledger.realized).toBe(10n); expect(ledger.rewards).toBe(4n);
  });
  test('recipient transfers carry known basis and propagate missing sender history', () => {
    const a = openingLedger(emptySnapshot(A, ID, '0'), true), b = openingLedger(emptySnapshot(B, ID, '0'), true); a.yes = { quantity: 101n, cost: 51n }; a.snapshot.yes = 101n;
    const e = effects(); e.transfers.push({ from: A, to: B, side: 'yes', quantity: 51n });
    const ledgers = new Map([[A, a], [B, b]]);
    applyBlockAccounting(ledgers, new Map([[A, { ...emptySnapshot(A, ID, '1'), yes: 50n }], [B, { ...emptySnapshot(B, ID, '1'), yes: 51n }]]), e, []);
    expect(a.yes.cost! + b.yes.cost!).toBe(51n); expect(b.yes.cost).toBe(25n);
    a.yes.cost = null; const next = effects(); next.transfers.push({ from: A, to: B, side: 'yes', quantity: 10n });
    applyBlockAccounting(ledgers, new Map([[A, { ...emptySnapshot(A, ID, '2'), yes: 40n }], [B, { ...emptySnapshot(B, ID, '2'), yes: 61n }]]), next, []);
    expect(b.yes.cost).toBeNull(); expect(publicPosition(b, market).reasons.join(' ')).toContain('Incoming transfer');
  });
  test('split conserves odd-unit input across both outcomes, merge disposes both', () => {
    const entry = tx(); entry.calls = [{ type: '/vm.m_call', caller: A, packagePath: manifest.realms.pamm, functionName: 'Merge' }]; entry.actions = [{ packagePath: manifest.realms.pamm, type: 'Split', attributes: { marketId: ID, caller: A, recipient: A, shares: '101', used: '101' } }];
    const e = blockEffects([entry], market, manifest, new Set()); expect(e.acquisitions.map(o => o.cost)).toEqual([51n, 50n]);
    entry.actions = [{ packagePath: manifest.realms.pamm, type: 'Merged', attributes: { marketId: ID, caller: A, recipient: A, merged: '3', collateralOut: '3' } }];
    expect(blockEffects([entry], market, manifest, new Set()).disposals.map(o => o.proceeds)).toEqual([2n, 1n]);
  });
  test('a sale with opposite residuals cannot invent realized P&L', () => {
    const entry = tx();
    const receipt = { schemaVersion: 1, kind: 'receipt', action: 'sell', marketId: ID, account: A, recipient: A, buyYes: true, allowVaultMint: false,
      inputRaw: '100', inputSharesRaw: '100', minimumOutputRaw: '0', collateralOutRaw: '50', desiredSharesRaw: '0', refundRaw: '0', oppositeVaultSharesRaw: '0', returnedYesRaw: '1', returnedNoRaw: '2',
      deadline: '2000000300', observedHeight: '1', observedAt: '2000000000', bookLimitBps: 0, feeBps: 30, resolverFeeBps: 0, feesRaw: null, chainFeesExcluded: true,
      routes: [{ venue: 'amm', collateralRaw: '50', sharesRaw: '99' }] };
    entry.actions = [{ packagePath: manifest.realms.router, type: 'TradeReceipt', attributes: { receipt: JSON.stringify(receipt) } }];
    const ledger = openingLedger(emptySnapshot(A, ID, '0'), true); ledger.yes = { quantity: 100n, cost: 40n }; ledger.snapshot.yes = 100n;
    const e = blockEffects([entry], market, manifest, new Set());
    applyBlockAccounting(new Map([[A, ledger]]), new Map([[A, { ...emptySnapshot(A, ID, '1'), yes: 1n, no: 2n }]]), e, [entry]);
    expect(ledger.realized).toBeNull(); expect(ledger.no.cost).toBeNull();
    expect(ledger.reasons.join(' ')).toContain('realized P&L unknown');
  });
  test('unknown state changes never become invented balancing trades or zero cost', () => {
    const ledger = openingLedger(emptySnapshot(A, ID, '0'), true);
    applyBlockAccounting(new Map([[A, ledger]]), new Map([[A, { ...emptySnapshot(A, ID, '1'), yes: 123n }]]), effects(), []);
    const p = publicPosition(ledger, market); expect(p.basisKnown).toBe(false); expect(p.realizedPnlRaw).toBeNull(); expect(p.unrealizedPnlRaw).toBeNull(); expect(p.reasons.length).toBeGreaterThan(0);
  });
  test('keeps quantities above the JS safe integer bound exact across checkpoints', () => {
    const ledger = openingLedger(emptySnapshot(A, ID, '0'), true), n = 2n ** 100n + 1n;
    const e = effects(); e.acquisitions.push({ account: A, side: 'yes', quantity: n, cost: n - 1n });
    applyBlockAccounting(new Map([[A, ledger]]), new Map([[A, { ...emptySnapshot(A, ID, '1'), yes: n }]]), e, []);
    expect(decodeCheckpoint<typeof ledger>(encodeCheckpoint(ledger)).yes.quantity).toBe(n);
  });
});

describe('individual order custody and executions', () => {
  const pmrouter = 'gno.land/r/gaze/pmrouter', deployment = { ...manifest, realms: { ...manifest.realms, pmrouter } };
  const orderHash = 'f'.repeat(64), replacement = 'e'.repeat(64);
  const order = (type: string, shares: string, collateral: string, extra: Record<string, string> = {}) => ({ packagePath: pmrouter, type,
    attributes: { owner: B, marketId: ID, orderHash, isBuy: 'true', isYes: 'true', shares, collateral, ...extra } });
  const transfer = (from: string, to: string, amount: string) => ({ packagePath: manifest.realms.shares, type: 'ShareTransfer', attributes: { version: '1', tokenId: ID, from, to, amount } });

  test('trusted order events index both maker and nested taker and cannot lose market attribution', async () => {
    const encoded = JSON.parse(readFileSync(new URL('./fixtures/live/native/buy-tx.json', import.meta.url), 'utf8')).result.tx;
    const taker = await realmAddress('gno.land/r/gaze/test-holder');
    const fill = order('OrderFilled', '40', '24', { taker, to: A });
    const decode = (path: string, marketId: string) => decodeIndexedTransaction(encoded, { ResponseBase: { Error: null,
      Events: [{ '@type': '/tm.Event', pkg_path: path, type: fill.type, attrs: Object.entries({ ...fill.attributes, marketId }).map(([key, value]) => ({ key, value })) }] } }, block('1'), 0, deployment);
    const entry = await decode(pmrouter, ID);
    expect(entry.accounts).toContain(B); expect(entry.accounts).toContain(taker); expect(entry.marketIds).toEqual([ID]);
    expect((await decode(pmrouter + '_other', ID)).actions).toEqual([]);
    await expect(decode(pmrouter, '')).rejects.toThrow('market identity');
  });

  test('unified sale counts the receipt once and credits the passive bidder, even after edit, expiry and payout', async () => {
    const router = await realmAddress(manifest.realms.router), engine = await realmAddress(pmrouter), custody = new Set([router, engine]);
    const state = newReplayState(), m = { ...market }, seller = openingLedger(emptySnapshot(A, ID, '0'), true), maker = openingLedger(emptySnapshot(B, ID, '0'), true);
    const ledgers = new Map([[A, seller], [B, maker]]);
    const step = (height: string, actions: HistoryTransaction['actions']) => {
      const entry = { ...tx(height), actions };
      replayTransactions(state, m, [entry], deployment, custody, height, 10n);
      const e = blockEffects([entry], m, deployment, custody);
      applyBlockAccounting(ledgers, new Map(replayOwners(state).map(owner => [owner, replaySnapshot(state, ID, owner, height)])), e, [entry]);
      return e;
    };
    state.wallets[A] = { yes: 100n, no: 0n }; seller.yes = { quantity: 100n, cost: 45n }; seller.snapshot.yes = 100n;
    step('1', [order('OrderPlaced', '100', '60', { caller: B })]);
    expect(maker.snapshot.collateral).toBe(60n);
    const receipt = { schemaVersion: 1, kind: 'receipt', action: 'sell', marketId: ID, account: A, recipient: A, buyYes: true, allowVaultMint: false,
      inputRaw: '50', inputSharesRaw: '50', minimumOutputRaw: '0', collateralOutRaw: '29', desiredSharesRaw: '0', refundRaw: '0', oppositeVaultSharesRaw: '0', returnedYesRaw: '0', returnedNoRaw: '0',
      deadline: '2000000300', observedHeight: '1', observedAt: '2000000000', bookLimitBps: 5000, feeBps: 30, resolverFeeBps: 0, feesRaw: null, chainFeesExcluded: true,
      routes: [{ venue: 'book', collateralRaw: '5', sharesRaw: '10' }, { venue: 'orders', collateralRaw: '24', sharesRaw: '40' }, { venue: 'amm', collateralRaw: '0', sharesRaw: '0' }],
      bookTruncated: false, bookFills: [{ venue: 'orders', orderHash, collateralRaw: '24', sharesRaw: '40', priceSharesRaw: '100', priceCollateralRaw: '60' },
        { venue: 'book', orderHash: '', collateralRaw: '5', sharesRaw: '10', priceSharesRaw: '10000', priceCollateralRaw: '5000' }] };
    const routed = { packagePath: manifest.realms.router, type: 'TradeReceipt', attributes: { receipt: JSON.stringify(receipt) } };
    const fill = order('OrderFilled', '40', '24', { taker: router, to: A });
    expect(() => blockEffects([{ ...tx(), actions: [routed] }], m, deployment, custody)).toThrow('missing individual maker');
    expect(() => blockEffects([{ ...tx(), actions: [order('OrderFilled', '40', '23', { taker: router, to: A }), routed] }], m, deployment, custody)).toThrow('differs');
    const effects = step('2', [transfer(A, router, '50'), transfer(router, engine, '40'), fill, routed]);
    expect(effects.trades).toHaveLength(1); expect(effects.disposals).toHaveLength(1);
    expect(seller.realized).toBe(7n); expect(seller.yes).toEqual({ quantity: 50n, cost: 23n });
    expect(maker.yes).toEqual({ quantity: 40n, cost: 24n }); expect(maker.snapshot.collateral).toBe(36n);
    step('3', [order('OrderCancelled', '0', '36', { to: B }), order('OrderPlaced', '90', '37', { caller: B, orderHash: replacement }),
      order('OrderReplaced', '0', '0', { oldOrderHash: orderHash, orderHash: replacement }), order('OrdersPruned', '0', '0')]);
    expect(maker.snapshot.collateral).toBe(37n); expect(maker.yes.cost).toBe(24n);
    step('4', [order('OrderCancelled', '0', '37', { to: B, orderHash: replacement }), transfer(engine, B, '40'), order('ProceedsClaimed', '40', '0', { to: B })]);
    expect(maker.snapshot.collateral).toBe(0n); expect(maker.yes).toEqual({ quantity: 40n, cost: 24n }); expect(maker.realized).toBe(0n); expect(maker.reasons).toEqual([]);
  });

  test('same-block gifted ask, direct fill, cancellation and claim retain basis and leave no phantom custody', async () => {
    const engine = await realmAddress(pmrouter), custody = new Set([engine]);
    const state = newReplayState(), m = { ...market }, giver = openingLedger(emptySnapshot(A, ID, '0'), true), maker = openingLedger(emptySnapshot(B, ID, '0'), true);
    state.wallets[A] = { yes: 100n, no: 0n }; giver.yes = { quantity: 100n, cost: 40n }; giver.snapshot.yes = 100n;
    const actions = [transfer(A, engine, '100'), order('OrderPlaced', '100', '60', { caller: A, isBuy: 'false' }),
      transfer(engine, A, '50'), order('OrderFilled', '50', '30', { taker: A, to: A, isBuy: 'false' }),
      order('OrderCancelled', '50', '0', { to: B, isBuy: 'false' }), transfer(engine, B, '50'), order('ProceedsClaimed', '0', '30', { to: B, isBuy: 'false' })];
    const entry = { ...tx(), actions };
    replayTransactions(state, m, [entry], deployment, custody, '1', 10n);
    const e = blockEffects([entry], m, deployment, custody);
    applyBlockAccounting(new Map([[A, giver], [B, maker]]), new Map(replayOwners(state).map(owner => [owner, replaySnapshot(state, ID, owner, '1')])), e, [entry]);
    // Block-period weighted average: (40 + 30) * 100 / 150 = 46 transferred.
    expect(giver.yes).toEqual({ quantity: 50n, cost: 24n }); expect(maker.yes).toEqual({ quantity: 50n, cost: 23n });
    expect(maker.realized).toBe(7n); expect(maker.snapshot.collateral).toBe(0n); expect(maker.reasons).toEqual([]);
    expect(() => replayTransactions(state, m, [{ ...tx(), actions: [order('OrderFilled', '50', '30', { taker: A, to: A, isBuy: 'false' })] }], deployment, custody, '2', 10n)).toThrow('exceeds observed');
  });

  test('native snapshots count expired escrow, claimable shares and proceeds but reject incomplete history', () => {
    const identity = { marketId: ID, account: B, observedHeight: 1n, observedAt: 10n, accountingReason: null, cooldownRemaining: 0n, unlockAt: 0n };
    const zero = { proceeds: 0n, rewards: 0n, claimable: 0n, accountingComplete: true };
    const expired = { marketId: ID, account: B, active: true, partialFill: true, fillable: false, expiresAt: 9n, expired: true, priceBps: null, sharesFilled: 22n, collateralFilled: 11n };
    const position: LivePosition = { ...identity, ...zero, walletYes: 5n, walletNo: 3n, vaultYes: 0n, vaultNo: 0n, claimableProceeds: 0n,
      pendingYes: 0n, pendingNo: 0n, hasYesDeposit: false, hasNoDeposit: false, hasUnrealizedReward: false, book: [], bookTruncated: false,
      orders: [{ ...expired, id: orderHash, isYes: true, isBid: false, shares: 51n, collateral: 25n, remaining: 29n, claimable: 11n },
        { ...expired, id: replacement, isYes: false, isBid: true, shares: 82n, collateral: 41n, remaining: 30n, claimable: 22n }] };
    const vault: VaultAccounting = { ...identity, ...zero, yes: zero, no: zero };
    expect(makeSnapshot(position, vault, [])).toMatchObject({ yes: 34n, no: 25n, collateral: 41n });
    expect(() => makeSnapshot({ ...position, ordersTruncated: true }, vault, [])).toThrow('incomplete');
  });
});

describe('persistent history API', () => {
  test('fee history completeness follows the backfill boundary and per-call attribution', async () => {
    const genesis = new HistoryStore(':memory:', manifest);
    const late = new HistoryStore(':memory:', manifest, 5n);
    try {
      const ledger = openingLedger(emptySnapshot(A, ID, '1'), true);
      genesis.commit({ block: block('1'), transactions: [tx()], markets: [{ market, creationHeight: '1' }], ledgers: [ledger], trades: [] }, '1');
      expect(genesis.account(A, { limit: 10 }).totals).toEqual({ gasFeeRaw: '1', storageDepositRaw: '2', storageRefundRaw: '0', feeHistoryComplete: true });
      const shared = tx('2'); shared.hash = 'DD'.repeat(32); shared.callers = [A, B]; shared.calls = [...shared.calls, { ...shared.calls[0]!, caller: B }];
      genesis.commit({ block: block('2', shared.hash), transactions: [shared], markets: [{ market, creationHeight: '1' }], ledgers: [{ ...ledger, snapshot: emptySnapshot(A, ID, '2') }], trades: [] }, '2');
      expect(genesis.account(A, { limit: 10 }).totals.feeHistoryComplete).toBeFalse();
      const resumed = tx('5'); resumed.hash = 'EE'.repeat(32);
      late.commit({ block: block('5', resumed.hash), transactions: [resumed], markets: [{ market, creationHeight: '1' }], ledgers: [ledger], trades: [] }, '5');
      expect(late.account(A, { limit: 10 }).totals.feeHistoryComplete).toBeFalse();
    } finally { genesis.close(); late.close(); }
  });
  test('atomically stores, pages, validates identity, and rolls back transactions/state together', async () => {
    const store = new HistoryStore(':memory:', manifest);
    try {
      const ledger = openingLedger(emptySnapshot(A, ID, '1'), true);
      store.commit({ block: block('1'), transactions: [tx()], markets: [{ market, creationHeight: '1' }], ledgers: [ledger], trades: [] }, '2');
      const second = tx('2'); second.hash = 'DD'.repeat(32);
      store.commit({ block: block('2', second.hash), transactions: [second], markets: [{ market, creationHeight: '1' }], ledgers: [{ ...ledger, snapshot: emptySnapshot(A, ID, '2') }], trades: [] }, '2');
      const client = new HistoryClient(manifest, 'http://127.0.0.1:8788', fakeFetch(historyHandler(store)));
      const first = await client.account(A, { marketId: ID, limit: 1 }); expect(first.transactions[0]!.height).toBe('2'); expect(first.nextCursor).toBe('2:0');
      expect((await client.account(A, { marketId: ID, limit: 1, cursor: first.nextCursor! })).transactions[0]!.height).toBe('1');
      expect((await client.market(ID)).points.map(p => p.height)).toEqual(['1', '2']);
      store.rollback(1n); expect((await client.status()).indexedTransactions).toBe(1); expect((await client.account(A)).positions[0]!.asOfHeight).toBe('1');
      const wrong = new HistoryClient({ ...manifest, deploymentId: 'other' }, 'http://127.0.0.1:8788', fakeFetch(historyHandler(store)));
      await expect(wrong.status()).rejects.toThrow('different deployment');
    } finally { store.close(); }
  });
  test('separate bounded receipt pages preserve more than 100 identical routed calls in one transaction', async () => {
    const store = new HistoryStore(':memory:', manifest);
    try {
      const points: HistoricalTradePoint[] = Array.from({ length: 101 }, (_, index) => ({ hash: HASH, transactionIndex: 0, receiptIndex: index, height: '1', timestamp: TIME,
        account: A, recipient: A, action: 'buy', outcome: 'yes', collateralRaw: '10', sharesRaw: '25', averagePriceNumerator: '10', averagePriceDenominator: '25',
        oppositeVaultSharesRaw: '0', priceKind: 'directional-execution', source: 'executed-receipt' }));
      store.commit({ block: block('1'), transactions: [tx()], markets: [{ market, creationHeight: '1' }], ledgers: [], trades: points.map(point => ({ marketId: ID, point })) }, '1');
      const client = new HistoryClient(manifest, 'http://127.0.0.1:8788', fakeFetch(historyHandler(store)));
      const first = await client.market(ID, { limit: 100 });
      expect(first.points.length).toBe(1); expect(first.trades.length).toBe(100); expect(first.nextCursor).toBeNull(); expect(first.tradesNextCursor).toBe('1:0:1');
      const last = await client.market(ID, { limit: 100, tradesCursor: first.tradesNextCursor! });
      expect(last.trades.length).toBe(1); expect(last.trades[0]!.receiptIndex).toBe(0); expect(last.tradesNextCursor).toBeNull();
      expect(new Set([...first.trades, ...last.trades].map(t => `${t.hash}:${t.receiptIndex}`)).size).toBe(101);
    } finally { store.close(); }
  });
  test('rejects read-service mutation, oversized pages and cross-origin permissive defaults', () => {
    const store = new HistoryStore(':memory:', manifest), handler = historyHandler(store, ['http://localhost:4321']);
    try {
      expect(handler(new Request('http://local/v1/status', { method: 'POST' })).status).toBe(405);
      expect(handler(new Request(`http://local/v1/accounts/${A}?limit=101`)).status).toBe(400);
      expect(handler(new Request('http://local/v1/status', { headers: { origin: 'http://unconfigured' } })).headers.has('access-control-allow-origin')).toBe(false);
    } finally { store.close(); }
  });
  test('validates every native call and rejects false basis-known claims', async () => {
    const store = new HistoryStore(':memory:', manifest);
    try {
      const ledger = openingLedger(emptySnapshot(A, ID, '1'), true);
      store.commit({ block: block('1'), transactions: [tx()], markets: [{ market, creationHeight: '1' }], ledgers: [ledger], trades: [] }, '1');
      const response = store.account(A, { limit: 50 }); response.transactions[0]!.calls = [null as never];
      const client = new HistoryClient(manifest, 'http://127.0.0.1:8788', (async () => Response.json(response)) as unknown as typeof fetch);
      await expect(client.account(A)).rejects.toThrow();
      response.transactions[0]!.calls = []; response.positions[0]!.basisKnown = false;
      await expect(client.account(A)).rejects.toThrow('basis');
    } finally { store.close(); }
  });
});

import { HistoryScanner } from '../tools/indexer/scanner';
import { RpcClient } from '../src/live/core/rpc';
import { LiveNodeFixture } from './fixtures/live/node';
test('untouched genesis or pre-boundary markets cannot masquerade as complete catch-up', async () => {
  const fixture = new LiveNodeFixture(); fixture.height = 1n;
  const m = fixture.manifest('http://127.0.0.1:26657'), store = new HistoryStore(':memory:', m);
  const fetcher = (async (_url: unknown, init: RequestInit) => {
    const b = JSON.parse(String(init.body)); let response: unknown;
    if (b.method === 'block') response = { jsonrpc: '2.0', id: b.id, result: { block_meta: { block_id: { hash: m.anchor!.blockHash } }, block: { header: { chain_id: m.chainId, height: '1', time: TIME }, data: { txs: [] } } } };
    else if (b.method === 'block_results') response = { jsonrpc: '2.0', id: b.id, result: { height: '1', results: { deliver_tx: [] } } };
    else response = fixture.rpc(b);
    return Response.json(response);
  }) as typeof fetch;
  try {
    const scanner = new HistoryScanner(m, store, {}, new RpcClient(m.rpcUrl, fetcher));
    await expect(scanner.scan()).rejects.toThrow('no witnessed creation');
    expect(store.coverage().continuous).toBe(false); expect(store.coverage().caughtUp).toBe(false); expect(store.lastHeight()).toBe(1n);
  } finally { store.close(); }
});
test('failed transaction creation events never introduce a market or a false zero opening state', async () => {
  const fixture = new LiveNodeFixture(); fixture.height = 1n;
  const m = fixture.manifest('http://127.0.0.1:26657'), store = new HistoryStore(':memory:', m);
  const encoded = JSON.parse(readFileSync(new URL('./fixtures/live/native/buy-tx.json', import.meta.url), 'utf8')).result.tx;
  const attrs = { marketId: ID, noId: NO, collateral: 'ugnot', close: '2000000000', creator: A, resolver: A };
  const failed = { ResponseBase: { Error: { message: 'storage charge failed after VM returned' }, Log: 'rollback', Events: [{ '@type': '/tm.Event', pkg_path: m.realms.pamm, type: 'Created', attrs: Object.entries(attrs).map(([key, value]) => ({ key, value })) }] } };
  const fetcher = (async (_url: unknown, init: RequestInit) => {
    const b = JSON.parse(String(init.body)); let response: unknown;
    if (b.method === 'block') response = { jsonrpc: '2.0', id: b.id, result: { block_meta: { block_id: { hash: m.anchor!.blockHash } }, block: { header: { chain_id: m.chainId, height: '1', time: TIME }, data: { txs: [encoded] } } } };
    else if (b.method === 'block_results') response = { jsonrpc: '2.0', id: b.id, result: { height: '1', results: { deliver_tx: [failed] } } };
    else response = fixture.rpc(b);
    return Response.json(response);
  }) as typeof fetch;
  try {
    const scanner = new HistoryScanner(m, store, {}, new RpcClient(m.rpcUrl, fetcher));
    await expect(scanner.scan()).rejects.toThrow('no witnessed creation');
    expect(store.latestMarkets()).toEqual([]); expect(store.status().indexedTransactions).toBe(1);
    const included = store.account(A, { limit: 100 }).transactions[0]!; expect(included.success).toBe(false); expect(included.actions).toEqual([]);
  } finally { store.close(); }
});
