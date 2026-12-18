import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import mainnet from '../public/deployments/mainnet.json';
import onyx from '../public/deployments/onyx.json';
import { validateManifest } from '../src/live/core/manifest';
import { MarketMark, MarketResolution, marketQuestion } from '../src/live/ui/MarketPresentation';

const onyxMarket = (id: string) => ({ id, title: '', creator: '', resolver: '', closeTime: 0n, open: true });
const manifest = validateManifest(onyx);
const marketId = 'eedfa8fcfbc8a933572b345f37c4cdd5e73318608fe4035aed54253e6d8b9c7a';

test('the Onyx Sam Altman market uses the Practice portrait and shows its resolution source', () => {
	const thumbnail = renderToStaticMarkup(<MarketMark manifest={manifest} market={onyxMarket(marketId)} />);
	expect(thumbnail).toMatch(/class="thumb portrait"><img src="\/markets\/sam-altman\.webp" alt=""/);
	const rules = renderToStaticMarkup(<MarketResolution manifest={manifest} market={onyxMarket(marketId)} />);
	expect(rules).toMatch(/<time datetime="2027-01-01T00:00:00Z"/i);
	expect(rules).toContain('href="https://openai.com/news/"');
});

for (const mismatch of [
	{ label: 'market ID', manifest, marketId: '0'.repeat(64) },
	{ label: 'chain ID', manifest: { ...manifest, chainId: 'local' }, marketId },
	{ label: 'deployment ID', manifest: { ...manifest, deploymentId: 'local' }, marketId },
	{ label: 'Router', manifest: { ...manifest, realms: { ...manifest.realms, router: manifest.realms.router.replace('/v2/', '/') } }, marketId },
]) {
	test(`a different ${mismatch.label} keeps the generic icon and no resolution note`, () => {
		const props = { manifest: mismatch.manifest, market: onyxMarket(mismatch.marketId) };
		const thumbnail = renderToStaticMarkup(<MarketMark {...props} />);
		expect(thumbnail).toContain('class="thumb mint"><svg');
		expect(thumbnail).not.toContain('<img');
		expect(renderToStaticMarkup(<MarketResolution {...props} />)).toBe('');
	});
}

for (const [id, condition, slug] of [
	['9ebb33866a44134acc6260e1007ecfa45ed15313c2d3323d19b2e3165c3fc739', '0x8b0bff62eba47fc856e75a1b6b9693935f6dc700a554a52696efd9e402968a83', 'will-dune-part-three-be-nominated-for-best-picture-at-the-99th-academy-awards'],
	['1cdf15cef9cbc7b0240002d7b065e0a64e31f68c270188dd326aa76edd814e4f', '0xe5633102d81bb159b72bdd4edf3122e7cf7193df214e8493cb8cbc7a53bb79ee', 'will-manchester-united-be-relegated-from-premier-league-2026-27'],
]) {
	test(`Onyx payout terms match the deployed binding for ${slug}`, () => {
		const terms = renderToStaticMarkup(<MarketResolution manifest={manifest} market={onyxMarket(id)} />);
		expect(terms).toContain(condition);
		expect(terms).toContain(slug);
		expect(terms).toContain('full YES payout');
		expect(terms).toContain('/markets/credits.txt');
		expect(renderToStaticMarkup(<MarketResolution manifest={{ ...manifest, chainId: 'local' }} market={onyxMarket(id)} />)).toBe('');
	});
}

test('verified Onyx cards use the Gaze mark and market photographs', () => {
	const token = (marketId: string) => renderToStaticMarkup(<MarketMark manifest={manifest} market={onyxMarket(marketId)} />);
	expect(token('a2caa5784cf30b4b3e9b1d7e388494c52b8e75466d57bc71ebbed657ef956d32')).toContain('/landing/gaze-icon.png');
	expect(token('9ebb33866a44134acc6260e1007ecfa45ed15313c2d3323d19b2e3165c3fc739')).toContain('/markets/dune-part-three.webp');
	expect(token('1cdf15cef9cbc7b0240002d7b065e0a64e31f68c270188dd326aa76edd814e4f')).toContain('/markets/old-trafford.webp');
});

const deployment = validateManifest(mainnet);
const team = 'g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl';
const payout = 'g1lhflj7p4jcageekwv3235dadeyc8hlxw03rh3y';
const projected = [
	{
		id: '853e0e0bd28f556d6eb627e4b10aad465c83ad76407ecf12932aa6f2c36d5c35',
		title: 'Will Gaze win first place at the Gnome Tavern Hackathon?',
		creator: team, resolver: team, closeTime: 1797778800n, photo: 'gaze-icon.png',
	},
	{
		id: '537995409ac0cff756bc6bfaa0376472717b53590e08434c1661478e9c1ea525',
		title: 'Sam Altman out as OpenAI CEO before 2027? [Polygon CTF 0xb4da508a1a36438fd1b44143415f7359abcbcc23c8d67cab26af43a4562ced2a by g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl]',
		creator: payout, resolver: payout, closeTime: 1798779540n, photo: 'sam-altman.webp',
	},
	{
		id: '7f76591856de6e7390ccb6faf5723f732e982e308082dbe4b5e57ad4ff5c0686',
		title: 'Will "Dune: Part Three" be nominated for Best Picture at the 99th Academy Awards? [Polygon CTF 0x8b0bff62eba47fc856e75a1b6b9693935f6dc700a554a52696efd9e402968a83 by g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl]',
		creator: payout, resolver: payout, closeTime: 1800403200n, photo: 'dune-part-three.webp',
	},
	{
		id: '9d379e7e456a20708633a84ce0955c47276d3dfaf34d9a658f3722c5e265f6d7',
		title: 'Will Manchester United be relegated from the 2026-27 Premier League? [Polygon CTF 0xe5633102d81bb159b72bdd4edf3122e7cf7193df214e8493cb8cbc7a53bb79ee by g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl]',
		creator: payout, resolver: payout, closeTime: 1809129600n, photo: 'old-trafford.webp',
	},
];

test('a market closed early keeps its terms only once trading has stopped', () => {
	const [gaze, altman] = projected;
	for (const [record, open, matched, label] of [[gaze!, false, true, 'Gaze entry'], [gaze!, true, false, 'Gaze entry'], [altman!, false, true, 'Polymarket question'], [altman!, true, false, 'Polymarket question']] as const) {
		const market = { ...record, open, closeTime: record.closeTime - 60n };
		const rendered = renderToStaticMarkup(<MarketResolution manifest={deployment} market={market} />);
		expect(rendered.includes(label)).toBe(matched);
	}
	const early = renderToStaticMarkup(<MarketResolution manifest={deployment} market={{ ...gaze!, open: false, closeTime: gaze!.closeTime - 60n }} />);
	expect(early).toContain('earlier than the planned cutoff');
	const proof = renderToStaticMarkup(<MarketResolution manifest={deployment} market={{ ...altman!, open: true }} />);
	expect(proof).toContain('settles at once');
	expect(proof).toContain('The Gaze team holds all three signing keys');
});

for (const row of projected) {
	const market = { ...row, open: true };
	test(`only the exact mainnet record gets the ${market.photo} presentation`, () => {
		const props = { manifest: deployment, market };
		expect(marketQuestion(deployment, market)).toBe(market.title.split(' [Polygon')[0]);
		expect(renderToStaticMarkup(<MarketMark {...props} />)).toContain(market.photo);
		const rules = renderToStaticMarkup(<MarketResolution {...props} />);
		if (market.resolver === team) {
			expect(rules).toContain('shared first place');
			expect(rules).toContain('https://dorahacks.io/build/54752');
			expect(rules).not.toContain('payoutresolver');
		} else {
			expect(rules).toContain(market.title.split('CTF ')[1].split(' ')[0]);
			expect(rules).toContain(`/v3/payoutresolver:${market.id}`);
			expect(rules).not.toContain('OpenAI News');
		}
		const other = market.resolver === team ? payout : team;
		for (const mismatch of [
			{ ...props, manifest: { ...deployment, deploymentId: 'another' } },
			{ ...props, manifest },
			{ ...props, market: { ...market, id: '0'.repeat(64) } },
			{ ...props, market: { ...market, creator: other } },
			{ ...props, market: { ...market, resolver: other } },
			{ ...props, market: { ...market, closeTime: market.closeTime + 1n } },
			{ ...props, market: { ...market, title: 'Not ' + market.title } },
			{ ...props, market: { ...market, title: market.title.replace(/0x[0-9a-f]+|Gaze/, '0x' + '0'.repeat(64)) } },
		]) {
			expect(marketQuestion(mismatch.manifest, mismatch.market)).toBe(mismatch.market.title);
			expect(renderToStaticMarkup(<MarketMark {...mismatch} />)).not.toContain('<img');
			expect(renderToStaticMarkup(<MarketResolution {...mismatch} />)).toBe('');
		}
	});
}
