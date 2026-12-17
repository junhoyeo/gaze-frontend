/** Read-only native simulation probe. Run against a seeded disposable local node. */
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { bytesToBase64, decodeText } from '../src/live/core/encoding';
import { applyActionBudgets } from '../src/live/core/budgets';
import { validateManifest } from '../src/live/core/manifest';
import { makeCall, makeTransaction } from '../src/live/core/messages';
import { RpcClient } from '../src/live/core/rpc';
import { decodeSimulationResult, encodeSimulationTransaction, readSimulationPublicKey, simulateNativeTransaction, verifySimulationBeforeSigning } from '../src/live/core/simulation';
import { newSigningMemo } from '../src/live/core/transactions';
import { LiveApi } from '../src/live/data/api';
import { buyTrade, createOrder, sellTrade } from '../src/live/data/actions';
import { decodeReceipts } from '../src/live/data/schema';

const [manifestPath, outputPath] = process.argv.slice(2);
if (!manifestPath || !outputPath) throw new Error('Usage: bun tools/live-simulation-check.ts <manifest.json> <evidence-directory>');
const wire = JSON.parse(await readFile(manifestPath, 'utf8'));
const manifest = validateManifest(wire);
if (manifest.chainId !== 'gaze-local' || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(manifest.rpcUrl).hostname)) throw new Error('This fixture probe is restricted to a disposable loopback gaze-local chain.');
if (typeof wire.sourceDigest !== 'string' || !/^[a-f0-9]{64}$/.test(wire.sourceDigest)) throw new Error('The seeded fixture manifest must retain its production-source digest.');
const rpc = new RpcClient(manifest.rpcUrl, fetch, 60_000);
await mkdir(outputPath, { recursive: true });
const account = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
const marketId = wire.fixtureMarkets[0];
const api = new LiveApi(rpc, manifest);
assert((await rpc.verifyDeployment(manifest)).anchorVerified, 'Expected a verified local fixture.');
const json = (value: unknown) => JSON.stringify(value, (_key, item) => typeof item === 'bigint' ? item.toString() : item, 2);
const save = async (name: string, value: unknown) => writeFile(join(outputPath, `${name}.json`), json(value) + '\n');
const state = async () => ({ balance: (await rpc.getBalance(account)).toString(), position: await api.position(marketId, account),
  auth: decodeText((await rpc.abciQuery(`auth/accounts/${account}`)).data!), market: await api.market(marketId) });
const before = await state();
await save('before', before);
await save('gas-price-wire', await rpc.abciQuery('auth/gasprice'));
const key = await readSimulationPublicKey(rpc, account);
await save('public-key', key);
const deadline = String(Math.floor(Date.now() / 1000) + 600);
const buy = applyActionBudgets(manifest, [makeCall({ caller: account, packagePath: manifest.realms.router, functionName: 'BuyWithPolicy',
  args: [marketId, 'true', '1000000', '1', '9999', account, 'false', deadline], sendRaw: '1000000', maxDepositRaw: manifest.gas.maxDepositRaw })])[0]!;
const request = makeTransaction(manifest, [buy], newSigningMemo());
const raw = await rpc.simulateEncodedTransaction(encodeSimulationTransaction(request, key));
await save('buy-raw', { transaction: bytesToBase64(encodeSimulationTransaction(request, key)), result: bytesToBase64(raw) });
const decoded = decodeSimulationResult(raw);
await save('buy-decoded', decoded);
assert.equal(decoded.success, true, decoded.error);
const preview = await simulateNativeTransaction(rpc, manifest, request, key);
await save('buy-preview', preview);
assert.equal(preview.result.success, true, preview.result.error);
await verifySimulationBeforeSigning(rpc, manifest, preview, preview.request);
const failedCall = structuredClone(buy);
failedCall.value.args[3] = '9223372036854775807';
const failure = await simulateNativeTransaction(rpc, manifest, makeTransaction(manifest, [failedCall], newSigningMemo()), key);
await save('minimum-output-failure', failure);
assert.equal(failure.result.success, false);
const expired = structuredClone(buy); expired.value.args[7] = '1';
const deadlineFailure = await simulateNativeTransaction(rpc, manifest, makeTransaction(manifest, [expired], newSigningMemo()), key);
await save('deadline-failure', deadlineFailure);
assert.equal(deadlineFailure.result.success, false);
const insufficientStorage = structuredClone(buy); insufficientStorage.value.max_deposit = '1ugnot';
const storageFailure = await simulateNativeTransaction(rpc, manifest, makeTransaction(manifest, [insufficientStorage], newSigningMemo()), key);
await save('storage-cap-failure', storageFailure);
assert.equal(storageFailure.result.success, false);
const lowGas = { ...request, gasWanted: 20_000, gasFee: 1 };
const lowGasBytes = await rpc.simulateEncodedTransaction(encodeSimulationTransaction(lowGas, key));
const lowGasFailure = decodeSimulationResult(lowGasBytes);
await save('gas-exhaustion-failure', { transaction: bytesToBase64(encodeSimulationTransaction(lowGas, key)), result: bytesToBase64(lowGasBytes), decoded: lowGasFailure });
assert.equal(lowGasFailure.success, false);
if (before.position.walletYes > 1n) {
  const sell = applyActionBudgets(manifest, [makeCall({ caller: account, packagePath: manifest.realms.router, functionName: 'SellWithSweep',
    args: [marketId, 'true', (before.position.walletYes / 2n).toString(), '1', '0', account, deadline], maxDepositRaw: manifest.gas.maxDepositRaw })])[0]!;
  const sale = await simulateNativeTransaction(rpc, manifest, makeTransaction(manifest, [sell], newSigningMemo()), key);
  await save('sell-preview', sale);
  assert.equal(sale.result.success, true, sale.result.error);
}
if (api.unifiedOrders) {
  assert(before.market.fifo?.registered, 'The seeded market must accept individual orders.');
  const context = { account, manifest };
  const terms = { marketId, deadline: BigInt(deadline) };
  const buyParams = { ...terms, buyYes: true, input: 1_000_000n, bookLimitBps: 9999 };
  const quote = await api.quoteBuy({ account, ...buyParams });
  const calls = [
    buyTrade(context, { ...buyParams, minOutput: quote.desiredShares }),
    createOrder(context, { marketId, isYes: true, isBid: true, shares: 1_000_000n, collateral: 450_000n,
      partialFill: true, expiresAt: terms.deadline }),
  ];
  if (before.position.walletYes > 1n) {
    const sellParams = { ...terms, sellYes: true, input: before.position.walletYes / 2n, bookLimitBps: 1 };
    const sale = await api.quoteSell({ account, ...sellParams });
    calls.push(sellTrade(context, { ...sellParams, minOutput: sale.collateralOut }));
  }
  for (const call of calls) {
    const request = makeTransaction(manifest, applyActionBudgets(manifest, [call]), newSigningMemo());
    const result = await simulateNativeTransaction(rpc, manifest, request, key);
    await save(`unified-${call.value.func}`, result);
    assert.equal(result.result.success, true, result.result.error);
    if (call.value.func !== 'MakeOrder') {
      const receipts = decodeReceipts(result.result.events, manifest.realms.router);
      assert.equal(receipts.length, 1);
      assert.ok(receipts[0]!.bookFills, 'Expected a unified execution receipt.');
    }
  }
}
const after = await state();
await save('after', after);
// Observation heights/times can advance; all actual account/market state must be identical.
const strip = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(strip);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([name]) => !['observedHeight', 'observedTime', 'observedAt'].includes(name)).map(([name, item]) => [name, strip(item)]));
  return value;
};
assert.equal(json(strip(after)), json(strip(before)), 'Simulation changed committed account or market state.');
const summary = { runtime: manifest.gnoRevision, protocol: manifest.protocolRevision, sourceDigest: wire.sourceDigest, deploymentId: manifest.deploymentId,
  query: '.app/simulate', signed: false, broadcast: false, stateUnchanged: true, gasPrice: preview.gasPrice,
  buyGasUsedRaw: preview.result.gasUsedRaw, recommendedGasWantedRaw: preview.recommendedGasWantedRaw, recommendedFeeRaw: preview.recommendedFeeRaw,
  storageDepositRaw: preview.result.storageDepositRaw, consensusGasLimitRaw: preview.consensusGasLimitRaw,
  failures: ['aggregate minimum output', 'expired deadline', 'insufficient positive storage cap', 'gas exhaustion'] };
await save('summary', summary);
console.log(json(summary));
