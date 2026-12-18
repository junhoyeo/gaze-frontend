import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { decodeText, encodeText } from '../src/live/core/encoding';
import { assertMainnetManifest, isMainnetDeployment, MainnetPendingError } from '../src/live/core/mainnet';
import { unifiedOrders, validateManifest } from '../src/live/core/manifest';
import { RpcClient } from '../src/live/core/rpc';
import { LiveNodeFixture } from './fixtures/live/node';

function setup() {
  const manifest = validateManifest(JSON.parse(readFileSync('public/deployments/mainnet.json', 'utf8')));
  const node = new LiveNodeFixture(structuredClone(manifest));
  const rpc = new RpcClient(manifest.rpcUrl, (async (_url, init) => {
    const request = JSON.parse(String(init?.body));
    return Response.json(node.rpc(request));
  }) as typeof fetch);
  return { manifest, node, rpc };
}

test('pending stops before qeval, then a fresh live probe accepts an empty market catalog', async () => {
  const { manifest, node, rpc } = setup();
  node.pendingActivation = true;
  await expect(rpc.verifyDeployment(manifest)).rejects.toBeInstanceOf(MainnetPendingError);
  expect(node.reads.map(read => read.method)).toEqual(['status', 'block', 'abci_query']);
  node.pendingActivation = false;
  const ready = await rpc.verifyDeployment(manifest);
  expect(ready).toMatchObject({ canSign: true, anchorVerified: true, marketTotal: 0 });
  expect(unifiedOrders(manifest)).toBe(true);
  node.pendingActivation = true;
  await expect(rpc.verifyDeployment(manifest)).rejects.toBeInstanceOf(MainnetPendingError);
});

test('renaming a saved mainnet setup cannot bypass the receipt checks; unrelated custom deployments stay custom', async () => {
  const { manifest, rpc } = setup();
  const renamed = { ...manifest, deploymentId: 'custom' };
  expect(isMainnetDeployment(renamed)).toBe(true);
  await expect(rpc.verifyDeployment(renamed)).rejects.toThrow('pinned');
  expect(isMainnetDeployment({ ...renamed, chainId: 'qa' })).toBe(false);
  expect(() => assertMainnetManifest({ ...manifest, rpcUrl: 'https://example.org' })).toThrow('pinned');
  await expect(rpc.verifyDeployment({ ...manifest, anchor: undefined })).rejects.toThrow('pinned');
  manifest.realms.extra = 'gno.land/r/other/realm';
  await expect(rpc.verifyDeployment(manifest)).rejects.toThrow('pinned');
});

test('a mismatched block or ABI blocks mainnet even after approval', async () => {
  const { rpc, manifest, node } = setup();
  node.deployment!.anchor!.blockHash = 'AA'.repeat(32);
  await expect(rpc.verifyDeployment(manifest)).rejects.toThrow('reset');
  node.deployment!.anchor = manifest.anchor;
  node.unified = false;
  await expect(rpc.verifyDeployment(manifest)).rejects.toThrow('unified');
  node.unified = true;
  const evaluate = rpc.evaluateJSON.bind(rpc);
  rpc.evaluateJSON = async <T>(...args: Parameters<RpcClient['evaluateJSON']>) => {
    const result = await evaluate<Record<string, unknown>>(...args);
    if (args[1] === 'FrontendVersionJSON()') result.pmrouterPath = manifest.realms.router;
    return result as T;
  };
  await expect(rpc.verifyDeployment(manifest)).rejects.toThrow('pmrouter');
});

test('a live router alone cannot authorize unverified packages', async () => {
  const { rpc, manifest } = setup();
  const query = rpc.abciQuery.bind(rpc);
  let override: Record<string, unknown>;
  rpc.abciQuery = async (...args) => {
    const result = await query(...args);
    if (args[0] === 'vm/qpkgmeta_json' && new TextDecoder().decode(args[1]) === manifest.realms.pmrouter) {
      result.data = encodeText(JSON.stringify({ ...JSON.parse(decodeText(result.data!)), ...override }));
    }
    return result;
  };
  for (override of [{ height: 2359034 }, { creator: 'other' }, { path: manifest.realms.router }, { status: 'absent' }, { pending: true }]) {
    await expect(rpc.verifyDeployment(manifest)).rejects.toThrow('pmrouter');
  }
  override = { status: 'inert', pending: true };
  await expect(rpc.verifyDeployment(manifest)).rejects.toBeInstanceOf(MainnetPendingError);
});

test('an inconsistent catalog cannot be treated as a valid empty launch', async () => {
  const { rpc, manifest } = setup();
  const evaluate = rpc.evaluateJSON.bind(rpc);
  rpc.evaluateJSON = async <T>(...args: Parameters<RpcClient['evaluateJSON']>) => {
    const result = await evaluate<Record<string, unknown>>(...args);
    if (args[1].startsWith('FrontendMarketsJSON')) result.total = 1;
    return result as T;
  };
  await expect(rpc.verifyDeployment(manifest)).rejects.toThrow('catalog');
});
