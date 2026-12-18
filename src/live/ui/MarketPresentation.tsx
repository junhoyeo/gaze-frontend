import { useEffect, useState } from 'react';
import { ChartNoAxesCombined } from 'lucide-react';
import { assertMainnetManifest, MAINNET_PAYOUT_RESOLVER } from '../core/mainnet';
import type { RpcClient } from '../core/rpc';
import { payoutStatusText, readPayoutCondition } from '../data/payout';
import type { LiveMarket } from '../data/types';
import type { DeploymentManifest } from '../core/manifest';
import { errorText, External } from './primitives';

type Identity = Pick<LiveMarket, 'id' | 'title' | 'creator' | 'resolver' | 'closeTime' | 'open'>;
type MarketIdentity = { manifest: DeploymentManifest | null; market: Identity };

const gazeId = 'a2caa5784cf30b4b3e9b1d7e388494c52b8e75466d57bc71ebbed657ef956d32';
const samId = 'eedfa8fcfbc8a933572b345f37c4cdd5e73318608fe4035aed54253e6d8b9c7a';
const dune = {
	photo: '/markets/dune-part-three.webp',
	credit: 'Elyot Boudart, CC BY-SA 4.0 (cropped)',
	url: 'https://polymarket.com/event/oscars-2026-best-picture-nominations-167/will-dune-part-three-be-nominated-for-best-picture-at-the-99th-academy-awards',
	condition: '0x8b0bff62eba47fc856e75a1b6b9693935f6dc700a554a52696efd9e402968a83',
};
const united = {
	photo: '/markets/old-trafford.webp',
	credit: 'Daniel (daniel0685), CC BY 2.0 (cropped)',
	url: 'https://polymarket.com/event/premier-league-teams-relegated-2026-27/will-manchester-united-be-relegated-from-premier-league-2026-27',
	condition: '0xe5633102d81bb159b72bdd4edf3122e7cf7193df214e8493cb8cbc7a53bb79ee',
};
const payoutMarkets = new Map([
	['9ebb33866a44134acc6260e1007ecfa45ed15313c2d3323d19b2e3165c3fc739', dune],
	['1cdf15cef9cbc7b0240002d7b065e0a64e31f68c270188dd326aa76edd814e4f', united],
]);

const team = 'g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl';
const payoutResolver = 'g1lhflj7p4jcageekwv3235dadeyc8hlxw03rh3y';

// Presentation only. The catalog and settlement state always come from the live API.
const mainnetTerms = new Map([
	['853e0e0bd28f556d6eb627e4b10aad465c83ad76407ecf12932aa6f2c36d5c35', {
		question: 'Will Gaze win first place at the Gnome Tavern Hackathon?', close: 1797778800n,
		photo: '/landing/gaze-icon.png',
	}],
	['537995409ac0cff756bc6bfaa0376472717b53590e08434c1661478e9c1ea525', {
		question: 'Sam Altman out as OpenAI CEO before 2027?', close: 1798779540n,
		photo: '/markets/sam-altman.webp', credit: 'Steve Jurvetson, CC BY 2.0 (cropped)',
		url: 'https://polymarket.com/event/which-ceos-will-be-out-before-2027/sam-altman-out-as-openai-ceo-before-2027',
		condition: '0xb4da508a1a36438fd1b44143415f7359abcbcc23c8d67cab26af43a4562ced2a', minimum: 99258851,
		rule: 'Polymarket counts any time out of office from Nov 17, 2025 through Dec 31, 2026 at 11:59 PM ET. An announcement of resignation or dismissal before the deadline counts even if it takes effect later.',
	}],
	['7f76591856de6e7390ccb6faf5723f732e982e308082dbe4b5e57ad4ff5c0686', {
		...dune, question: 'Will "Dune: Part Three" be nominated for Best Picture at the 99th Academy Awards?', close: 1800403200n, minimum: 99116440,
		rule: 'Polymarket uses the official Best Picture nominations. If the Academy omits the film or announces no nominations by Mar 14, 2027 at 11:59 PM ET, the source resolves NO.',
	}],
	['9d379e7e456a20708633a84ce0955c47276d3dfaf34d9a658f3722c5e265f6d7', {
		...united, question: 'Will Manchester United be relegated from the 2026-27 Premier League?', close: 1809129600n, minimum: 99116440,
		rule: 'Polymarket counts official relegation by standings, playoff or league decision. Cancellation, postponement beyond Jun 30, 2027 at 11:59 PM ET, or no confirmed relegations by then means NO.',
	}],
]);

function mainnetMatch(manifest: DeploymentManifest | null, market: Identity) {
	const terms = mainnetTerms.get(market.id);
	if (!manifest || !terms) return;
	// CloseMarket overwrites the cutoff when a market settles early.
	const earlierClose = !market.open && market.closeTime > 0n && market.closeTime < terms.close;
	if (!earlierClose && market.closeTime !== terms.close) return;
	try { assertMainnetManifest(manifest); } catch { return; }
	const resolver = terms.condition ? payoutResolver : team;
	const title = terms.condition ? `${terms.question} [Polygon CTF ${terms.condition} by ${team}]` : terms.question;
	if (market.creator === resolver && market.resolver === resolver && market.title === title) return terms;
}

export function marketQuestion(manifest: DeploymentManifest | null, market: Identity) {
	return mainnetMatch(manifest, market)?.question ?? market.title;
}

function isOnyxV2(manifest: DeploymentManifest | null) {
	return manifest?.chainId === 'onyx-1'
		&& manifest.deploymentId === 'gaze-onyx-1-v2-2ae3dcf08ded4335'
		&& manifest.realms.router === 'gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/v2/router';
}

export function MarketMark({ manifest, market }: MarketIdentity) {
	const marketId = market.id;
	const terms = mainnetMatch(manifest, market);
	if (terms) return <span className="thumb portrait"><img src={terms.photo} alt="" width="160" height="160" /></span>;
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

/** Live proof state of a routed Polygon payout market. Metadata alone never implies settlement. */
function PayoutStatus({ rpc, manifest, marketId }: { rpc: Pick<RpcClient, 'evaluate'>; manifest: DeploymentManifest; marketId: string }) {
	const [text, setText] = useState('Reading the Polygon payout binding…');
	const [failed, setFailed] = useState(false);
	useEffect(() => {
		let valid = true; setFailed(false);
		void readPayoutCondition(rpc, manifest, marketId).then(next => { if (valid) setText(payoutStatusText(next)); })
			.catch(reason => { if (valid) { setFailed(true); setText('Payout status unavailable: ' + errorText(reason)); } });
		return () => { valid = false; };
	}, [rpc, manifest, marketId]);
	return <p className={'live-payout-status' + (failed ? ' live-error' : '')} role="status"><strong>Payout status</strong> {text}</p>;
}

export function MarketResolution({ manifest, market, rpc }: MarketIdentity & { rpc?: Pick<RpcClient, 'evaluate'> | null }) {
	const marketId = market.id;
	const terms = mainnetMatch(manifest, market);
	if (terms && !terms.condition) return <section className="live-market-section">
		<h2>Resolution rules</h2>
		{market.closeTime < terms.close && <p className="live-help">The recorded close is earlier than the planned cutoff. Check the official results below.</p>}
		<p>The Gaze team resolves its own entry manually. YES requires the organizers to name Gaze (BUIDL #54752) an overall first-place winner, including an explicitly shared first place. NO requires final results awarding first place only to others or explicitly awarding no first prize.</p>
		<p className="live-help">Builder Awards, retention rewards, voting rank, second place and prize payments do not count. Delays leave the result pending. Trading may close early only on official final results.</p>
		<p className="detail-caption"><External href="https://dorahacks.io/hackathon/gnome-tavern">Gnome Tavern Hackathon</External> · <External href="https://dorahacks.io/build/54752">Gaze entry</External></p>
	</section>;
	if (terms?.condition) return <section className="live-market-section">
		<h2>Resolution rules</h2>
		<p>{terms.rule}</p>
		{rpc && manifest && <PayoutStatus rpc={rpc} manifest={manifest} marketId={marketId} />}
		<p className="live-help">Gaze trading closes {new Date(Number(terms.close) * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC at the latest. This cutoff does not change the source deadline.</p>
		<p>Only a full YES payout on Polygon counts as YES. A split payout counts as NO. Once a reported payout is proven on Gno, the market closes and settles at once, even before the cutoff. Without a reported payout, settlement stays pending.</p>
		<p className="live-help">Proofs are checked against Polygon block headers that two of three registered signers attest. The Gaze team holds all three signing keys.</p>
		<p className="detail-caption"><External href={terms.url}>Polymarket question</External> · <External href={`https://${MAINNET_PAYOUT_RESOLVER}:${marketId}`}>Check on-chain terms</External></p>
		<p className="photo-credit">Photo: <a href="/markets/credits.txt" className="live-link">{terms.credit}</a></p>
		<details className="live-help"><summary>Polygon condition ID</summary><code style={{ overflowWrap: 'anywhere' }}>{terms.condition}</code><p>Minimum Polygon block: {terms.minimum}. The resolver page shows the recorded threshold and the settlement block.</p></details>
	</section>;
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
