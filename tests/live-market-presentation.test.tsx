import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import onyx from '../public/deployments/onyx.json';
import { validateManifest } from '../src/live/core/manifest';
import { MarketMark, MarketResolution } from '../src/live/ui/MarketPresentation';

const manifest = validateManifest(onyx);
const marketId = 'eedfa8fcfbc8a933572b345f37c4cdd5e73318608fe4035aed54253e6d8b9c7a';

test('the Onyx Sam Altman market uses the Practice portrait and shows its resolution source', () => {
	const thumbnail = renderToStaticMarkup(<MarketMark manifest={manifest} marketId={marketId} />);
	expect(thumbnail).toMatch(/class="thumb portrait"><img src="\/markets\/sam-altman\.webp" alt=""/);
	const rules = renderToStaticMarkup(<MarketResolution manifest={manifest} marketId={marketId} />);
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
		const props = { manifest: mismatch.manifest, marketId: mismatch.marketId };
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
		const terms = renderToStaticMarkup(<MarketResolution manifest={manifest} marketId={id} />);
		expect(terms).toContain(condition);
		expect(terms).toContain(slug);
		expect(terms).toContain('full YES payout');
		expect(terms).toContain('/markets/credits.txt');
		expect(renderToStaticMarkup(<MarketResolution manifest={{ ...manifest, chainId: 'local' }} marketId={id} />)).toBe('');
	});
}

test('verified Onyx cards use the Gaze mark and market photographs', () => {
	const token = (marketId: string) => renderToStaticMarkup(<MarketMark manifest={manifest} marketId={marketId} />);
	expect(token('a2caa5784cf30b4b3e9b1d7e388494c52b8e75466d57bc71ebbed657ef956d32')).toContain('/landing/gaze-icon.png');
	expect(token('9ebb33866a44134acc6260e1007ecfa45ed15313c2d3323d19b2e3165c3fc739')).toContain('/markets/dune-part-three.webp');
	expect(token('1cdf15cef9cbc7b0240002d7b065e0a64e31f68c270188dd326aa76edd814e4f')).toContain('/markets/old-trafford.webp');
});
