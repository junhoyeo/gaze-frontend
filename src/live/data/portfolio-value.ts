import type { PortfolioEntry } from './types';

/**
 * A display estimate from current assets, never a cost basis or an executable
 * sale quote. Callers must separately require complete portfolio discovery
 * before presenting account totals; reserved/claimable reflect this preview.
 */
export function valueLivePosition({ market, position }: Pick<PortfolioEntry, 'market' | 'position'>) {
	// LP tokens count as their pro-rata pool shares.
	let yes = position.walletYes + position.vaultYes + (position.liquidity?.yes ?? 0n), no = position.walletNo + position.vaultNo + (position.liquidity?.no ?? 0n);
	let reserved = 0n, claimable = position.claimable;
	for (const order of [...position.book, ...position.orders ?? []]) {
		const shares = order.isBid ? order.claimable : order.remaining;
		if (order.isYes) yes += shares; else no += shares;
		if (order.isBid) reserved += order.remaining; else claimable += order.claimable;
	}
	const bps = market.resolved ? market.outcome === null ? null : market.outcome ? 10_000 : 0 : market.spotYesBps;
	const estimated = position.bookTruncated || position.ordersTruncated || (bps === null && yes + no > 0n) ? null
		: claimable + reserved + (bps === null ? 0n : (yes * BigInt(bps) + no * BigInt(10_000 - bps)) / 10_000n);
	return { estimated, reserved, claimable };
}
