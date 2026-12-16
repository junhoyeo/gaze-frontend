import { ChartNoAxesCombined } from 'lucide-react';
import type { DeploymentManifest } from '../core/manifest';
import { External } from './primitives';

type MarketIdentity = { manifest: DeploymentManifest | null; marketId: string };

const gazeId = 'a2caa5784cf30b4b3e9b1d7e388494c52b8e75466d57bc71ebbed657ef956d32';
const samId = 'eedfa8fcfbc8a933572b345f37c4cdd5e73318608fe4035aed54253e6d8b9c7a';
const payoutMarkets = new Map([
	['9ebb33866a44134acc6260e1007ecfa45ed15313c2d3323d19b2e3165c3fc739', {
		photo: '/markets/dune-part-three.webp',
		credit: 'Elyot Boudart, CC BY-SA 4.0 (cropped)',
		url: 'https://polymarket.com/event/oscars-2026-best-picture-nominations-167/will-dune-part-three-be-nominated-for-best-picture-at-the-99th-academy-awards',
		condition: '0x8b0bff62eba47fc856e75a1b6b9693935f6dc700a554a52696efd9e402968a83',
	}],
	['1cdf15cef9cbc7b0240002d7b065e0a64e31f68c270188dd326aa76edd814e4f', {
		photo: '/markets/old-trafford.webp',
		credit: 'Daniel (daniel0685), CC BY 2.0 (cropped)',
		url: 'https://polymarket.com/event/premier-league-teams-relegated-2026-27/will-manchester-united-be-relegated-from-premier-league-2026-27',
		condition: '0xe5633102d81bb159b72bdd4edf3122e7cf7193df214e8493cb8cbc7a53bb79ee',
	}],
]);

function isOnyxV2(manifest: DeploymentManifest | null) {
	return manifest?.chainId === 'onyx-1'
		&& manifest.deploymentId === 'gaze-onyx-1-v2-2ae3dcf08ded4335'
		&& manifest.realms.router === 'gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/v2/router';
}

export function MarketMark({ manifest, marketId }: MarketIdentity) {
	if (isOnyxV2(manifest)) {
		if (marketId === gazeId) {
			return <span className="thumb portrait"><img src="/landing/gaze-icon.png" alt="" width="192" height="192" /></span>;
		}
		if (marketId === samId) {
			return <span className="thumb portrait"><img src="/markets/sam-altman.webp" alt="" width="160" height="160" /></span>;
		}
		const photo = payoutMarkets.get(marketId)?.photo;
		if (photo) return <span className="thumb portrait"><img src={photo} alt="" width="384" height="384" /></span>;
	}
	return <span className="thumb mint"><ChartNoAxesCombined aria-hidden="true" /></span>;
}

export function MarketResolution({ manifest, marketId }: MarketIdentity) {
	if (!isOnyxV2(manifest)) return null;
	const binding = payoutMarkets.get(marketId);
	if (binding) return <section className="live-market-section">
		<h2>Resolution rules</h2>
		<p>YES requires a full YES payout on the linked Polymarket condition. A split payout resolves NO. An unreported result remains pending.</p>
		<p className="live-help">Settlement requires a registered relayer to attest a Polygon block and a proof of the payout. These orders are on Onyx, not Polymarket.</p>
		<p className="detail-caption"><External href={binding.url}>Polymarket question</External> · <External href="https://onyx.testnets.gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/v2/resolver">Onyx resolver</External></p>
		<p className="photo-credit">Photo: <a href="/markets/credits.txt" className="live-link">{binding.credit}</a></p>
		<details className="live-help"><summary>Polygon condition ID</summary><code style={{ overflowWrap: 'anywhere' }}>{binding.condition}</code></details>
	</section>;
	if (marketId !== samId) return null;
	return <section className="live-market-section">
		<h2>Resolution rules</h2>
		<p>Resolves YES if, before <time dateTime="2027-01-01T00:00:00Z">2027-01-01 00:00 UTC</time>, OpenAI publicly announces that someone other than Sam Altman has taken office as permanent CEO. An acting appointment, temporary leave, or a title change without a successor does not qualify. Otherwise, it resolves NO. The market creator is the designated resolver.</p>
		<p className="detail-caption">Source: <External href="https://openai.com/news/">OpenAI News</External></p>
		<p className="photo-credit">Photo: <a href="/markets/credits.txt" className="live-link">Steve Jurvetson, CC BY 2.0 (cropped)</a></p>
	</section>;
}
