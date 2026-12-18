export type LiveNetwork = 'onyx' | 'mainnet' | 'custom';

/** An explicit public network takes precedence over a saved custom node. */
export function requestedNetwork(search: string): Exclude<LiveNetwork, 'custom'> | undefined {
	const network = new URLSearchParams(search).get('network');
	return network === 'mainnet' || network === 'onyx' ? network : undefined;
}

/** Keep deep links on the selected chain. Never carry a market ID across networks. */
export function liveHref(href: string, search = typeof window === 'undefined' ? '' : window.location.search): string {
	const target = requestedNetwork(search);
	if (!target) return href;
	const url = new URL(href, 'https://gazeprotocol.org');
	url.searchParams.set('network', target);
	return url.pathname + url.search + url.hash;
}
