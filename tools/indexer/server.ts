import { assertGnoAddress } from '../../src/live/core/encoding';
import { marketId } from '../../src/live/data/actions';
import type { HistoryStore } from './store';

/** Read-only public-chain API. Signing, credentials, private keys and balance authority stay outside this process. */
export function historyHandler(store: HistoryStore, corsOrigins: string[] = []): (request: Request) => Response {
  const allowed = new Set(corsOrigins);
  return request => {
    const headers = new Headers({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    const origin = request.headers.get('origin');
    if (origin && allowed.has(origin)) { headers.set('Access-Control-Allow-Origin', origin); headers.set('Vary', 'Origin'); }
    const respond = (value: unknown, status = 200) => {
      const body = JSON.stringify(value);
      if (new TextEncoder().encode(body).length > 4_000_000) return new Response(JSON.stringify({ error: 'Response exceeds 4 MB. Request a smaller page.' }), { status: 413, headers });
      return new Response(body, { status, headers });
    };
    if (request.method === 'OPTIONS') {
      if (!origin || !allowed.has(origin)) return respond({ error: 'Origin is not configured.' }, 403);
      headers.set('Access-Control-Allow-Methods', 'GET, OPTIONS'); return new Response(null, { status: 204, headers });
    }
    if (request.method !== 'GET') return respond({ error: 'Read-only history service.' }, 405);
    try {
      const url = new URL(request.url), path = url.pathname;
      if (path === '/v1/status') return respond(store.status());
      const limit = parseLimit(url.searchParams.get('limit'));
      const accountMatch = /^\/v1\/accounts\/([^/]+)$/.exec(path);
      if (accountMatch) {
        const account = assertGnoAddress(decodeURIComponent(accountMatch[1]!));
        const market = url.searchParams.get('market'), positionsCursor = url.searchParams.get('positionsCursor');
        return respond(store.account(account, { limit, marketId: market === null ? undefined : marketId(market), cursor: url.searchParams.get('cursor') ?? undefined,
          positionsCursor: positionsCursor === null ? undefined : marketId(positionsCursor) }));
      }
      const marketMatch = /^\/v1\/markets\/([^/]+)$/.exec(path);
      if (marketMatch) {
        const cursor = url.searchParams.get('cursor');
        if (cursor !== null && (!/^[1-9]\d{0,18}$/.test(cursor) || BigInt(cursor) > 9223372036854775807n)) throw new Error('Invalid market block cursor.');
        return respond(store.market(marketId(decodeURIComponent(marketMatch[1]!)), { limit, cursor: cursor ?? undefined, tradesCursor: url.searchParams.get('tradesCursor') ?? undefined }));
      }
      return respond({ error: 'History resource not found.' }, 404);
    } catch (error) { return respond({ error: error instanceof Error ? error.message : 'Invalid request.' }, 400); }
  };
}
function parseLimit(value: string | null): number { if (value === null) return 50; if (!/^[1-9]\d{0,2}$/.test(value)) throw new Error('Invalid page limit.'); const limit = Number(value); if (limit > 100) throw new Error('Page limit exceeds 100.'); return limit; }
