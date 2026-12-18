import { decodeMarketPage } from '../data/schema';
import { decodeText, record } from './encoding';
import type { DeploymentManifest } from './manifest';
import type { RpcClient } from './rpc';

const DEPLOYMENT = 'gaze-gnoland-1-v3-c4bcd62fcebb7a0d';
const CREATOR = 'g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl';
const ROOT = `gno.land/r/${CREATOR}/gaze/v3/`;
const ANCHOR = 'C4BCD62FCEBB7A0DE88DFF9F4A5B68ECBEEE14B95ECCC8782D8EF5064918A646';

// gnoland-1 v3 submission receipts. qpkgmeta_json keeps the original AddPackage
// height after approval. Check each frontend target, not just the router ABI.
const submitted = {
  router: 2359042, pmrouter: 2359033, markets: 2359046,
  shares: 2359008, pamm: 2359022, orderbook: 2359029,
};

export function isMainnetDeployment(manifest: DeploymentManifest): boolean {
  return manifest.deploymentId === DEPLOYMENT || (manifest.chainId === 'gnoland-1'
    && Object.values(manifest.realms).some(path => path.startsWith(ROOT)));
}

export function assertMainnetManifest(manifest: DeploymentManifest): void {
  const names = Object.keys(submitted);
  if (manifest.deploymentId !== DEPLOYMENT || manifest.chainId !== 'gnoland-1'
    || manifest.rpcUrl !== 'https://rpc.gno.land'
    || manifest.anchor?.height !== String(submitted.markets) || manifest.anchor.blockHash !== ANCHOR
    || manifest.protocolRevision !== 'd31c058be45ae12b036a2cecb40133e633db9732'
    || manifest.gnoRevision !== 'fc88fda087bf7cc548bf725bde006feff7643ce9'
    || !manifest.capabilities.simulation || !manifest.capabilities.qevalJson
    || Object.keys(manifest.realms).length !== names.length
    || names.some(name => manifest.realms[name] !== ROOT + name)) {
    throw new Error('The manifest does not match the pinned Gaze mainnet deployment.');
  }
}

/** Outside the pinned manifest: read-only payout bindings of the Polygon markets. */
export const MAINNET_PAYOUT_RESOLVER = ROOT + 'payoutresolver';

export class MainnetPendingError extends Error {
  constructor(readonly realm: string) {
    super(`Mainnet is waiting for package approval (${realm}).`);
    this.name = 'MainnetPendingError';
  }
}

export async function verifyMainnetPackages(rpc: RpcClient, signal?: AbortSignal): Promise<void> {
  async function check(name: string, height: number) {
    const path = ROOT + name;
    const result = await rpc.abciQuery('vm/qpkgmeta_json', new TextEncoder().encode(path), '0', signal);
    if (!result.data) throw new Error(`Missing mainnet package metadata for ${name}.`);
    const meta = record(JSON.parse(decodeText(result.data)), 'Mainnet package');
    if (meta.path !== path || meta.creator !== CREATOR || meta.height !== height) {
      throw new Error(`The mainnet ${name} package does not match its submission receipt.`);
    }
    if (meta.status === 'inert' && meta.pending === true) throw new MainnetPendingError(name);
    if (meta.status !== 'live' || (meta.pending !== undefined && meta.pending !== false)) {
      throw new Error(`Cannot verify the live mainnet ${name} package.`);
    }
  }

  // Most retries stop here while the deployment awaits approval.
  await check('router', submitted.router);
  const { router, ...remaining } = submitted;
  await Promise.all(Object.entries(remaining).map(([name, height]) => check(name, height)));
}

export async function readMainnetMarketTotal(rpc: RpcClient, signal?: AbortSignal): Promise<number> {
  const page = decodeMarketPage(await rpc.evaluateJSON(ROOT + 'router', 'FrontendMarketsJSON(0, 1)', '0', signal));
  if (page.offset !== 0 || page.count !== Math.min(1, page.total)) {
    throw new Error('The mainnet market catalog returned an inconsistent first page.');
  }
  return page.total;
}
