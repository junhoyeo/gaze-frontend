import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { CaptureRPC, FIXTURE_ACCOUNT, broadcastFingerprint, halfOfAcquired, localManifest, positionView, transactionReceipt } from './evidence';

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`../fixtures/live/native/${name}.json`, import.meta.url), 'utf8'));
const reference = 'gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze';
// The pinned native captures predate both the rename and the address-qualified namespace.
const legacyRouter = 'gno.land/r/gauge/router';
const marketId = '9330d701cec34fa0681c4c1c698c996b5a68e351656cb54bb402a6b7fd770277';
const buyHash = '184F0432C25F97D6E84EB00EAE56D9DF4CC9C51EAFBDF661A99DFC1F4F53C002';
const sellHash = '22DF2DC751DB3E113CECA49B908794A5A74546BF431DB1672227F03AB9FA3DF0';
function manifest() {
  return { schemaVersion: 1, deploymentId: 'local-acceptance-test', chainId: 'gaze-local', rpcUrl: 'http://127.0.0.1:26657',
    protocolRevision: '88619ac0a2e5b87b8b2f36b5a8d4c3e027a7f9bc', gnoRevision: '9956370d367859acac54491ab8b6a57022ed8662',
    realms: { router: `${reference}/router`, pamm: `${reference}/pamm`, shares: `${reference}/shares`, orderbook: `${reference}/orderbook` },
    coinDenom: 'ugnot', shareDecimals: 6, gas: { feeRaw: '1000000', wanted: '1000000000', maxDepositRaw: '100000000' },
    capabilities: { qevalJson: true, simulation: true }, anchor: { height: '1', blockHash: 'A'.repeat(64) } };
}

describe('real-extension evidence boundary', () => {
  test('accepts actual native transaction bytes and receipts, including the returned sale share', () => {
    const buy = transactionReceipt(fixture('buy-tx'), buyHash, 'buy', marketId, legacyRouter);
    const sell = transactionReceipt(fixture('sell-tx'), sellHash, 'sell', marketId, legacyRouter);
    expect(buy.account).toBe(FIXTURE_ACCOUNT);
    expect(buy.desiredSharesRaw).toBe('19827462');
    expect(halfOfAcquired(buy)).toBe(9913731n);
    expect(sell.returnedYesRaw).toBe('1');
    expect(sell.returnedNoRaw).toBe('0');
    expect(sell.collateralOutRaw).toBe('4975106');
  });

  test('rejects a different lookup hash, transaction bytes, or receipt identity', () => {
    expect(() => transactionReceipt(fixture('buy-tx'), sellHash, 'buy', marketId, legacyRouter)).toThrow('lookup hash');
    const wrongBytes = fixture('buy-tx'); wrongBytes.result.tx = Buffer.from('different bytes').toString('base64');
    expect(() => transactionReceipt(wrongBytes, buyHash, 'buy', marketId, legacyRouter)).toThrow('Transaction bytes do not match');
    expect(() => transactionReceipt(fixture('buy-tx'), buyHash, 'sell', marketId, legacyRouter)).toThrow('receipt action');
    expect(() => transactionReceipt(fixture('buy-tx'), buyHash, 'buy', '0'.repeat(64), legacyRouter)).toThrow('receipt market');
  });

  test('accepts a receipt only from the verified local router', () => {
    const router = localManifest(manifest()).realms.router;
    const body = fixture('buy-tx');
    expect(() => transactionReceipt(body, buyHash, 'buy', marketId, router)).toThrow('trusted router');
    // Synthetic event issuer for this filter test only, not a new native capture.
    const event = body.result.tx_result.ResponseBase.Events.find((event: { type?: string }) => event.type === 'TradeReceipt');
    event.pkg_path = router;
    expect(transactionReceipt(body, buyHash, 'buy', marketId, router).action).toBe('buy');
  });

  test('binds a captured extension broadcast to the exact included native bytes', () => {
    const tx = fixture('buy-tx').result.tx;
    expect(broadcastFingerprint(JSON.stringify({ method: 'broadcast_tx_commit', params: { tx } }))).toEqual({ method: 'broadcast_tx_commit', hash: buyHash });
    expect(broadcastFingerprint(JSON.stringify({ method: 'abci_query', params: { data: tx } }))).toBeNull();
    expect(broadcastFingerprint('not JSON')).toBeNull();
    expect(() => broadcastFingerprint(JSON.stringify({ method: 'broadcast_tx_sync', params: { tx: 'not base64' } }))).toThrow();
  });

  test('decodes the actual reloaded on-chain position without floating-point conversion', () => {
    const position = positionView(fixture('position-reloaded'));
    expect(position.walletYesRaw).toBe('9913732');
    expect(position.walletNoRaw).toBe('0');
    expect(position.observedHeight).toBe('108');
  });

  test('limits acceptance to the anchored local reference deployment', () => {
    expect(localManifest(manifest()).chainId).toBe('gaze-local');
    expect(() => localManifest({ ...manifest(), rpcUrl: 'https://rpc.onyx.testnets.gno.land:443' })).toThrow('loopback');
    expect(() => localManifest({ ...manifest(), chainId: 'onyx-1' })).toThrow('gaze-local');
    expect(() => localManifest({ ...manifest(), anchor: undefined })).toThrow('anchor');
    const { realms } = manifest();
    for (const name of Object.keys(realms)) {
      expect(() => localManifest({ ...manifest(), realms: { ...realms, [name]: `gno.land/r/gaze/${name}` } })).toThrow('reference realms');
    }
    expect(() => localManifest({ ...manifest(), realms: { ...realms, router: `gno.land/r/${FIXTURE_ACCOUNT}/gaze/router` } })).toThrow('reference realms');
    expect(() => localManifest({ ...manifest(), realms: { ...realms, extra: `${reference}/extra` } })).toThrow('reference realms');
  });

  test('the collector refuses any broadcast method before making a network request', async () => {
    const collector = new CaptureRPC(localManifest(manifest()), '/unused');
    await expect(collector.call('broadcast_tx_commit', { tx: fixture('buy-tx').result.tx }, 'forbidden')).rejects.toThrow('read-only');
  });
});
