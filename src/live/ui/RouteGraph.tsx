import { LockKeyhole, Wallet } from 'lucide-react';
import type { LiveMarket, RouteQuote } from '../data/types';
import { formatRatio, routePercentages } from '../data/pricing';
import { amount, timestamp } from './primitives';

const venueNames = { book: 'Pooled orderbook', orders: 'Individual orders', vault: 'Vault inventory', amm: 'AMM', mint: 'Complete-set mint' };
const vaultBadgeTitle = 'Vault deposits accrue share-time while the market trades. Sale proceeds and funded rewards unlock after the cooldown shown here.';

/** Every branch is decoded from one quote or one actual execution receipt. */
export function RouteGraph({ route, market }: { route: RouteQuote; market?: LiveMarket }) {
	const sale = route.action === 'sell';
	const denominator = sale ? route.inputShares : route.inputCollateral;
	const branches = route.allocations.filter(a => a.collateral > 0n || a.shares > 0n);
	const percent = (raw: bigint) => denominator > 0n ? Number(raw * 10000n / denominator) / 100 : 0;
	const percentages = sale ? [] : routePercentages(route);
	const allocationPercent = (venue: string, shares = 0n) => sale ? percent(shares) : (percentages.find(row => row.venue === venue)?.bps ?? 0) / 100;
	const selectedReturn = (route.buyYes ? route.returnedYes : route.returnedNo) ?? 0n;
	const selectedName = route.buyYes ? 'YES' : 'NO', oppositeName = route.vault.oppositeIsYes ? 'YES' : 'NO';
	const minted = !sale && route.vault.oppositeShares > 0n;
	const vaultBadge = market ? market.resolved ? 'Settled vault' : market.open ? 'Accrues share-time' : 'Trading closed' : 'Vault position';
	return <section className="live-route" aria-label={route.kind === 'receipt' ? 'Executed route' : 'Estimated route'}>
		<header><h3>{route.kind === 'receipt' ? 'Executed route' : 'Estimated route'}</h3><span className="eyebrow">{sale ? 'Share allocation' : 'Collateral allocation'}</span></header>
		<div className="live-route-total"><span>{sale ? 'Shares offered' : 'Input collateral'}</span><strong>{amount(denominator, sale ? (route.buyYes ? 'YES' : 'NO') : 'GNOT')}</strong></div>
		<div className="live-route-bar" aria-hidden="true">
			{branches.map(a => <span key={a.venue} className={'live-route-segment live-route-' + a.venue} style={{ width: allocationPercent(a.venue, a.shares) + '%' }} />)}
			{!sale && route.refund > 0n && <span className="live-route-segment live-route-refund" style={{ width: allocationPercent('refund') + '%' }} />}
			{sale && selectedReturn > 0n && <span className="live-route-segment live-route-refund" style={{ width: percent(selectedReturn) + '%' }} />}
		</div>
		<div className="live-route-branches">
			{branches.map(a => <div className={'live-route-node live-route-' + a.venue} key={a.venue}>
				<div className="live-route-node-title"><strong>{venueNames[a.venue]}</strong><span>{allocationPercent(a.venue, a.shares).toFixed(2)}%</span></div>
				<p>{amount(a.collateral, 'GNOT')} {sale ? 'received' : 'used'} · {amount(a.shares, route.buyYes ? 'YES' : 'NO')} {sale ? 'consumed' : 'to wallet'}</p>
				{a.venue === 'mint' && minted && <div className="live-route-fork">
					<div className="live-route-fork-branch live-route-fork-wallet">
						<span className="live-route-fork-head"><Wallet size={13} /> Wallet</span>
						<strong>{amount(a.shares, selectedName)}</strong>
						<span>Selected outcome to the recipient’s wallet</span>
					</div>
					<div className="live-route-fork-branch live-route-fork-vault">
						<span className="live-route-fork-head"><LockKeyhole size={13} /> Vault <span className="live-route-badge" title={vaultBadgeTitle}>{vaultBadge}</span></span>
						<strong>{amount(route.vault.oppositeShares, oppositeName)}</strong>
						<span>Opposite outcome enters the recipient’s vault position</span>
						<span>{route.kind === 'receipt' ? 'Withdrawal and claims unlock' : 'Estimated withdrawal and claim unlock'} {timestamp(route.vault.unlockAt)}.</span>
					</div>
				</div>}
				{a.venue === 'mint' && minted && route.vault.extendsCooldown && route.vault.previousUnlockAt > 0n && <p className="live-route-footnote live-route-extends">This deposit extends the existing position’s unlock time from {timestamp(route.vault.previousUnlockAt)}.</p>}
			</div>)}
			{!sale && route.refund > 0n && <div className="live-route-node live-route-refund"><div className="live-route-node-title"><strong>Refund</strong><span>{allocationPercent('refund').toFixed(2)}%</span></div><p>{amount(route.refund, 'GNOT')} returned to the caller</p></div>}
			{sale && (route.returnedYes! > 0n || route.returnedNo! > 0n) && <div className="live-route-node live-route-refund"><div className="live-route-node-title"><strong>Unmerged shares returned</strong><span>{percent(selectedReturn).toFixed(2)}% of input</span></div><p>{amount(route.returnedYes, 'YES')} and {amount(route.returnedNo, 'NO')} returned to the caller.</p></div>}
		</div>
		{!!route.bookFills?.length && <details className="live-route-footnote live-fill-list">
			<summary>Book fills in price order ({route.bookFills.length})</summary>
			<ol>{route.bookFills.map((fill, index) => <li key={index}>
				<strong>{fill.venue === 'orders' ? 'Individual' : 'Pooled'} · {amount(fill.shares, selectedName)} for {amount(fill.collateral, 'GNOT')}</strong>
				<span>Limit ≈ {formatRatio(fill.priceCollateral, fill.priceShares, 6)} GNOT/share ({fill.priceCollateral.toString()}/{fill.priceShares.toString()})</span>
				{fill.orderHash && <code>{fill.orderHash}</code>}
			</li>)}</ol>
		</details>}
		{route.bookTruncated && <p className="live-route-footnote">The router stopped before checking all orders. Expired listings can block later prices. Prune expired listings in gnoweb or request a smaller quote.</p>}
		{route.unavailableReasons.length > 0 && <details className="live-route-footnote"><summary>Route availability</summary>{route.unavailableReasons.map((r,i) => <p key={i}>{venueNames[r.venue]}: {r.reason}</p>)}</details>}
		<p className="live-route-footnote">{sale ? 'A sale can return unmerged shares. Both outcome balances are read again after execution.' : 'Percentages use the original input, including refunds. Routes execute in protocol priority order. Gas and storage charges are separate.'}</p>
	</section>;
}
