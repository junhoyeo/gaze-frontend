import { describe, expect, test } from 'bun:test';
import { parsePreflightArgs, preflightStatus, readOnlyRpcFetch, REQUIRED_PREFLIGHT_CHECKS, type PreflightCheck } from '../tools/deployment-preflight';

describe('read-only deployment preflight contract', () => {
  test('does not report a pass when representative execution, simulation or origin checks are omitted', () => {
    const checks: PreflightCheck[] = REQUIRED_PREFLIGHT_CHECKS.map(id => ({ id, required: true, status: 'passed' }));
    expect(preflightStatus(checks)).toBe('passed');
    for (const id of ['known_included_native_transaction', 'native_transaction_simulation', 'rpc_browser_cors']) {
      expect(preflightStatus(checks.filter(check => check.id !== id))).toBe('not_checked');
      expect(preflightStatus(checks.map(check => check.id === id ? { ...check, status: 'not_checked' } : check))).toBe('not_checked');
    }
    expect(preflightStatus([])).toBe('not_checked');
    expect(preflightStatus([...checks, { id: 'configured_history_service', required: false, status: 'not_checked' }])).toBe('passed');
    expect(preflightStatus([...checks, { id: 'configured_history_service', required: true, status: 'failed' }])).toBe('failed');
  });
  test('refuses broadcast and unsupported query paths before calling the transport', async () => {
    let called = 0;
    const fetcher = readOnlyRpcFetch((async () => { called++; return new Response('{}'); }) as unknown as typeof fetch);
    for (const body of [{ method: 'broadcast_tx_commit', params: {} }, { method: 'broadcast_tx_sync', params: {} }, { method: 'abci_query', params: { path: 'unsupported' } }]) {
      await expect(fetcher('https://rpc.example', { method: 'POST', body: JSON.stringify(body) })).rejects.toThrow('refuses');
    }
    expect(called).toBe(0);
    await fetcher('https://rpc.example', { method: 'POST', body: JSON.stringify({ method: 'abci_query', params: { path: '.app/simulate' } }) });
    expect(called).toBe(1);
  });
  test('requires explicit manifest/output and an exact browser origin while help performs no work', () => {
    expect(parsePreflightArgs(['--help'])).toBeNull();
    expect(() => parsePreflightArgs([])).toThrow('--manifest');
    expect(() => parsePreflightArgs(['--manifest', 'a', '--output', 'b', '--origin', 'https://app.example/path'])).toThrow('origin');
    expect(() => parsePreflightArgs(['--manifest', 'a', '--output', 'b', '--broadcast', 'true'])).toThrow('argument');
    expect(parsePreflightArgs(['--manifest', 'a', '--output', 'b', '--origin', 'http://localhost:4321'])).toEqual({ manifest: 'a', output: 'b', origin: 'http://localhost:4321' });
  });
});
