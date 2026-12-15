/** Opt-in desktop acceptance. This file never substitutes a wallet/RPC or auto-approves Adena. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { createServer } from 'node:http';
import { createServer as createIPCServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { spawnSync } from 'node:child_process';
import { chromium, type BrowserContext } from 'playwright';
import { formatUnits, parseUnits } from '../../src/live/core/amounts';
import { record } from '../../src/live/core/encoding';
import { decodeNativeTransaction } from '../../src/live/core/native-transaction';
import { RpcClient } from '../../src/live/core/rpc';
import { ADENA, CaptureRPC, FIXTURE_ACCOUNT, broadcastFingerprint, halfOfAcquired, localManifest, raw, textView, transactionReceipt, writeJSON } from './evidence';

const usage = `Usage: bun tests/acceptance/adena-local.ts
  --manifest /absolute/path/to/deployment.json
  --protocol /absolute/path/to/gazeprotocol
  --toolchain /absolute/path/to/build/live/toolchain.json
  --extension-zip /absolute/path/to/adena-extension-v1.24.0.zip
  --chrome /absolute/path/to/chrome-for-testing
  [--buy 10] [--output test-results/adena-local/<timestamp>] [--preflight]

The node must already be running and seeded. Only the public gnodev fixture
account on loopback gaze-local is accepted. The browser uses a new isolated
profile. Import the disposable fixture manually and approve both requests in
Adena. No password, seed phrase, or real wallet profile is accepted by this CLI.
See tests/acceptance/README.md for setup and evidence requirements.`;

const flags = new Map<string, string>();
let preflightOnly = false;
for (let i = 2; i < process.argv.length; i++) {
  const argument = process.argv[i]!;
  if (argument === '--help') { console.log(usage); process.exit(0); }
  if (argument === '--preflight') { preflightOnly = true; continue; }
  assert(['--manifest', '--protocol', '--toolchain', '--extension-zip', '--chrome', '--buy', '--output'].includes(argument), usage);
  const value = process.argv[++i];
  assert(value && !value.startsWith('--'), `Missing value for ${argument}\n${usage}`);
  assert(!flags.has(argument), `Duplicate ${argument}`);
  flags.set(argument, value);
}
function required(name: string) { const value = flags.get(name); assert(value, `Missing ${name}\n${usage}`); return path.resolve(value); }
const manifestPath = required('--manifest');
const protocol = required('--protocol');
const toolchainPath = required('--toolchain');
const extensionZip = required('--extension-zip');
const chrome = required('--chrome');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const output = path.resolve(flags.get('--output') ?? `test-results/adena-local/${stamp}`);
const privateRoot = path.resolve(`test-results/adena-profiles/${stamp}`);
const extensionPath = path.join(privateRoot, 'extension');
const profile = path.join(privateRoot, 'profile');
const buyInput = flags.get('--buy') ?? '10';
const buyRaw = parseUnits(buyInput);
assert(buyRaw > 0n && buyRaw <= 100_000_000n, 'Choose a local acceptance buy between 0 and 100 GNOT.');
await fs.mkdir(path.dirname(output), { recursive: true });
await fs.mkdir(output); // Never mix a previous acceptance session with this one.

const report: Record<string, unknown> = {
  schemaVersion: 1, recordedAt: new Date().toISOString(), status: 'started',
  realWalletSigningVerified: false, actualNodeExecutionVerified: false, uiReloadVerified: false,
  walletProviderSubstituted: false, rpcSubstituted: false, automaticWalletApproval: false,
  fixtureAccount: FIXTURE_ACCOUNT, walletRelease: ADENA, browserApprovals: [], screenshots: [],
};
let context: BrowserContext | undefined;
let server: ReturnType<typeof createServer> | undefined;
const terminal = createInterface({ input: process.stdin, output: process.stdout });
let interrupted = false;
async function interrupt() {
  if (interrupted) return;
  interrupted = true;
  report.status = 'interrupted';
  report.error = 'The operator stopped the run. Inspect the original wallet attempt in the preserved profile before starting another transaction.';
  await writeJSON(output, 'report', report);
  await context?.close().catch(() => undefined);
  server?.close();
  terminal.close();
  process.exit(130);
}
process.once('SIGINT', () => { void interrupt(); });
terminal.once('SIGINT', () => { void interrupt(); });
function command(program: string, args: string[], cwd?: string) {
  const result = spawnSync(program, args, { cwd, encoding: 'utf8', timeout: 120_000 });
  assert(!result.error && result.status === 0, `${path.basename(program)} failed: ${result.error?.message ?? result.stderr}`);
  return result.stdout.trim();
}
async function approval(message: string) {
  assert(process.stdin.isTTY, 'Use an interactive desktop terminal for the actual wallet approvals.');
  const answer = await terminal.question(`${message}\nType ready after completing that step in the browser, or Ctrl+C to stop: `);
  assert.equal(answer.trim().toLowerCase(), 'ready', 'Acceptance stopped; no replacement transaction is submitted.');
}
async function ipcPreflight() {
  if (process.platform === 'win32') return;
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'gaze-adena-ipc-'));
  const socket = createIPCServer();
  try {
    await new Promise<void>((resolve, reject) => { socket.once('error', reject); socket.listen(path.join(directory, 'probe.sock'), resolve); });
  } catch (error) {
    throw new Error(`Full Chrome requires local IPC sockets, which this environment rejected. Run this acceptance on a desktop with normal browser support. No platform restriction is bypassed. (${String(error)})`);
  } finally {
    if (socket.listening) await new Promise<void>(resolve => socket.close(() => resolve()));
    await fs.rm(directory, { recursive: true, force: true });
  }
}

try {
  const manifest = localManifest(JSON.parse(await fs.readFile(manifestPath, 'utf8')));
  report.deployment = manifest;
  const releaseHash = createHash('sha256').update(await fs.readFile(extensionZip)).digest('hex');
  assert.equal(releaseHash, ADENA.zipSha256, 'The extension ZIP differs from the pinned official release.');
  report.extensionArchiveVerified = true;
  report.browserVersion = command(chrome, ['--version']);
  const toolchain = record(JSON.parse(await fs.readFile(toolchainPath, 'utf8')));
  assert.equal(toolchain.gnoRevision, manifest.gnoRevision, 'Manifest and toolchain revisions differ.');
  const binaries = record(toolchain.binaries);
  const binDirectory = path.join(path.dirname(toolchainPath), 'bin');
  for (const binary of ['gno', 'gnodev', 'gnokey']) {
    const sha = createHash('sha256').update(await fs.readFile(path.join(binDirectory, binary))).digest('hex');
    assert.equal(sha, binaries[binary], `${binary} differs from the pinned build manifest.`);
  }
  report.toolchain = { gnoRevision: toolchain.gnoRevision, goVersion: toolchain.goVersion, binaries };
  const rpc = new RpcClient(manifest.rpcUrl);
  const readiness = await rpc.verifyDeployment(manifest);
  assert(readiness.canSign, 'The running node did not verify this deployment anchor and ABI.');
  report.deploymentVerified = true;
  // This explicit check produces a useful failure before Chrome's process-singleton abort.
  await ipcPreflight();
  const protocolRevision = command('git', ['rev-parse', 'HEAD'], protocol);
  assert.equal(protocolRevision, manifest.protocolRevision, 'Protocol checkout differs from the running manifest.');
  assert.equal(command('git', ['status', '--porcelain'], protocol), '', 'Commit or remove protocol working-tree changes before acceptance.');
  const frontendRevision = command('git', ['rev-parse', 'HEAD']);
  assert.equal(command('git', ['status', '--porcelain']), '', 'Run from a clean committed frontend checkout.');
  report.frontendRevision = frontendRevision;
  await fs.access(path.resolve('dist/app/live/market/index.html'));
  if (preflightOnly) { report.status = 'preflight_passed'; console.log('Preflight passed. No browser or wallet request was started.'); }
  else {
    await fs.writeFile(path.join(output, 'frontend-build.log'), command('bun', ['run', 'build']) + '\n');
    assert.equal(command('git', ['rev-parse', 'HEAD']), frontendRevision, 'Frontend revision changed while building.');
    assert.equal(command('git', ['status', '--porcelain']), '', 'Frontend source changed while building.');
    report.frontendBuiltFromRecordedRevision = true;
    await writeJSON(output, 'report', report);
    await fs.mkdir(privateRoot, { recursive: true });
    command('python3', ['-c', 'import pathlib,zipfile,sys; target=pathlib.Path(sys.argv[2]).resolve(); target.mkdir(parents=True); z=zipfile.ZipFile(sys.argv[1]); assert all((target/n).resolve().is_relative_to(target) for n in z.namelist()); z.extractall(target)', extensionZip, extensionPath]);
    const extensionManifest = record(JSON.parse(await fs.readFile(path.join(extensionPath, 'manifest.json'), 'utf8')));
    assert.equal(extensionManifest.version, ADENA.version);
    assert.equal(extensionManifest.name, 'Adena');
    const dist = path.resolve('dist');
    const mime: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.avif': 'image/avif', '.woff2': 'font/woff2' };
    server = createServer(async (request, response) => {
      try {
        const pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
        const candidate = path.resolve(dist, '.' + pathname);
        assert(candidate === dist || candidate.startsWith(dist + path.sep));
        const file = (await fs.stat(candidate)).isDirectory() ? path.join(candidate, 'index.html') : candidate;
        response.writeHead(200, { 'Content-Type': mime[path.extname(file)] ?? 'application/octet-stream' }); response.end(await fs.readFile(file));
      } catch { response.writeHead(404); response.end('Not found'); }
    });
    await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve));
    const address = server.address(); assert(address && typeof address !== 'string');
    const origin = `http://127.0.0.1:${address.port}`;
    // Full Chromium/Chrome for Testing is required. Headless-shell has no extension acceptance role.
    context = await chromium.launchPersistentContext(profile, {
      executablePath: chrome, headless: false, chromiumSandbox: true, ignoreDefaultArgs: ['--disable-extensions'],
      args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
      viewport: { width: 1440, height: 1040 }, colorScheme: 'dark', timezoneId: 'Asia/Seoul',
    });
    const backgroundScript = record(extensionManifest.background).service_worker;
    assert.equal(typeof backgroundScript, 'string');
    const matchesWorker = (url: string) => url.startsWith('chrome-extension://') && new URL(url).pathname === `/${backgroundScript}`;
    const worker = context.serviceWorkers().find(value => matchesWorker(value.url())) ?? await context.waitForEvent('serviceworker', { predicate: value => matchesWorker(value.url()), timeout: 30_000 });
    const extensionId = new URL(worker.url()).hostname;
    assert(worker.url().startsWith('chrome-extension://'), 'Expected the actual extension service worker.');
    const loadedManifest = await worker.evaluate(() => (globalThis as unknown as { chrome: { runtime: { getManifest(): { name: string; version: string } } } }).chrome.runtime.getManifest());
    assert.equal(loadedManifest.name, 'Adena');
    assert.equal(loadedManifest.version, ADENA.version);
    report.extensionLoaded = { id: extensionId, serviceWorker: worker.url(), manifestVersion: extensionManifest.version };
    report.browserVersion = context.browser()?.version() ?? report.browserVersion;
    await writeJSON(output, 'report', report);
    const broadcasts: Array<{ method: string; hash: string; source: string; sourceType: 'service_worker' | 'extension_page' }> = [];
    let positionReads = 0;
    context.on('request', request => {
      if (request.url().replace(/\/$/, '') !== manifest.rpcUrl) return;
      const body = request.postData();
      try {
        const workerSource = request.serviceWorker()?.url();
        let source = workerSource;
        if (!source) { try { source = request.frame().url(); } catch { /* A missing source cannot prove wallet provenance. */ } }
        if (source?.startsWith(`chrome-extension://${extensionId}/`)) {
          const value = broadcastFingerprint(body);
          if (value) {
            const url = new URL(source);
            broadcasts.push({ ...value, source: `${url.protocol}//${url.hostname}${url.pathname}`, sourceType: workerSource ? 'service_worker' : 'extension_page' });
          }
        }
        const envelope = body ? record(JSON.parse(body)) : {};
        const params = envelope.params ? record(envelope.params) : {};
        if (envelope.method === 'abci_query' && typeof params.data === 'string' && Buffer.from(params.data, 'base64').toString().includes('FrontendPositionJSON(')) positionReads++;
      } catch { /* Unexpected traffic is not accepted as wallet provenance. */ }
    });
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    await page.goto(`${origin}/app/live/markets/`);
    await page.locator('astro-island:not([ssr])').waitFor();
    await page.getByRole('button', { name: 'Deployment settings', exact: true }).click();
    await page.getByRole('dialog').getByLabel('Or load a deployment manifest', { exact: true }).setInputFiles(manifestPath);
    await approval(`Adena ${ADENA.version} is loaded in an isolated test profile. Import only the public gnodev fixture account ${FIXTURE_ACCOUNT}. In Live settings, add/switch to the displayed local network and connect Adena. Approve these setup requests in the extension. Do not enter any real wallet seed. Do not send unrelated transactions during this run.`);
    const account = await page.evaluate(async () => {
      const provider = (window as unknown as { adena?: { GetAccount(): Promise<unknown>; GetNetwork(): Promise<unknown> } }).adena;
      if (!provider) throw new Error('The real Adena provider is absent.');
      return { account: await provider.GetAccount(), network: await provider.GetNetwork() };
    });
    const walletAccount = record(record(account.account).data);
    const walletNetwork = record(record(account.network).data);
    assert.equal(walletAccount.address, FIXTURE_ACCOUNT, 'Only the public disposable fixture account is permitted.');
    assert.equal(walletAccount.chainId, manifest.chainId);
    assert.equal(walletNetwork.chainId, manifest.chainId);
    assert.equal(String(walletNetwork.rpcUrl).replace(/\/$/, ''), manifest.rpcUrl);
    report.providerObserved = { account: walletAccount.address, chainId: walletAccount.chainId, rpcUrl: walletNetwork.rpcUrl };
    await writeJSON(output, 'report', report);
    if (await page.getByRole('dialog').count()) await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
    const capture = new CaptureRPC(manifest, output);
    const originalManifest = record(JSON.parse(await fs.readFile(manifestPath, 'utf8')));
    const markets = originalManifest.fixtureMarkets;
    assert(Array.isArray(markets) && typeof markets[0] === 'string' && /^[a-f0-9]{64}$/.test(markets[0]), 'Use the generated AMM fixture manifest with fixtureMarkets.');
    const marketId = markets[0];
    const market = record(JSON.parse(textView(await capture.view('FrontendMarketJSON', JSON.stringify(marketId), 'market'))));
    assert.equal(market.open, true, 'The fixture is closed. Generate a fresh deployment.');
    assert.equal(typeof market.noId, 'string'); assert(/^[a-f0-9]{64}$/.test(market.noId as string));
    await page.goto(`${origin}/app/live/market/?id=${marketId}`);
    const ticket = page.getByRole('complementary', { name: 'Live trade ticket' });
    await ticket.getByLabel('Trade amount', { exact: true }).waitFor();
    const before = await capture.snapshot(marketId, 'position-before-buy', 'coins-before-buy');
    const screenshots = report.screenshots as string[];
    async function shot(name: string) { await page.screenshot({ path: path.join(output, name), fullPage: true, animations: 'disabled' }); screenshots.push(name); }
    async function trade(action: 'buy' | 'sell', input: string) {
      await ticket.getByRole('button', { name: action === 'buy' ? 'Buy' : 'Sell', exact: true }).click();
      await ticket.getByLabel('Trade amount', { exact: true }).fill(input);
      await ticket.getByRole('button', { name: /^(Get quote|Refresh quote)$/ }).click();
      await ticket.getByRole('button', { name: 'Review transaction', exact: true }).click();
      await page.getByRole('dialog').waitFor();
      const simulationHeading = page.getByRole('dialog').getByRole('heading', { name: /^(Simulation passed|Verify your account for simulation|Simulation needs attention)$/ });
      await simulationHeading.waitFor({ timeout: 120_000 });
      if (await simulationHeading.innerText() === 'Verify your account for simulation') {
        console.log('This fresh account needs an off-chain public-key proof. Review the simulation-only message in Adena; the runner never approves wallet messages.');
        await page.getByRole('dialog').getByRole('button', { name: 'Verify public key in Adena', exact: true }).click();
        await page.getByRole('dialog').getByRole('heading', { name: 'Simulation passed', exact: true }).waitFor({ timeout: 600_000 });
      }
      assert.equal(await simulationHeading.innerText(), 'Simulation passed', 'Native simulation did not succeed. No transaction approval was requested.');
      await shot(`${action}-review.png`);
      if (action === 'buy') await page.getByRole('dialog').getByText('Disabled on chain', { exact: true }).waitFor();
      await page.getByRole('dialog').getByRole('button', { name: 'Confirm in Adena', exact: true }).click();
      await page.getByRole('heading', { name: 'Awaiting wallet', exact: true }).waitFor();
      console.log(`Approve the ${action} in Adena. This runner never clicks a wallet approval button.`);
      const result = await page.getByRole('heading', { name: /^(Confirmed|Request rejected|Transaction failed|Execution not yet verified)$/ }).first().waitFor({ timeout: 600_000 }).then(async () => page.getByRole('heading', { name: /^(Confirmed|Request rejected|Transaction failed|Execution not yet verified)$/ }).first().innerText());
      assert.equal(result, 'Confirmed', `${result}. Evidence is preserved. Do not automatically submit a replacement.`);
      await shot(`${action}-confirmed.png`);
      const download = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Export transaction evidence', exact: true }).click();
      await (await download).saveAs(path.join(output, `ui-${action}.json`));
      const ui = record(JSON.parse(await fs.readFile(path.join(output, `ui-${action}.json`), 'utf8')));
      const transaction = record(ui.transaction);
      assert.equal(transaction.phase, 'confirmed');
      const hash = transaction.hash;
      assert(typeof hash === 'string' && /^[0-9A-F]{64}$/.test(hash));
      const included = await capture.transaction(hash, `${action}-tx`);
      const receipt = transactionReceipt(included, hash, action, marketId, manifest.realms.router);
      const wire = record(included.result).tx;
      assert.equal(typeof wire, 'string');
      const decoded = decodeNativeTransaction(wire as string);
      const intent = record(transaction.intent, 'Reviewed intent');
      assert(typeof intent.memo === 'string' && intent.memo.length > 0, 'The reviewed signing attempt has no memo identity.');
      assert.equal(decoded.memo, intent.memo, 'The included transaction memo differs from the reviewed signing attempt.');
      assert.deepEqual(decoded.messages, intent.messages, 'The included native calls differ from the reviewed transaction.');
      (report.browserApprovals as unknown[]).push({ action, hash, uiConfirmed: true, memoVerified: true, actualFee: decoded.fee, requestedFeeRaw: manifest.gas.feeRaw, extensionBroadcastObserved: broadcasts.some(value => value.hash === hash) });
      await writeJSON(output, 'report', report);
      return { hash, receipt };
    }
    const buy = await trade('buy', formatUnits(buyRaw));
    assert.equal(raw(buy.receipt.inputRaw), buyRaw);
    const afterBuy = await capture.snapshot(marketId, 'position-after-buy', 'coins-after-buy');
    const saleSize = halfOfAcquired(buy.receipt);
    const sell = await trade('sell', formatUnits(saleSize));
    assert.equal(raw(sell.receipt.inputRaw), saleSize);
    const afterSell = await capture.snapshot(marketId, 'position-after-sell', 'coins-after-sell');
    const readsBeforeReload = positionReads;
    await page.reload();
    await page.locator('astro-island:not([ssr])').waitFor();
    const metric = (label: string) => page.locator('.live-metric').filter({ has: page.getByText(label, { exact: true }) }).locator('dd');
    await metric('YES in wallet').waitFor();
    assert.equal(await metric('YES in wallet').innerText(), formatUnits(BigInt(afterSell.walletYesRaw)));
    assert.equal(await metric('NO in wallet').innerText(), formatUnits(BigInt(afterSell.walletNoRaw)));
    assert(positionReads > readsBeforeReload, 'Reload did not issue a new chain position query.');
    const reloaded = await capture.snapshot(marketId, 'position-reloaded');
    await shot('reloaded-position.png');
    report.uiReloadVerified = true;
    for (const [side, token] of [['yes', marketId], ['no', market.noId as string]]) {
      const expression = `${manifest.realms.shares}.BalanceOf(address(${JSON.stringify(FIXTURE_ACCOUNT)}),${JSON.stringify(token)}).String()`;
      const body = await capture.query(expression, `independent-${side}-balance`);
      const exact = textView(body);
      assert.equal(exact, reloaded[side === 'yes' ? 'walletYesRaw' : 'walletNoRaw']);
      const cli = command(path.join(binDirectory, 'gnokey'), ['query', 'vm/qeval_json', '-remote', manifest.rpcUrl, '-data', expression]);
      await fs.writeFile(path.join(output, `cli-${side}-balance.log`), cli + '\n');
      const match = cli.match(/^data: (.+)$/m); assert(match, 'Could not decode gnokey query output.');
      const typed = record(JSON.parse(match[1]!)); assert(Array.isArray(typed.results) && typed.results.length === 1);
      assert.equal(record(record(typed.results[0]).V).value, exact, 'CLI and RPC token balances differ.');
    }
    await writeJSON(output, 'summary', { marketId, account: FIXTURE_ACCOUNT, buyHash: buy.hash, sellHash: sell.hash, feeRaw: manifest.gas.feeRaw, before, afterBuy, afterSell, reloaded });
    const verification = JSON.parse(command('python3', [path.join(protocol, 'tools/live-devnet/verify.py'), output, '--rpc', manifest.rpcUrl]));
    await writeJSON(output, 'independent-verification', verification);
    assert.equal(verification.verified, true);
    report.actualNodeExecutionVerified = true;
    report.extensionBroadcasts = broadcasts;
    report.realWalletSigningVerified = [buy.hash, sell.hash].every(hash => broadcasts.some(value => value.hash === hash));
    assert.equal(report.realWalletSigningVerified, true, 'Execution and reload passed, but extension-origin broadcasts were not observed for both hashes. Wallet provenance remains incomplete; inspect the evidence without resubmitting.');
    report.status = 'passed';
    report.summary = verification;
    console.log(JSON.stringify({ status: report.status, realWalletSigningVerified: true, summary: verification, output }, null, 2));
  }
} catch (error) {
  report.status = preflightOnly ? 'preflight_blocked' : 'incomplete';
  report.error = error instanceof Error ? error.message : String(error);
  console.error(report.error);
  process.exitCode = 1;
} finally {
  await writeJSON(output, 'report', report);
  await context?.close();
  if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
  terminal.close();
  console.log(`Evidence: ${output}. The isolated profile stays under test-results/adena-profiles; never publish that directory.`);
}
