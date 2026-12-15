import type { LiveMarket, RouteQuote } from '../data/types';
import { formatRatio } from '../data/pricing';
import { amount, Metric } from './primitives';

function ratio(numerator: bigint, denominator: bigint, digits = 2) {
	if (denominator <= 0n) return '—';
	return formatRatio(numerator, denominator, digits);
}

export function Payout({ route, gasFee, gasFeeIsActual = false, gasFeeIsSimulated = false }: { route: RouteQuote; market: LiveMarket; gasFee: bigint; gasFeeIsActual?: boolean; gasFeeIsSimulated?: boolean }) {
	const separateRecipient = route.recipient !== route.account;
	if (route.action === 'sell') return <dl className="live-metrics">
		<Metric label="Collateral received" value={amount(route.collateralOut, 'GNOT')} />
		<Metric label="Shares offered" value={amount(route.inputShares, route.buyYes ? 'YES' : 'NO')} detail="Requested shares may not all be extinguished." />
		<Metric label="YES returned by the route" value={amount(route.returnedYes)} />
		<Metric label="NO returned by the route" value={amount(route.returnedNo)} />
	</dl>;
	const cost = route.inputCollateral - route.refund;
	if (route.vault.oppositeShares > 0n) {
		const yes = route.buyYes ? route.desiredShares : route.vault.oppositeShares;
		const no = route.buyYes ? route.vault.oppositeShares : route.desiredShares;
		return <div className="live-stack"><dl className="live-metrics">
			<Metric label="Selected outcome in recipient wallet" value={amount(route.desiredShares, route.buyYes ? 'YES' : 'NO')} />
			<Metric label="Opposite outcome in recipient vault" value={amount(route.vault.oppositeShares, route.vault.oppositeIsYes ? 'YES' : 'NO')} />
		</dl><table className="live-table"><caption className="sr-only">Initial outcome-dependent position from this transaction</caption><thead><tr><th>Winning outcome</th><th>Gross winning assets</th></tr></thead><tbody><tr><td>YES wins</td><td>{amount(yes, 'GNOT')}</td></tr><tr><td>NO wins</td><td>{amount(no, 'GNOT')}</td></tr></tbody></table><p className="live-help">This transaction initially gives the recipient both outcomes. Vault sales change that exposure and create claimable proceeds. These estimates cover the new shares before future sales, settlement fees, and chain charges. Existing positions are shown in your portfolio.</p></div>;
	}
	const gross = route.desiredShares;
	const settlementFee = gross * BigInt(route.resolverFeeBps) / 10000n;
	return <dl className="live-metrics">
		<Metric label="Acquisition cost" value={amount(cost, 'GNOT')} detail="Input less refund; venue fees are reflected in output." />
		<Metric label="Recipient shares acquired" value={amount(gross, route.buyYes ? 'YES' : 'NO')} />
		<Metric label="Average execution price" value={`${ratio(cost, gross, 6)} GNOT`} />
		<Metric label="Gross payout multiple" value={`${ratio(gross, cost)}×`} detail="Gross winning redemption ÷ acquisition cost." />
		<Metric label="Gross winning payout" value={amount(gross, 'GNOT')} />
		{separateRecipient ? <Metric label="Recipient’s estimated net winning redemption" value={amount(gross - settlementFee, 'GNOT')} detail="The caller pays the acquisition cost and chain charges. These assets belong to a different recipient." /> : <Metric label="Estimated profit if selected outcome wins" value={amount(gross - settlementFee - cost - gasFee, 'GNOT')} detail={`After estimated ${route.resolverFeeBps} bps settlement fee and ${gasFeeIsActual ? 'the signed transaction fee' : gasFeeIsSimulated ? 'the simulated transaction fee' : 'the configured transaction-fee budget'}; excludes storage charges and future claim/redemption gas.`} />}
	</dl>;
}
