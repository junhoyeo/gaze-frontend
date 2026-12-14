/** Read-only capability verification for an already deployed Live manifest. */
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { assertGnoAddress, normalizeTxHash, record } from '../src/live/core/encoding';
import { validateManifest, type DeploymentManifest } from '../src/live/core/manifest';
import type { WalletTransactionRequest } from '../src/live/core/messages';
import { assertNativeTransactionMatches, decodeNativeTransaction, readNativePublicKey } from '../src/live/core/native-transaction';
import { RpcClient } from '../src/live/core/rpc';
import { readSimulationGasPrice, simulateNativeTransaction } from '../src/live/core/simulation';
import { LiveApi } from '../src/live/data/api';
import { HistoryClient } from '../src/live/history/client';

export type PreflightStatus = 'passed' | 'failed' | 'not_checked';
export interface PreflightCheck { id: string; required: boolean; status: PreflightStatus; details?: unknown; error?: string }
export interface PreflightOptions { manifest: string; output: string; knownTx?: string; simulationRequest?: string; origin?: string; account?: string; market?: string }
export interface PreflightReport {
  schemaVersion: 1; kind: string; status: PreflightStatus; startedAt: string; completedAt: string;
  chainMutation: false; walletRequested: false; checks: PreflightCheck[]; deployment?: DeploymentManifest;
  missingRequiredChecks: string[]; limitations: string[];
}
export const REQUIRED_PREFLIGHT_CHECKS = ['manifest', 'deployment_abi_anchor', 'consensus_gas_limit', 'native_gas_price', 'bounded_market_views', 'known_included_native_transaction', 'bounded_position_vault_maker_views', 'native_transaction_simulation', 'rpc_browser_cors'] as const;
const HELP = `Read-only Gaze Live deployment preflight

Usage:
  bun tools/deployment-preflight.ts --manifest PATH --output PATH
    [--known-tx INCLUDED_NATIVE_MSGCALL_HASH]
    [--simulation-request PATH] [--origin https://preview.example]
    [--account PUBLIC_GNO_ADDRESS] [--market ON_CHAIN_MARKET_ID]

The simulation JSON contains {request, publicKey?}; request is the native
WalletTransactionRequest shown in Live review. A fresh buy-preview.json from
tools/live-simulation-check.ts is accepted directly. Only public-key metadata
is used. The tool never connects a wallet, signs, publishes or broadcasts.

Required representative checks: a known successful deployment transaction,
a successful native simulation, and CORS for the intended browser origin.
Missing inputs are recorded as not_checked and cannot produce a full pass.
History is checked when the manifest configures historyUrl.
Position/vault/maker views use the caller and market from the known native call;
--account and --market can supply an explicit representative public position.

Exit codes: 0 passed, 1 failed, 2 required checks not_checked.
`;

export function parsePreflightArgs(args: string[]): PreflightOptions | null {
  if (args.includes('--help') || args.includes('-h')) return null;
  const names = new Map([['--manifest', 'manifest'], ['--output', 'output'], ['--known-tx', 'knownTx'], ['--simulation-request', 'simulationRequest'], ['--origin', 'origin'], ['--account', 'account'], ['--market', 'market']]);
  const values: Record<string, string> = {};
  for (let index = 0; index < args.length; index += 2) {
    const name = names.get(args[index]!); const value = args[index + 1];
    if (!name || !value || value.startsWith('--') || values[name] !== undefined) throw new Error('Invalid or duplicate argument. Use --help for the preflight command.');
    values[name] = value;
  }
  if (!values.manifest || !values.output) throw new Error('--manifest and --output are required. No RPC request was made.');
  if (values.account) assertGnoAddress(values.account);
  if (values.market && !/^[a-f0-9]{64}$/.test(values.market)) throw new Error('--market must be an exact 64-character on-chain market ID.');
  if (values.origin) {
    const origin = new URL(values.origin);
    if (!['http:', 'https:'].includes(origin.protocol) || origin.origin !== values.origin || origin.username || origin.password) throw new Error('--origin must be an exact HTTP(S) browser origin without a path or credentials.');
  }
  return values as unknown as PreflightOptions;
}

export function preflightStatus(checks: PreflightCheck[]): PreflightStatus {
  if (checks.some(check => check.status === 'failed')) return 'failed';
  return REQUIRED_PREFLIGHT_CHECKS.some(id => !checks.some(check => check.id === id && check.status === 'passed'))
    || checks.some(check => check.required && check.status !== 'passed') ? 'not_checked' : 'passed';
}

/** Enforce the tool's read-only RPC contract even if a future adapter adds a method. */
export function readOnlyRpcFetch(fetcher: typeof fetch = globalThis.fetch.bind(globalThis)): typeof fetch {
  return (async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
    if (init?.method !== 'POST' || typeof init.body !== 'string') throw new Error('Preflight RPC only permits explicit JSON-RPC read requests.');
    const body = record(JSON.parse(init.body), 'Preflight RPC request');
    if (!['status', 'block', 'tx', 'consensus_params', 'abci_query'].includes(String(body.method))) throw new Error(`Preflight refuses RPC method ${String(body.method)}.`);
    if (body.method === 'abci_query') {
      const params = record(body.params, 'Preflight query'); const path = String(params.path);
      if (!['vm/qeval_json', 'auth/gasprice', '.app/simulate'].includes(path) && !/^(?:auth\/accounts|bank\/balances)\/g1[0-9a-z]{38}$/.test(path)) throw new Error(`Preflight refuses query path ${path}.`);
    }
    return fetcher(url, { ...init, credentials: 'omit' });
  }) as typeof fetch;
}

export async function runDeploymentPreflight(options: PreflightOptions): Promise<PreflightReport> {
  const startedAt = new Date().toISOString(); const checks: PreflightCheck[] = [];
  let manifest: DeploymentManifest | undefined;
  const check = async (id: string, required: boolean, task: () => Promise<unknown>): Promise<unknown | undefined> => {
    try { const details = await task(); checks.push({ id, required, status: 'passed', details }); return details; }
    catch (error) { checks.push({ id, required, status: 'failed', error: error instanceof Error ? error.message : String(error) }); return undefined; }
  };
  const skip = (id: string, required: boolean, reason: string) => checks.push({ id, required, status: 'not_checked', details: { reason } });
  await check('manifest', true, async () => {
    manifest = validateManifest(await jsonFile(options.manifest, 128_000));
    if (!manifest.anchor) throw new Error('A deployed immutable block anchor is required.');
    return { deploymentId: manifest.deploymentId, chainId: manifest.chainId, rpcUrl: manifest.rpcUrl, anchor: manifest.anchor,
      declaredProtocolRevision: manifest.protocolRevision, declaredGnoRevision: manifest.gnoRevision, realms: manifest.realms };
  });
  if (manifest?.anchor) {
    const deployment = manifest;
    const rpc = new RpcClient(deployment.rpcUrl, readOnlyRpcFetch(), 20_000);
    const api = new LiveApi(rpc, deployment);
    const readiness = await check('deployment_abi_anchor', true, async () => {
      const value = await rpc.verifyDeployment(deployment);
      if (!value.canSign || !value.anchorVerified) throw new Error(value.reason ?? 'The deployment did not pass its identity checks.');
      return { ...value, note: 'Observed API/runtime metadata; manifest revision strings are not remote executable attestations.' };
    });
    await check('consensus_gas_limit', true, async () => ({ maxGasRaw: await rpc.consensusGasLimit() }));
    await check('native_gas_price', true, async () => readSimulationGasPrice(rpc));
    if (readiness) {
      let representativeAccount = options.account, representativeMarket = options.market;
      await check('bounded_market_views', true, async () => {
        const page = await api.markets(0, 1);
        if (!page.markets.length) throw new Error('The bounded view returned no representative deployed market. Seed or select an actual deployment before acceptance.');
        const market = await api.market(page.markets[0]!.id);
        return { total: page.total, checkedCount: page.count, market, nextOffset: page.nextOffset, historicalStateClaimed: false };
      });
      if (options.knownTx) await check('known_included_native_transaction', true, async () => {
        const execution = await rpc.transaction(normalizeTxHash(options.knownTx!));
        if (!execution) throw new Error('The supplied hash is not included. A nonexistent or pending hash cannot verify execution decoding.');
        if (!execution.success) throw new Error('The supplied transaction executed unsuccessfully; supply a representative successful transaction.');
        const raw = record(execution.raw, 'Included transaction');
        if (typeof raw.tx !== 'string') throw new Error('The node returned no native transaction bytes.');
        const decoded = decodeNativeTransaction(raw.tx);
        const deployedCalls = decoded.messages.filter(message => Object.values(deployment.realms).includes(message.value.pkg_path));
        if (!deployedCalls.length) throw new Error('The supplied native transaction does not call a configured deployment realm.');
        await assertNativeTransactionMatches(execution, decoded);
        const marketCall = deployedCalls.find(message => /^[a-f0-9]{64}$/.test(message.value.args[0] ?? ''));
        representativeAccount ??= (marketCall ?? deployedCalls[0])!.value.caller;
        representativeMarket ??= marketCall?.value.args[0];
        return { hash: execution.hash, height: execution.height, success: execution.success, gasWantedRaw: execution.gasWantedRaw,
          gasUsedRaw: execution.gasUsedRaw, signedFeeRaw: execution.feeRaw, nativeCalls: decoded.messages, eventCount: execution.events.length };
      });
      else skip('known_included_native_transaction', true, '--known-tx was not provided.');
      if (representativeAccount && representativeMarket) await check('bounded_position_vault_maker_views', true, async () => {
        const [position, vaultAccounting, makers] = await Promise.all([
          api.position(representativeMarket!, representativeAccount!), api.vaultAccounting(representativeMarket!, representativeAccount!),
          api.bookPositions(representativeAccount!, '', 1),
        ]);
        return { account: representativeAccount, marketId: representativeMarket, position, vaultAccounting, makers,
          source: options.account && options.market ? 'explicit-public-position' : 'included-native-call-and-explicit-overrides',
          historicalStateClaimed: false, makerPageLimit: 1 };
      });
      else skip('bounded_position_vault_maker_views', true, 'Provide --account and --market, or a known native call whose first argument identifies its market.');
      if (options.simulationRequest) await check('native_transaction_simulation', true, async () => {
        const document = record(await jsonFile(options.simulationRequest!, 1_000_000), 'Simulation request');
        const key = document.publicKey == null ? null : readNativePublicKey(document.publicKey);
        const preview = await simulateNativeTransaction(rpc, deployment, document.request as WalletTransactionRequest, key);
        if (!preview.result.success) throw new Error(preview.result.error ?? 'The representative transaction failed native simulation.');
        return { query: '.app/simulate', signed: false, broadcast: false, preview };
      });
      else skip('native_transaction_simulation', true, '--simulation-request was not provided; a route quote is not a native transaction simulation.');
    } else {
      for (const id of ['bounded_market_views', 'known_included_native_transaction', 'bounded_position_vault_maker_views', 'native_transaction_simulation']) skip(id, true, 'Deployment identity or ABI verification failed.');
    }
    if (options.origin) await check('rpc_browser_cors', true, async () => cors(deployment.rpcUrl, options.origin!));
    else skip('rpc_browser_cors', true, '--origin was not provided. Browser CORS was not checked.');
    if (deployment.historyUrl) {
      let historyResponse: { status: number; allowOrigin: string | null } | undefined;
      const historyFetch = (async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
        if (init?.method !== undefined && init.method !== 'GET') throw new Error('Preflight history transport permits GET only.');
        const headers = new Headers(init?.headers); if (options.origin) headers.set('Origin', options.origin);
        const response = await fetch(url, { ...init, method: 'GET', headers, credentials: 'omit' });
        historyResponse = { status: response.status, allowOrigin: response.headers.get('access-control-allow-origin') };
        return response;
      }) as typeof fetch;
      await check('configured_history_service', true, async () => {
        const status = await new HistoryClient(deployment, deployment.historyUrl!, historyFetch).status();
        if (!status.coverage.continuous || !status.coverage.caughtUp) throw new Error('The history service is incomplete or still catching up. Its current identity was checked, but complete-history readiness was not established.');
        return status;
      });
      if (options.origin) await check('history_browser_cors', true, async () => {
        if (!historyResponse || historyResponse.status < 200 || historyResponse.status >= 300 || ![options.origin!, '*'].includes(historyResponse.allowOrigin ?? '')) throw new Error('The history status GET does not allow the intended frontend origin.');
        return { origin: options.origin, method: 'GET', path: '/v1/status', ...historyResponse };
      });
      else skip('history_browser_cors', true, '--origin was not provided. Browser history-service CORS was not checked.');
    } else {
      skip('configured_history_service', false, 'The manifest does not configure an optional history service.');
      skip('history_browser_cors', false, 'No history service is configured.');
    }
  } else {
    for (const id of REQUIRED_PREFLIGHT_CHECKS.filter(id => id !== 'manifest')) skip(id, true, 'No valid deployed manifest with an anchor was provided.');
  }
  return { schemaVersion: 1, kind: 'Read-only Gaze deployment capability preflight', startedAt, completedAt: new Date().toISOString(),
    status: preflightStatus(checks), chainMutation: false, walletRequested: false, checks, ...(manifest ? { deployment: manifest } : {}),
    missingRequiredChecks: checks.filter(check => check.required && check.status === 'not_checked').map(check => check.id),
    limitations: [
      'Passing observed RPC capabilities does not attest the remote binary or verify a browser-wallet signature.',
      'Native simulation runs in temporary state; inclusion, future fees and state changes still require execution verification.',
      'CORS checks inspect HTTP responses for the supplied origin; a real browser and Adena round trip remain a separate acceptance gate.',
      'This tool does not establish namespace ownership, package publication rights, production configuration approval, or elapsed vault cooldown acceptance.',
      'Historical query heights are not assumed to provide versioned Gno VM objects. History completeness is evaluated through the configured history service.',
    ],
  };
}

async function cors(url: string, origin: string): Promise<unknown> {
  const headers = { Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' };
  const options = await fetch(url, { method: 'OPTIONS', headers, credentials: 'omit', signal: AbortSignal.timeout(20_000) });
  const post = await fetch(url, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, credentials: 'omit',
    body: JSON.stringify({ jsonrpc: '2.0', id: 'gaze-preflight-cors', method: 'status', params: {} }), signal: AbortSignal.timeout(20_000) });
  const originAllowed = (response: Response) => [origin, '*'].includes(response.headers.get('access-control-allow-origin') ?? '');
  const tokens = (name: string) => (options.headers.get(name) ?? '').toLowerCase().split(',').map(value => value.trim());
  const methods = tokens('access-control-allow-methods'), allowedHeaders = tokens('access-control-allow-headers');
  if (!options.ok || !post.ok || !originAllowed(options) || !originAllowed(post) || (!methods.includes('post') && !methods.includes('*'))
    || (!allowedHeaders.includes('content-type') && !allowedHeaders.includes('*'))) throw new Error(`RPC CORS does not allow JSON POST from ${origin} (OPTIONS ${options.status}, POST ${post.status}).`);
  const body = record(await post.json(), 'CORS status response');
  if (body.id !== 'gaze-preflight-cors' || body.jsonrpc !== '2.0' || body.error != null || body.result == null) throw new Error('The CORS POST did not return a matching successful status response.');
  return { origin, credentials: 'omit', optionsStatus: options.status, postStatus: post.status,
    allowOrigin: options.headers.get('access-control-allow-origin'), allowMethods: options.headers.get('access-control-allow-methods'),
    allowHeaders: options.headers.get('access-control-allow-headers'), postAllowOrigin: post.headers.get('access-control-allow-origin') };
}

async function jsonFile(path: string, maximum: number): Promise<unknown> {
  const file = resolve(path); const metadata = await stat(file);
  if (!metadata.isFile() || metadata.size > maximum) throw new Error(`Input file exceeds its ${maximum}-byte bound or is not a file.`);
  return JSON.parse(await readFile(file, 'utf8'));
}

if (import.meta.main) {
  try {
    const options = parsePreflightArgs(process.argv.slice(2));
    if (!options) console.log(HELP);
    else {
      const report = await runDeploymentPreflight(options);
      const output = resolve(options.output); await mkdir(dirname(output), { recursive: true });
      await writeFile(output, JSON.stringify(report, (_name, value) => typeof value === 'bigint' ? value.toString() : value, 2) + '\n');
      console.log(JSON.stringify({ status: report.status, output, missingRequiredChecks: report.missingRequiredChecks, checks: report.checks.map(({ id, status }) => ({ id, status })) }, null, 2));
      process.exitCode = report.status === 'passed' ? 0 : report.status === 'failed' ? 1 : 2;
    }
  } catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
}
