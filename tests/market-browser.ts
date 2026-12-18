import assert from 'node:assert/strict';
import axe from 'axe-core';
import { chromium, type Locator } from 'playwright';
import type { Account } from '../src/app/trading';

// Run against a preview of the static build, in a fresh browser profile.
const origin = new URL(process.argv[2] ?? 'http://localhost:4321').origin;
const launchArgs = process.env.CHROMIUM_ARGS ? JSON.parse(process.env.CHROMIUM_ARGS) as string[] : undefined;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: launchArgs });
const page = await browser.newPage({ viewport: { width: 1360, height: 850 } });
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => {
	if (m.type() === 'error') errors.push(m.text());
});
const button = (name: string, within: Locator | typeof page = page) =>
	within.getByRole('button', { name, exact: true });
const ticket = page.getByRole('region', { name: 'Order ticket' });
const size = page.locator('#order-size:visible');
const account = () => page.evaluate(() => JSON.parse(localStorage.getItem('gaze.practice.v1')!).account as Account);
async function ready() {
	await page.locator('astro-island:not([ssr])').waitFor({ state: 'attached' });
	await page.evaluate(async () => {
		await document.fonts.ready;
	});
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, page.url());
}
async function checkModes(view: 'markets' | 'portfolio') {
	const trigger = button('Market mode: Practice');
	const menu = page.getByRole('navigation', { name: 'Market mode' });
	await trigger.press('ArrowDown');
	const practice = menu.getByRole('link', { name: 'Practice', exact: true });
	await menu.locator('a:focus').waitFor();
	assert(await practice.evaluate(el => el === document.activeElement));
	assert.equal(await practice.getAttribute('aria-current'), 'page');
	assert.equal(await practice.getAttribute('href'), `/app/${view}/`);
	for (const [name, network] of [['Live (Onyx testnet)', 'onyx'], ['Live (Mainnet)', 'mainnet']]) {
		const option = menu.getByRole('link', { name, exact: true });
		assert.equal(await option.getAttribute('href'), `/app/live/${view}/?network=${network}`);
		const box = await option.boundingBox();
		assert(box && box.x >= 0 && box.x + box.width <= page.viewportSize()!.width, `${name} fits the viewport`);
	}
	await scan(`Practice network menu: ${view}`);
	await page.keyboard.press('Escape');
	assert(await trigger.evaluate(el => el === document.activeElement));
	assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
}
async function scan(state: string) {
	await page.addScriptTag({ content: axe.source });
	const issues = await page.evaluate(async () => {
		const checker = (window as Window & typeof globalThis & { axe: typeof axe }).axe;
		const audit = await checker.run(document, {
			runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
		});
		return audit.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]);
	});
	assert.deepEqual(issues, [], state);
	console.log('Checked', state);
}
async function confirm(action: 'buy' | 'sell') {
	await button('Review order', ticket).click();
	await button(`Confirm practice ${action}`, ticket).click();
	await ticket.getByRole('heading', { level: 3 }).waitFor();
}
try {
	await page.goto(origin + '/');
	await page.locator('a[href="/app/"]').first().click();
	await ready();
	await scan('event');
	await checkModes('markets');
	const search = page.getByRole('button', { name: /^Search markets/ });
	await search.click();
	await page.getByRole('dialog').waitFor();
	await page.keyboard.press('Escape');
	await page.getByRole('dialog').waitFor({ state: 'hidden' });
	assert(await search.evaluate((el) => el === document.activeElement));

	const focused = (control: Locator) => control.evaluate((el) => el === document.activeElement);
	const contract = page.getByLabel('Select contract');
	await contract.focus();
	await contract.selectOption('openai-2028');
	assert(await focused(contract));
	const legend = page.locator('.legend button').first();
	await legend.click();
	assert(await focused(legend));

	// Selecting a different side in the book must never rewrite a reviewed trade or its receipt.
	await button('Before 2028').click();
	assert(await focused(button('Before 2028')));
	const depth = page.locator('.depth');
	await scan('order book');
	await size.fill('32');
	await size.press('Enter');
	await button('Confirm practice buy').waitFor();
	await button('No', depth).click();
	assert(await focused(button('No', depth)));
	assert.equal(await size.inputValue(), '');
	assert(await button('Review order', ticket).isDisabled());
	await button('Yes', depth).click();
	await size.fill('32');
	await confirm('buy');
	assert.equal((await account()).cash, 96800);
	assert.deepEqual((await account()).positions, [
		{ contractId: 'openai-2028', outcome: 'yes', shares: 100, cost: 3200 },
	]);
	await ticket.locator('.app-art--success').waitFor();
	await scan('receipt');
	await button('No', depth).click();
	assert.equal(await ticket.getByRole('heading', { level: 3 }).count(), 0);
	await button('Yes', depth).click();
	await depth.locator('.asks button').first().click();
	assert(await focused(size));
	assert.equal(await page.getByLabel('Order type').inputValue(), 'limit');
	await page.getByLabel('Limit price', { exact: true }).fill('0.12');
	await size.fill('10');
	await confirm('buy');
	assert.equal((await account()).orders.length, 1);
	await ticket.getByRole('link', { name: 'View portfolio' }).click();
	await ready();
	await page.getByRole('button', { name: /^Open orders/ }).click();
	await page.getByRole('button', { name: /^Cancel Yes/ }).click();
	assert.equal((await account()).orders.length, 0);
	assert.equal((await account()).cash, 96800);

	await page.setViewportSize({ width: 390, height: 844 });
	await button('Positions').click();
	await scan('mobile holdings');
	await checkModes('portfolio');
	await page.getByRole('link', { name: 'Sell', exact: true }).click();
	await ready();
	await page.getByRole('dialog').waitFor();
	await size.fill('101');
	assert(await button('Review order', ticket).isDisabled());
	await size.fill('40');
	await scan('mobile sell ticket');
	await confirm('sell');
	const updated = await account();
	assert.equal(updated.positions[0].shares, 60);
	assert.equal(updated.fills.at(-1)?.pnl, -80);
	assert.equal(updated.cash, 98000);
	await button('Done').click();
	await button('Open menu').click();
	await page.getByRole('dialog').getByRole('link', { name: 'Markets' }).click();
	await ready();
	await scan('mobile directory');

	await page.goto(origin + '/app/watchlist/');
	await ready();
	await page.locator('.app-art--watchlist').waitFor();
	assert.equal(await page.getByRole('navigation', { name: 'Market categories' }).count(), 0);
	assert.equal(await page.getByRole('navigation', { name: 'Market mode' }).count(), 1);
	await scan('mobile empty watchlist');
	await page.getByRole('link', { name: 'Explore markets' }).click();
	await ready();
	await button('Save to watchlist').first().click();
	await page.goto(origin + '/app/watchlist/');
	await ready();
	await button('Remove from watchlist').click();
	await page.locator('.app-art--watchlist').waitFor();
	assert.deepEqual(errors, []);
} finally {
	await browser.close();
}
