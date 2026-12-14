/** Execute exactly one reviewed auto-budgeted buy with gnodev's public fixture key. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { normalizeTxHash } from '../src/live/core/encoding';
import { validateManifest } from '../src/live/core/manifest';
import { assertNativeTransactionMatches } from '../src/live/core/native-transaction';
import { RpcClient } from '../src/live/core/rpc';
import { verifySimulationBeforeSigning, type SimulationPreview } from '../src/live/core/simulation';
import { LiveApi } from '../src/live/data/api';

const [manifestPath, previewPath, buildPath, outputPath, execute] = process.argv.slice(2);
assert(manifestPath && previewPath && buildPath && outputPath && execute === '--execute-fixture',
  'Usage: bun tools/live-simulation-budget-check.ts <manifest> <buy-preview> <pinned-build> <output-dir> --execute-fixture');
const manifestWire = JSON.parse(await readFile(manifestPath, 'utf8'));
const manifest = validateManifest(manifestWire);
assert.equal(manifest.chainId, 'gaze-local');
assert(typeof manifestWire.sourceDigest === 'string' && /^[a-f0-9]{64}$/.test(manifestWire.sourceDigest), 'The fixture manifest must retain its production-source digest.');
assert(['localhost', '127.0.0.1', '[::1]'].includes(new URL(manifest.rpcUrl).hostname), 'Fixture mutation is restricted to a loopback node.');
const preview = JSON.parse(await readFile(previewPath, 'utf8')) as SimulationPreview;
const request = preview.request;
const fixture = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
assert.equal(request.messages.length, 1);
const call = request.messages[0]!.value;
assert.equal(call.caller, fixture); assert.equal(call.pkg_path, 'gno.land/r/gauge/router'); assert.equal(call.func, 'BuyWithPolicy');
assert.equal(call.args[0], manifestWire.fixtureMarkets[0]); assert.equal(call.args[1], 'true');
assert.equal(call.args[5], fixture); assert.equal(call.args[6], 'false');
assert.equal(call.send, '1000000ugnot'); assert.equal(call.args[2], '1000000');
const build = resolve(buildPath);
const toolchain = JSON.parse(await readFile(join(build, 'toolchain.json'), 'utf8'));
assert.equal(toolchain.gnoRevision, manifest.gnoRevision);
const key = join(build, 'bin', 'gnokey');
assert.equal(createHash('sha256').update(await readFile(key)).digest('hex'), toolchain.binaries.gnokey, 'gnokey differs from the pinned runtime.');
const rpc = new RpcClient(manifest.rpcUrl, fetch, 60_000);
const readiness = await rpc.verifyDeployment(manifest); assert(readiness.canSign);
await verifySimulationBeforeSigning(rpc, manifest, preview, request);
const api = new LiveApi(rpc, manifest);
const before = { balance: await rpc.getBalance(fixture), position: await api.position(call.args[0], fixture) };
const args = ['maketx', 'call', '-pkgpath', call.pkg_path, '-func', call.func];
for (const argument of call.args) args.push('-args', argument);
args.push('-send', call.send, '-max-deposit', call.max_deposit, '-memo', request.memo!, '-home', join(build, 'fixture-keys'),
  '-remote', manifest.rpcUrl, '-chainid', manifest.chainId, '-gas-fee', `${request.gasFee}ugnot`, '-gas-wanted', String(request.gasWanted),
  '-broadcast', '-insecure-password-stdin', 'gaze-fixture');
await mkdir(outputPath, { recursive: true });
const log = execFileSync(key, args, { input: '\n', encoding: 'utf8', timeout: 120_000, env: { ...process.env, GNOROOT: toolchain.source } });
await writeFile(join(outputPath, 'estimated-budget-buy.log'), log);
assert(/^OK!$/m.test(log), 'The CLI did not report successful execution.');
const hashWire = /^TX HASH:\s+(\S+)/m.exec(log)?.[1]; assert(hashWire, 'The CLI returned no transaction hash.');
const execution = await rpc.pollTransaction(normalizeTxHash(hashWire), { timeoutMs: 90_000, intervalMs: 500 });
assert(execution?.success, execution?.error ?? 'The included transaction was unavailable.');
await assertNativeTransactionMatches(execution, { messages: request.messages, memo: request.memo! });
assert.equal(execution.feeRaw, String(request.gasFee)); assert.equal(execution.gasWantedRaw, String(request.gasWanted));
assert(BigInt(execution.gasUsedRaw) <= BigInt(request.gasWanted));
const after = { balance: await rpc.getBalance(fixture), position: await api.position(call.args[0], fixture) };
assert(after.position.walletYes > before.position.walletYes);
const summary = { kind: 'Public local fixture CLI acceptance of the exact simulation budget; not Adena signing', hash: execution.hash,
  inclusionHeight: execution.height, gasUsedRaw: execution.gasUsedRaw, gasWantedRaw: execution.gasWantedRaw, feeRaw: execution.feeRaw,
  maxDeposit: call.max_deposit, runtime: manifest.gnoRevision, protocol: manifest.protocolRevision, sourceDigest: manifestWire.sourceDigest, deploymentId: manifest.deploymentId,
  reviewedCallsMatched: true, successfulNativeExecution: true, before, after };
await writeFile(join(outputPath, 'estimated-budget-buy.json'), JSON.stringify({ ...summary, preview, execution }, (_name, value) => typeof value === 'bigint' ? value.toString() : value, 2) + '\n');
console.log(JSON.stringify(summary, (_name, value) => typeof value === 'bigint' ? value.toString() : value, 2));
