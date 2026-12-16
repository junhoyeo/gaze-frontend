import assert from 'node:assert/strict';
import { chromium } from 'playwright';

// bun tests/landing-browser.ts http://localhost:4321
const origin = new URL(process.argv[2] ?? 'http://localhost:4321').origin;
const launchArgs = process.env.CHROMIUM_ARGS ? JSON.parse(process.env.CHROMIUM_ARGS) as string[] : undefined;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: launchArgs });

try {
	for (const width of [1360, 390]) {
		const page = await browser.newPage({ viewport: { width, height: 844 }, reducedMotion: 'reduce' });
		const errors: string[] = [];
		page.on('pageerror', error => errors.push(error.message));
		await page.goto(origin + '/');
		for (const name of ['Main navigation', 'Footer']) {
			const github = page.getByRole('navigation', { name }).getByRole('link', { name: 'GitHub', includeHidden: true });
			assert.equal(await github.getAttribute('href'), 'https://github.com/junhoyeo/gaze');
		}
		assert.equal(await page.locator('.mast .action').getAttribute('href'), '/app/live/markets/');
		assert.equal(await page.locator('#app .actions a').first().getAttribute('href'), '/app/live/markets/');
		assert.equal(await page.locator('#app .secondary').getAttribute('href'), '/app/');
		assert.equal(await page.locator('#app .showcase').getAttribute('href'), '/app/');
		await page.evaluate(async () => { await document.fonts.ready; });

		const badge = page.getByRole('link', { name: 'Proudly built for the Gno.land Hackathon' });
		assert.equal(await badge.getAttribute('href'), 'https://dorahacks.io/build/54752');
		await badge.locator('img').evaluate(img => (img as HTMLImageElement).decode());
		const badgeBox = (await badge.boundingBox())!;
		const tagline = (await page.locator('.tagline').boundingBox())!;
		assert(badgeBox.y + badgeBox.height <= tagline.y, 'Hackathon badge must sit above the tagline');

		for (const [index, id] of ['oracle', 'economics', 'app'].entries()) {
			await page.evaluate(() => window.scrollTo(0, 0));
			await page.locator('.landing .cards a').nth(index).click();
			await page.waitForURL(origin + '/#' + id);
			const top = await page.locator('#' + id).evaluate(el => el.getBoundingClientRect().top);
			const header = await page.locator('.mast').evaluate(el => el.getBoundingClientRect().bottom);
			assert(Math.abs(top - header) < 3, 'Anchor offset for ' + id);
		}

		for (const height of ['26,603,408', '26,603,418', '26,603,408']) {
			const proof = page.getByRole('button', { name: 'Block ' + height });
			if (await proof.getAttribute('aria-pressed') !== 'true') await proof.click();
			assert.equal(await proof.getAttribute('aria-pressed'), 'true');
			assert.equal(await page.locator('#oracle [aria-pressed=true]').count(), 1);
			assert.equal(await page.locator('.reading-label span').textContent(), height);
			const result = height === '26,603,418' ? 'YES' : 'NO';
			assert.equal(await proof.locator('strong').textContent(), result);
			assert.equal(await page.locator('.reading-label strong').textContent(), result);
			const selected = page.locator('#oracle .stack .lit');
			assert.equal(await selected.count(), 1);
			assert.equal(await selected.getAttribute('src'), '/landing/features/beacon.webp');
			const level = await selected.evaluate(el => el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2);
			const gauge = await page.locator('.gauge span').evaluate(el => el.getBoundingClientRect().top);
			assert(Math.abs(level - gauge) < 2, 'Level marker must track the highlighted plate');
			assert.equal(await selected.evaluate(el => Array.from(el.parentElement!.children).indexOf(el)),
				height === '26,603,418' ? 6 : 2);
		}

		for (const name of ['Share-time Incentives', 'Smart Routing', 'Vault Offers']) {
			const control = page.getByRole('button', { name });
			await control.click();
			assert.equal(await control.getAttribute('aria-expanded'), 'true');
			assert(await page.locator('#' + await control.getAttribute('aria-controls')).isVisible());
			assert.equal(await page.locator('.mechanisms [aria-expanded=true]').count(), 1);
		}

		await page.locator('.mast a[href="#research"]').click();
		const posts = page.locator('#research .grid a');
		assert.equal(await posts.count(), 6);
		for (const post of await posts.all()) {
			// A stretched hero link must never intercept a click on a different post.
			await post.click({ trial: true });
			const href = await post.getAttribute('href');
			assert(href && href.startsWith('/blog/'));
			assert((await page.request.get(origin + href)).ok(), href);
		}
		assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
		assert.deepEqual(errors, []);
		await page.close();
	}
} finally {
	await browser.close();
}
