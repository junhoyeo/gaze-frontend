import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createServer } from 'node:http';
import { chromium } from 'playwright';
import axe from 'axe-core';
import { validateManifest } from '../src/live/core/manifest';
import { LIVE_ACCOUNT, LIVE_CHAIN_ID, LIVE_MARKET, LiveNodeFixture } from './fixtures/live/node';
import { historyResponse } from './fixtures/live/history';

// Run after `bun run build`. Uses the actual static app, with clearly isolated
// test-only wallet/RPC transports. This is not real-Adena/Gno acceptance evidence.
const dist = path.resolve('dist');
await fs.access(path.join(dist, 'app/live/markets/index.html'));
const output = process.env.LIVE_TEST_ARTIFACTS
  ? path.resolve(process.env.LIVE_TEST_ARTIFACTS)
  : await fs.mkdtemp(path.join(os.tmpdir(), 'gaze-live-browser-'));
await fs.mkdir(output, { recursive: true });
await Promise.all(['failure.png', 'failure-body.txt'].map(name => fs.rm(path.join(output, name), { force: true })));
const fixture = new LiveNodeFixture();
const mime: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.avif': 'image/avif', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.xml': 'application/xml' };
const server = createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
    if (pathname.startsWith('/__test/history/v1/')) {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(historyResponse(fixture, manifest, new URL(request.url!, origin)))); return;
    }
    if (pathname === '/__test/rpc' || pathname === '/__test/wallet') {
      if (request.method !== 'POST') { response.writeHead(405); response.end(); return; }
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const result = pathname === '/__test/rpc' ? fixture.rpc(body) : fixture.wallet(body);
      response.writeHead(200, { 'Content-Type': 'application/json' }); response.end(JSON.stringify(result)); return;
    }
    let file = path.resolve(dist, '.' + pathname);
    if (file !== dist && !file.startsWith(dist + path.sep)) throw new Error('Invalid path');
    if ((await fs.stat(file)).isDirectory()) file = path.join(file, 'index.html');
    response.writeHead(200, { 'Content-Type': mime[path.extname(file)] ?? 'application/octet-stream' });
    response.end(await fs.readFile(file));
  } catch (error) {
    response.writeHead(500, { 'Content-Type': 'text/plain' }); response.end(String(error));
  }
});
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
assert(address && typeof address === 'object');
const origin = `http://127.0.0.1:${address.port}`;
const manifest = fixture.manifest(origin);
const launchArgs = process.env.CHROMIUM_ARGS ? JSON.parse(process.env.CHROMIUM_ARGS) as string[] : ['--no-sandbox', '--disable-dev-shm-usage'];
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: launchArgs });
const context = await browser.newContext({ viewport: { width: 1440, height: 1040 }, deviceScaleFactor: 2, colorScheme: 'dark' });
const errors: string[] = [];
const report: { kind: string; realWalletSigning: boolean; gnoExecution: boolean; checks: string[]; screenshots: string[]; violations: unknown[]; failure?: string } = {
  kind: 'Live frontend browser integration with test-only wallet and RPC doubles', realWalletSigning: false, gnoExecution: false,
  checks: [], screenshots: [], violations: [],
};
await context.addInitScript(({ manifest, account, chainId }) => {
  const success = (data: unknown) => ({ code: 0, status: 'success', type: 'SUCCESS', message: '', data });
  const established = () => localStorage.getItem('gaze.test.wallet.established') === 'true';
  const provider = {
    AddEstablish: async () => { localStorage.setItem('gaze.test.wallet.established', 'true'); return success({}); },
    GetAccount: async () => established() ? success({ address: account, chainId, accountNumber: '1', sequence: '0' }) : ({ code: 4000, status: 'failure', type: 'NOT_ESTABLISHED', message: 'Connect the test wallet', data: null }),
    GetNetwork: async () => success({ chainId, rpcUrl: manifest.rpcUrl, networkName: 'Browser integration fixture' }),
    AddNetwork: async () => success({}), SwitchNetwork: async () => success({}),
    On: (_event: string, _callback: (value: string) => void) => {},
    DoContract: async (value: unknown) => (await fetch('/__test/wallet', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) })).json(),
  };
  Object.defineProperty(window, 'adena', { get() {
    sessionStorage.setItem('gaze.test.wallet.accessed', 'true');
    return provider;
  } });
}, { manifest, account: LIVE_ACCOUNT, chainId: LIVE_CHAIN_ID });
const page = await context.newPage();
page.setDefaultTimeout(15_000);
page.on('pageerror', error => errors.push(error.message));
page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
const button = (name: string, within = page) => within.getByRole('button', { name, exact: true });
const ticket = () => page.locator('.live-ticket-host');
const positionMetric = (label: string) => page.locator('.live-metric').filter({ has: page.getByText(label, { exact: true }) }).locator('dd');

async function ready() {
  await page.locator('astro-island:not([ssr])').waitFor({ state: 'attached' });
  await page.evaluate(async () => { await document.fonts.ready; });
}
async function noOverflow(label: string) {
  const dimensions = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth }));
  assert(dimensions.scroll <= dimensions.width, `${label}: horizontal overflow ${JSON.stringify(dimensions)}`);
}
async function screenshot(name: string) {
  await noOverflow(name);
  await page.screenshot({ path: path.join(output, name), animations: 'disabled' });
  report.screenshots.push(name);
}
async function audit(label: string) {
  await page.addScriptTag({ content: axe.source });
  const issues = await page.evaluate(async () => {
    const result = await (window as unknown as Window & { axe: typeof axe }).axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] } });
    return result.violations.map(value => ({ id: value.id, impact: value.impact, targets: value.nodes.map(node => node.target) }));
  });
  report.violations.push(...issues.map(issue => ({ label, ...issue })));
  if (issues.length) console.error(JSON.stringify({ label, accessibilityViolations: issues }));
  else report.checks.push(`${label}: no automated WCAG A/AA violations`);
}
async function openTicket() {
  if ((page.viewportSize()?.width ?? 1440) <= 940 && !await page.locator('.live-trade-sheet').isVisible()) {
    await page.locator('.live-mobile-tray').getByRole('button', { name: 'Trade', exact: true }).click();
    await page.getByRole('dialog', { name: 'Live trade ticket', exact: true }).waitFor();
  }
}
async function quote(size: string) {
  await openTicket();
  await ticket().getByLabel('Trade amount', { exact: true }).fill(size);
  await ticket().getByRole('button', { name: /^(Get quote|Refresh quote)$/ }).click();
  await ticket().getByRole('button', { name: 'Review transaction', exact: true }).waitFor();
}
async function review() {
  await ticket().getByRole('button', { name: 'Review transaction', exact: true }).click();
  await page.getByRole('dialog').waitFor();
  await page.getByRole('heading', { name: 'Simulation passed', exact: true }).waitFor();
}
async function confirm() {
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm in Adena', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
}
async function confirmed() {
  await page.getByRole('heading', { name: 'Confirmed', exact: true }).waitFor();
}

// Projected v3 definitions, not evidence of creation or live resolver status.
async function checkMainnetMarkets(node: LiveNodeFixture) {
  const team = 'g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl';
  const payout = 'g1lhflj7p4jcageekwv3235dadeyc8hlxw03rh3y';
  const expected = [
    {
      id: '853e0e0bd28f556d6eb627e4b10aad465c83ad76407ecf12932aa6f2c36d5c35', close: '1797778800',
      question: 'Will Gaze win first place at the Gnome Tavern Hackathon?', image: '/landing/gaze-icon.png',
    },
    {
      id: '537995409ac0cff756bc6bfaa0376472717b53590e08434c1661478e9c1ea525', close: '1798779540',
      question: 'Sam Altman out as OpenAI CEO before 2027?', image: '/markets/sam-altman.webp',
      condition: '0xb4da508a1a36438fd1b44143415f7359abcbcc23c8d67cab26af43a4562ced2a',
      slug: 'sam-altman-out-as-openai-ceo-before-2027',
    },
    {
      id: '7f76591856de6e7390ccb6faf5723f732e982e308082dbe4b5e57ad4ff5c0686', close: '1800403200',
      question: 'Will "Dune: Part Three" be nominated for Best Picture at the 99th Academy Awards?', image: '/markets/dune-part-three.webp',
      condition: '0x8b0bff62eba47fc856e75a1b6b9693935f6dc700a554a52696efd9e402968a83',
      slug: 'will-dune-part-three-be-nominated-for-best-picture-at-the-99th-academy-awards',
    },
    {
      id: '9d379e7e456a20708633a84ce0955c47276d3dfaf34d9a658f3722c5e265f6d7', close: '1809129600',
      question: 'Will Manchester United be relegated from the 2026-27 Premier League?', image: '/markets/old-trafford.webp',
      condition: '0xe5633102d81bb159b72bdd4edf3122e7cf7193df214e8493cb8cbc7a53bb79ee',
      slug: 'will-manchester-united-be-relegated-from-premier-league-2026-27',
    },
  ];
  node.mainnetMarkets = expected.map(({ id, close, question, condition }) => {
    const resolver = condition ? payout : team;
    const description = condition ? `${question} [Polygon CTF ${condition} by ${team}]` : question;
    return { id, close, creator: resolver, resolver, description };
  });
  const directory = `${origin}/app/live/markets/?network=mainnet`;
  const cards = page.locator('.market-card');
  const rules = page.locator('section.live-market-section').filter({ has: page.getByRole('heading', { name: 'Resolution rules', exact: true }) });
  await page.goto(directory); await ready();
  await cards.last().waitFor();
  assert.equal(await cards.count(), expected.length);
  const links = [];
  for (const { id, question, image } of expected) {
    const link = page.getByRole('link', { name: question, exact: true });
    const url = new URL((await link.getAttribute('href'))!, origin);
    assert.equal(url.origin, origin);
    assert.equal(url.searchParams.get('id'), id);
    assert.equal(url.searchParams.get('network'), 'mainnet');
    assert.equal(await cards.filter({ has: link }).locator('img').getAttribute('src'), image);
    links.push(url.href);
  }
  await screenshot('20-mainnet-projected-directory.png');
  for (const [index, { question, image, condition, slug, id }] of expected.entries()) {
    await page.goto(links[index]!); await ready();
    await page.getByRole('heading', { level: 1, name: question, exact: true }).waitFor();
    assert.equal(await page.locator('.event-head img').getAttribute('src'), image);
    await rules.waitFor();
    const text = await rules.innerText();
    if (index === 1) await screenshot('21-mainnet-altman-rules.png');
    if (!condition) {
      assert.match(text, /The Gaze team.*manually.*shared first place/s);
      assert.equal(await rules.getByRole('link', { name: 'Gaze entry' }).getAttribute('href'), 'https://dorahacks.io/build/54752');
      assert.equal(await rules.getByRole('link', { name: 'Polymarket question' }).count(), 0);
    } else {
      assert.match(text, /full YES payout.*split payout.*NO.*pending/s);
      await rules.getByText(/Waiting for a reported Polygon payout \(minimum block 99116440\)\./).waitFor();
      const source = new URL((await rules.getByRole('link', { name: 'Polymarket question' }).getAttribute('href'))!);
      assert.equal(source.origin, 'https://polymarket.com');
      assert(source.pathname.endsWith(`/${slug}`));
      assert.equal(await rules.getByRole('link', { name: 'Check on-chain terms' }).getAttribute('href'), `https://gno.land/r/${team}/gaze/v3/payoutresolver:${id}`);
      await rules.getByText('Polygon condition ID', { exact: true }).click();
      await rules.getByText(condition, { exact: true }).waitFor();
    }
  }

  // An exact copy under another ID or a mismatched resolver gets no curated presentation.
  const sam = node.mainnetMarkets[1]!;
  node.mainnetMarkets = [{ ...sam, id: 'f'.repeat(64) }, { ...sam, resolver: team }];
  await page.goto(directory); await ready();
  const copies = cards.getByRole('link', { name: sam.description, exact: true });
  await copies.nth(1).waitFor();
  assert.equal(await cards.locator('img').count(), 0);
  await copies.first().click(); await ready();
  await page.getByRole('heading', { level: 1, name: sam.description, exact: true }).waitFor();
  assert.equal(await page.locator('.event-head img').count(), 0);
  assert.equal(await rules.count(), 0);
  assert.equal(await page.evaluate(() => sessionStorage.getItem('gaze.test.wallet.accessed')), null);
  await page.goto(`${origin}/app/live/market/?id=${'e'.repeat(64)}&network=mainnet`); await ready();
  await page.getByRole('heading', { name: 'Market not found on this network' }).waitFor();
  assert.equal(await page.getByText('Stacktrace').count(), 0);
  report.checks.push('Mock Mainnet directory and details: manual Gaze rules, three exact Polygon source bindings, untrusted copies without curated treatment and a clean not-found page');
}

async function checkNetworkSwitching() {
  // Keep the custom deployment and its connected wallet in this tab. Neither
  // public network should use that session or prompt for a new one.
  await page.evaluate(() => sessionStorage.removeItem('gaze.test.wallet.accessed'));
  const saved = await page.evaluate(() => localStorage.getItem('gaze.live.deployment.v1'));
  assert(saved);
  const modes = page.getByRole('navigation', { name: 'Market mode' });
  const option = (name: string) => modes.getByRole('link', { name, exact: true });
  const onyx = 'Live (Onyx testnet)', mainnet = 'Live (Mainnet)';
  const deployment = async (name: string) => validateManifest(JSON.parse(await fs.readFile(path.join(dist, `deployments/${name}.json`), 'utf8')));
  const testnet = new LiveNodeFixture(await deployment('onyx'));
  const publicNet = new LiveNodeFixture(await deployment('mainnet'));
  publicNet.pendingActivation = true;
  await page.unroute(`${origin}/deployments/onyx.json`);
  await page.route('https://**', route => {
    const request = route.request();
    const node = [testnet, publicNet].find(node => new URL(node.deployment!.rpcUrl).href === request.url());
    if (!node || request.method() !== 'POST') return route.abort();
    return route.fulfill({ json: node.rpc(request.postDataJSON()) });
  });
  const customReads = fixture.reads.length;
  await button('Market mode: Live (Custom)').click();
  await option(mainnet).click(); await ready();
  assert.equal(page.url(), `${origin}/app/live/portfolio/?network=mainnet`);
  await page.getByRole('heading', { name: 'Mainnet activation' }).waitFor();
  await button(`Market mode: ${mainnet}`).click();
  assert.equal(await option(mainnet).getAttribute('aria-current'), 'page');
  await screenshot('16-mainnet-menu.png');
  await page.keyboard.press('Escape');
  await page.goto(`${origin}/app/live/markets/?network=mainnet`); await ready();
  await page.getByRole('heading', { name: 'Mainnet activation' }).waitFor();
  await button('Check again').waitFor();
  assert.equal(await button('Connect Adena').and(page.locator(':enabled')).count(), 0);
  assert.equal(await page.getByRole('heading', { name: 'Live markets' }).count(), 0);
  assert(!publicNet.reads.some(read => read.query), 'No contract evaluations before activation');
  await screenshot('17-mainnet-pending.png');
  await audit('Mainnet pending');
  publicNet.pendingActivation = false;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.getByRole('heading', { name: 'Live markets', exact: true }).waitFor();
  await page.getByText('No markets in this deployment', { exact: true }).waitFor();
  assert(publicNet.reads.some(read => read.query?.endsWith('.FrontendMarketsJSON(0, 20)')), 'The directory loaded real pagination after verification');
  assert(await button('Connect Adena').isEnabled());
  assert.equal(await page.getByText(/Will the local wallet integration pass/).count(), 0);
  await screenshot('18-mainnet-verified-empty.png');
  await checkMainnetMarkets(publicNet);
  publicNet.mainnetMarkets = [];
  await page.goto(`${origin}/app/live/markets/?network=mainnet`); await ready();
  await page.getByText('No markets in this deployment', { exact: true }).waitFor();
  await page.setViewportSize({ width: 320, height: 844 });
  await button('Open menu').click();
  await page.getByRole('dialog').getByRole('link', { name: 'Portfolio' }).click(); await ready();
  assert.equal(page.url(), `${origin}/app/live/portfolio/?network=mainnet`);
  await page.locator('.wallet-prompt').waitFor();
  assert.equal(testnet.reads.length, 0, 'Mainnet never fell back to Onyx');
  await button(`Market mode: ${mainnet}`).click();
  await screenshot('19-mainnet-menu-mobile.png');
  await audit('Mobile network menu');
  await option(onyx).click(); await ready();
  assert.equal(page.url(), `${origin}/app/live/portfolio/?network=onyx`);
  await page.locator('.wallet-prompt').waitFor();
  await button(`Market mode: ${onyx}`).waitFor();
  await page.goto(`${origin}/app/live/markets/?network=onyx`); await ready();
  const market = page.getByRole('link', { name: /Will the local wallet integration pass/ });
  const detail = new URL((await market.getAttribute('href'))!, origin);
  assert.equal(detail.searchParams.get('network'), 'onyx');
  assert.equal(detail.searchParams.get('id'), LIVE_MARKET);
  assert.equal(fixture.reads.length, customReads, 'Explicit network bypasses the saved custom RPC');
  assert.equal(await page.evaluate(() => sessionStorage.getItem('gaze.test.wallet.accessed')), null);
  assert.equal(await page.evaluate(() => localStorage.getItem('gaze.live.deployment.v1')), saved);
  assert.deepEqual([...testnet.errors, ...publicNet.errors], []);
  await button(`Market mode: ${onyx}`).click();
  await option('Practice').click(); await ready();
  assert.equal(page.url(), `${origin}/app/markets/`);
  await button('Market mode: Practice').waitFor();
  report.checks.push('Pending Mainnet activates on tab return with an empty directory, isolated wallet and network-specific mobile, portfolio and market links');
}

try {
  // Exercise first-visit selection without reaching a public RPC from the fixture suite.
  await fs.access(path.join(dist, 'deployments/onyx.json'));
  let defaults = 0;
  await page.route(`${origin}/deployments/onyx.json`, route => {
    defaults++;
    return route.fulfill({ json: { ...manifest, deploymentId: 'fixture-default', label: 'Fixture default' } });
  });
  await page.goto(`${origin}/app/live/markets/`); await ready();
  await page.getByRole('heading', { name: 'Live markets', exact: true }).waitFor();
  await page.getByRole('link', { name: /Will the local wallet integration pass/ }).waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  assert.equal(defaults, 1);
  assert.equal(await page.evaluate(() => sessionStorage.getItem('gaze.test.wallet.accessed')), null);
  await button('Wallet & network').click();
  await page.getByText('Deployment settings', { exact: true }).click();
  await page.getByLabel('Or load a deployment manifest').setInputFiles({
    name: 'local.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(manifest)),
  });
  await page.waitForFunction(() => localStorage.getItem('gaze.live.deployment.v1'));
  await page.reload(); await ready();
  await button('Market mode: Live (Custom)').waitFor();
  assert.equal(defaults, 1, 'A verified, saved local deployment takes precedence over the public default');
  assert.equal(await page.evaluate(() => sessionStorage.getItem('gaze.test.wallet.accessed')), null);
  report.checks.push('First visit loads the default markets without Adena; a manual deployment survives reload without wallet access');
  // A disconnected account has one entry point, even on a narrow screen.
  for (const [view, art] of [['portfolio', 'portfolio'], ['activity', 'activity']] as const) {
    await page.goto(`${origin}/app/live/${view}/`); await ready();
    await page.locator('.wallet-prompt').waitFor();
    assert.equal(await button('Connect Adena').count(), 1);
    assert.equal(await button('Refresh').count(), 0);
    assert.equal(await page.getByRole('navigation', { name: 'Live market filters' }).count(), 0);
    assert.equal(await page.getByRole('link', { name: 'Try Practice' }).getAttribute('href'), '/app/markets/');
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: width === 1440 ? 1040 : 844 });
      assert.equal(await page.getByRole('navigation', { name: 'Market mode' }).count(), 1);
      assert(await button('Market mode: Live (Custom)').isVisible());
      const illustration = page.locator('.wallet-prompt .app-art--' + art);
      assert(await illustration.evaluate(async (image: HTMLImageElement) => {
        await image.decode();
        return image.naturalWidth >= image.offsetWidth * 2 && image.naturalHeight >= image.offsetHeight * 2;
      }));
      await noOverflow(view + ' disconnected at ' + width);
      if (width === 390) {
        await audit(view + ' disconnected');
        await screenshot('disconnected-' + view + '.png');
      }
    }
    assert.equal(await page.evaluate(() => sessionStorage.getItem('gaze.test.wallet.accessed')), null);
  }
  await button('Wallet & network').click();
  await page.getByRole('dialog', { name: 'Wallet and deployment' }).waitFor();
  await audit('Mobile wallet and deployment');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1440, height: 1040 });
  await page.goto(`${origin}/app/live/markets/`); await ready();
  await page.getByRole('heading', { name: 'Live markets', exact: true }).waitFor();
  report.checks.push('Disconnected Portfolio and Activity keep the selected network and 2× artwork without reading the wallet');
  await button('Connect Adena').first().click();
  await page.getByRole('link', { name: /Will the local wallet integration pass/ }).click(); await ready();
  await page.getByLabel('Trade amount', { exact: true }).waitFor();
  const liquidity = page.locator('details').filter({ has: page.getByRole('heading', { name: 'Liquidity & market details', exact: true }) });
  const liquidityMetric = liquidity.getByText('AMM YES spot', { exact: true });
  assert(await liquidityMetric.isVisible(), 'Liquidity and market details start expanded');
  await liquidity.locator('summary').press('Enter');
  assert(!await liquidityMetric.isVisible(), 'The liquidity disclosure can be collapsed');
  await liquidity.locator('summary').press('Enter');
  assert(await liquidityMetric.isVisible(), 'The liquidity disclosure can be reopened');
  report.checks.push('Liquidity and market details are expanded by default and toggle with the keyboard');
  const historyRange = page.getByRole('slider', { name: 'Historical chart time, use arrow keys to explore blocks', exact: true });
  await historyRange.waitFor(); await historyRange.focus(); await historyRange.press('Home'); await historyRange.press('ArrowRight');
  assert.match(await historyRange.getAttribute('aria-valuetext') ?? '', /Block 32/);
  report.checks.push('Committed price chart supports keyboard-selected exact block observations');
  await audit('Desktop live market');
  await screenshot('01-live-desktop-market.png');

  // UI unification must preserve a single ticket and its exact inputs across surfaces.
  const desktopWidth = await page.locator('.live-trade-column').evaluate(el => el.getBoundingClientRect().width);
  assert(desktopWidth >= 340 && desktopWidth <= 381, 'Desktop ticket retains the Practice width');
  for (const width of [820, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.locator('.live-mobile-tray').waitFor();
    await noOverflow(`Live market at ${width}px`);
    assert(await liquidityMetric.isVisible(), `Liquidity details remain expanded at ${width}px`);
    const chartBox = await page.locator('.live-market-history .plot').boundingBox();
    assert(chartBox && chartBox.y < 650, 'Market chart is visible before opening the mobile order sheet');
    assert(!await ticket().getByLabel('Trade amount', { exact: true }).isVisible());
  }
  await screenshot('14-live-mobile-market.png');
  await audit('Mobile chart-first market');
  await openTicket();
  await ticket().getByLabel('Trade amount', { exact: true }).fill('0.000001');
  await ticket().getByRole('button', { name: '+1', exact: true }).click();
  assert.equal(await ticket().getByLabel('Trade amount', { exact: true }).inputValue(), '1.000001');
  await quote('1.000001');
  await screenshot('15-live-mobile-trade-sheet.png');
  await audit('Mobile shared trade sheet');
  await button('Close trade ticket').click();
  const mobileTrigger = page.locator('.live-mobile-tray').getByRole('button', { name: 'Trade', exact: true });
  assert(await mobileTrigger.evaluate(el => el === document.activeElement));
  await openTicket();
  assert.equal(await ticket().getByLabel('Trade amount', { exact: true }).inputValue(), '1.000001');
  await ticket().getByRole('button', { name: 'Review transaction', exact: true }).waitFor();
  await page.setViewportSize({ width: 1440, height: 1040 });
  await page.locator('.live-trade-column').getByLabel('Trade amount', { exact: true }).waitFor();
  assert.equal(await page.getByLabel('Trade amount', { exact: true }).count(), 1);
  assert.equal(await ticket().getByLabel('Trade amount', { exact: true }).inputValue(), '1.000001');
  await ticket().getByRole('button', { name: 'Review transaction', exact: true }).waitFor();
  assert.equal(fixture.walletCalls.length, 0, 'Opening, closing and resizing never signs');
  report.checks.push('Shared mobile sheet preserves one exact-input ticket and quote across close/reopen and desktop resize; chart stays first at 820/390px');
  report.checks.push('Quick amount increments retain six-decimal bigint precision without any wallet dispatch');

  // A desktop review's return target moves into the closed sheet on mobile.
  // Closing the review must return keyboard focus to a visible control.
  await review();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.live-trade-sheet .live-ticket-host').waitFor({ state: 'attached' });
  assert.equal(await page.locator('dialog[open]').count(), 1, 'Only the transaction review is modal during resize');
  await page.getByRole('dialog').getByRole('button', { name: 'Close dialog', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  assert(await mobileTrigger.isVisible(), 'The mobile return target is visible');
  assert(await mobileTrigger.evaluate(el => el === document.activeElement), 'Review close restores focus after the old target moves into a hidden sheet');
  assert.equal(fixture.walletCalls.length, 0, 'Closing a resized review never signs');
  await page.setViewportSize({ width: 1440, height: 1040 });
  await page.locator('.live-trade-column').getByLabel('Trade amount', { exact: true }).waitFor();
  assert.equal(await ticket().getByLabel('Trade amount', { exact: true }).inputValue(), '1.000001');
  report.checks.push('Desktop review → mobile resize → close restores focus to the visible Trade trigger without losing input or signing');


  for (const outcome of ['failure', 'unsupported'] as const) {
    await quote('1'); fixture.nextSimulationOutcome = outcome;
    await ticket().getByRole('button', { name: 'Review transaction', exact: true }).click();
    await page.getByRole('heading', { name: 'Simulation needs attention', exact: true }).waitFor();
    assert(await page.getByRole('dialog').getByRole('button', { name: 'Confirm in Adena', exact: true }).isDisabled());
    assert.equal(fixture.walletCalls.length, 0, 'Failed or unsupported simulation must never dispatch a wallet request');
    await button('Run simulation again').click();
    await page.getByRole('heading', { name: 'Simulation passed', exact: true }).waitFor();
    await page.getByRole('dialog').getByRole('button', { name: 'Close dialog', exact: true }).click();
  }
  report.checks.push('Failed and unavailable native simulations block signing; retry recomputes the review without broadcasting');

  // Changing a review input invalidates the asynchronous quote.
  await quote('40');
  await ticket().getByLabel('Trade amount', { exact: true }).fill('41');
  await page.getByRole('region', { name: 'Estimated route', exact: true }).waitFor({ state: 'hidden' });
  assert.equal(await ticket().getByRole('button', { name: 'Review transaction', exact: true }).count(), 0);
  await quote('40'); await review();
  assert.equal(await page.getByRole('dialog').getByText('Disabled on chain', { exact: true }).count(), 1);
  assert.equal(await page.getByRole('region', { name: 'Executed route', exact: true }).count(), 0);
  await screenshot('02-live-buy-review.png');
  await page.getByRole('heading', { name: 'Simulation passed', exact: true }).scrollIntoViewIfNeeded();
  await screenshot('13-live-native-simulation.png');
  await confirm(); await confirmed();
  assert.equal(fixture.walletCalls.length, 1);
  assert.equal(fixture.walletCalls[0]!.messages[0]!.value.args[6], 'false');
  assert.equal(fixture.walletCalls[0]!.messages[0]!.value.send, '40000000ugnot');
  assert.equal(fixture.walletCalls[0]!.messages[0]!.value.max_deposit, '10000ugnot');
  const simulated = fixture.simulationCalls.at(-1)!;
  assert.deepEqual(simulated.messages, fixture.walletCalls[0]!.messages);
  assert.equal(simulated.memo, fixture.walletCalls[0]!.memo);
  assert.equal(simulated.fee.gasWantedRaw, String(fixture.walletCalls[0]!.gasWanted));
  assert.equal(simulated.fee.gasFeeRaw, String(fixture.walletCalls[0]!.gasFee));
  assert.equal(fixture.assets().yes, 100_000_000n);
  await page.getByRole('region', { name: 'Executed route', exact: true }).waitFor();
  report.checks.push('Adena request carries exact native input, storage cap, and false mint policy; confirmed view consumes an execution receipt');
  report.checks.push('Changing an input invalidates the previously displayed quote');
  report.checks.push('Native simulation binds the exact wallet calls, memo, fee, gas and storage caps; the same request is simulated again before dispatch');
  await page.locator('.live-market-section > summary').filter({ hasText: 'Position performance' }).click();
  await positionMetric('Remaining share cost').filter({ hasText: '40 GNOT' }).waitFor();
  await page.getByRole('heading', { name: 'Position performance', exact: true }).first().scrollIntoViewIfNeeded();
  await screenshot('10-live-known-cost-basis.png');
  report.checks.push('Indexed complete acquisition history displays exact cost basis and separately labeled fees');

  // The fixture returns a few unmerged shares on both outcomes.
  await ticket().getByRole('button', { name: 'Sell', exact: true }).click();
  await quote('40'); await review(); await confirm(); await confirmed();
  assert.equal(fixture.walletCalls.length, 2);
  assert.equal(fixture.assets().yes, 60_000_003n);
  assert.equal(fixture.assets().no, 7n);
  await screenshot('03-live-partial-sale-receipt.png');

  await page.goto(`${origin}/app/live/portfolio/`); await ready();
  await positionMetric('YES in wallet').filter({ hasText: '60.000003' }).waitFor();
  const readsBefore = fixture.reads.filter(read => read.query?.includes('FrontendPositionJSON')).length;
  // A practice ledger cannot supply a live balance, even when present on reload.
  await page.evaluate(() => localStorage.setItem('gaze.practice.v1', JSON.stringify({ account: { cash: 999999999, positions: [] } })));
  await page.reload(); await ready();
  await positionMetric('YES in wallet').filter({ hasText: '60.000003' }).waitFor();
  assert.equal(await positionMetric('NO in wallet').innerText(), '0.000007');
  assert(fixture.reads.filter(read => read.query?.includes('FrontendPositionJSON')).length > readsBefore);
  assert.equal(fixture.walletCalls.length, 2, 'Reload must not create another signing request');
  await screenshot('04-live-reloaded-portfolio.png');
  await page.locator('.live-portfolio-performance > summary').first().click();
  await page.getByText('opposite sale remainder cost allocation unknown', { exact: true }).waitFor();
  report.checks.push('Buy → partial sale → reload reconstructs exact 60.000003 YES and 0.000007 NO from RPC, ignoring practice storage');
  report.checks.push('Ambiguous opposite-side sale residuals display unknown basis instead of fabricated profit');

  // Portfolio Sell links select a side and open one mobile sheet, but must not
  // quote, simulate, or submit a transaction merely because a URL contains intent.
  const quoteReadCount = () => fixture.reads.filter(read => read.query?.includes('.Quote')).length;
  const beforeIntent = { quotes: quoteReadCount(), simulations: fixture.simulationCalls.length, wallet: fixture.walletCalls.length, included: fixture.transactions.size };
  await page.setViewportSize({ width: 390, height: 844 });
  for (const outcome of ['no', 'yes'] as const) {
    await page.goto(`${origin}/app/live/market/?id=${LIVE_MARKET}&action=sell&outcome=${outcome}`); await ready();
    await page.getByRole('dialog', { name: 'Live trade ticket', exact: true }).waitFor();
    await ticket().getByLabel('Trade amount', { exact: true }).waitFor();
    assert.equal(await page.locator('dialog[open]').count(), 1, 'A Sell deep link opens exactly one sheet');
    assert.equal(await page.getByLabel('Trade amount', { exact: true }).count(), 1, 'A Sell deep link mounts one order ticket');
    assert.equal(await ticket().getByRole('button', { name: 'Sell', exact: true }).getAttribute('aria-pressed'), 'true');
    assert.equal(await ticket().getByRole('button', { name: outcome.toUpperCase(), exact: true }).getAttribute('aria-pressed'), 'true');
    assert.equal(await ticket().getByRole('button', { name: outcome === 'no' ? 'YES' : 'NO', exact: true }).getAttribute('aria-pressed'), 'false');
    assert.equal(await ticket().getByRole('button', { name: 'Trade', exact: true }).getAttribute('aria-pressed'), 'true');
    assert.equal(await ticket().getByLabel('Trade amount', { exact: true }).inputValue(), '');
    assert(await ticket().getByRole('button', { name: 'Get quote', exact: true }).isDisabled());
    assert.deepEqual({ quotes: quoteReadCount(), simulations: fixture.simulationCalls.length, wallet: fixture.walletCalls.length, included: fixture.transactions.size }, beforeIntent, 'URL intent must not trigger a quote or transaction');
  }
  report.checks.push('Mobile Sell NO and Sell YES deep links open one correctly selected sheet without quoting, simulating, or dispatching a wallet transaction');

  // Explicit complete-set exposure and the withdrawal/claim lock require consent.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${origin}/app/live/market/?id=${LIVE_MARKET}`); await ready();
  await openTicket();
  await ticket().getByRole('button', { name: 'Buy + vault', exact: true }).click();
  await quote('5'); await review();
  const dialog = page.getByRole('dialog');
  const confirmButton = dialog.getByRole('button', { name: 'Confirm in Adena', exact: true });
  assert(await confirmButton.isDisabled());
  await screenshot('05-live-mobile-buy-vault-review.png');
  await audit('Mobile Buy + vault review');
  await dialog.getByRole('checkbox', { name: /will also own NO shares in the vault/ }).check();
  assert(await confirmButton.isEnabled());
  await confirm(); await confirmed();
  assert.equal(fixture.walletCalls[2]!.messages[0]!.value.func, 'MintAndVaultWithDeadline');
  assert.equal(fixture.assets().vaultNo, 5_000_000n);
  assert.equal(fixture.assets().yes, 65_000_003n);
  await page.getByRole('tab', { name: 'Vault', exact: true }).click();
  await page.getByRole('tab', { name: 'Vault', exact: true }).scrollIntoViewIfNeeded();
  assert(await button('Claim proceeds and rewards').isDisabled());
  await screenshot('06-live-mobile-vault-position.png');
  report.checks.push('Buy + vault requires explicit opposite-side and cooldown consent; native mint credits the displayed wallet and vault assets');

  // Adena uses the same rejection response for explicit Cancel and popup close
  // after dispatch. The dApp must retain both until Activity resolves them.
  await openTicket();
  await ticket().getByRole('button', { name: 'Trade', exact: true }).click();
  await ticket().getByRole('button', { name: 'Buy', exact: true }).click();
  await quote('1'); await review();
  const beforeRejected = { ...fixture.assets() };
  fixture.nextWalletOutcome = 'reject';
  await confirm();
  await page.getByRole('heading', { name: 'Execution not yet verified', exact: true }).waitFor();
  assert.deepEqual(fixture.assets(), beforeRejected);
  assert.equal(fixture.walletCalls.length, 4);
  await page.goto(`${origin}/app/live/activity/`); await ready();
  await page.reload(); await ready();
  await page.getByText('If this request was not submitted', { exact: true }).click();
  assert(await button('Mark as not submitted').isDisabled());
  await page.getByRole('checkbox', { name: 'I checked Adena’s activity and confirm this request was not submitted.', exact: true }).check();
  await button('Mark as not submitted').click();
  await page.getByRole('heading', { name: 'Request marked not submitted', exact: true }).waitFor();
  assert.deepEqual(fixture.assets(), beforeRejected);
  assert.equal(fixture.walletCalls.length, 4, 'Acknowledging an unsubmitted request must not send a replacement');
  report.checks.push('A rejection response retains its request across reload; clearing it requires explicit wallet-inspection acknowledgment and never sends a replacement');

  await page.goto(`${origin}/app/live/market/?id=${LIVE_MARKET}`); await ready();
  await quote('1'); await review();
  fixture.nextWalletOutcome = 'lookup-unavailable';
  await confirm();
  await page.getByRole('heading', { name: 'Execution not yet verified', exact: true }).waitFor();
  assert.equal(fixture.walletCalls.length, 5);
  await page.goto(`${origin}/app/live/activity/`); await ready();
  await button('Check execution and refresh').waitFor();
  await page.reload(); await ready();
  await button('Check execution and refresh').waitFor();
  assert.equal(fixture.walletCalls.length, 5, 'An unknown transaction must not be rebroadcast on reload');
  fixture.unavailableHash = null;
  await button('Check execution and refresh').click(); await confirmed();
  assert.equal(fixture.walletCalls.length, 5, 'Recovery must only query the original hash');
  await screenshot('07-live-mobile-recovered-transaction.png');
  await audit('Mobile recovered activity');
  report.checks.push('Interrupted lookup stays unknown; reload and recovery query the original hash without another wallet request');

  // A successful wallet response can still lose the hash. The saved request must
  // survive reload and only match the transaction with its exact call and memo.
  await page.goto(`${origin}/app/live/market/?id=${LIVE_MARKET}`); await ready();
  await quote('1'); await review();
  fixture.nextWalletOutcome = 'hashless';
  await confirm();
  await page.getByRole('heading', { name: 'Execution not yet verified', exact: true }).waitFor();
  assert.equal(fixture.walletCalls.length, 6);
  const hashlessHash = [...fixture.transactions.keys()].at(-1)!;
  const otherHash = [...fixture.transactions.keys()][0]!;
  await page.goto(`${origin}/app/live/activity/`); await ready();
  await page.reload(); await ready();
  await page.getByRole('heading', { name: 'Unresolved wallet requests', exact: true }).waitFor();
  assert.equal(fixture.walletCalls.length, 6, 'A hashless response must not be rebroadcast on reload');
  assert(await button('Verify supplied hash').isDisabled());
  await page.getByText('If this request was not submitted', { exact: true }).click();
  await page.setViewportSize({ width: 1440, height: 1040 });
  await screenshot('08-live-desktop-unresolved-request.png');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByLabel('Transaction hash from Adena', { exact: true }).fill(otherHash);
  await button('Verify supplied hash').click();
  await page.getByText('This transaction has a different signing-attempt memo. Check the hash in Adena.', { exact: true }).waitFor();
  await page.getByRole('heading', { name: 'Unresolved wallet requests', exact: true }).waitFor();
  await page.getByLabel('Transaction hash from Adena', { exact: true }).fill(hashlessHash);
  await button('Verify supplied hash').click(); await confirmed();
  assert.equal(fixture.walletCalls.length, 6, 'Manual hash recovery must never request another signature');
  assert.equal(await page.getByRole('heading', { name: 'Unresolved wallet requests', exact: true }).count(), 0);
  await screenshot('09-live-mobile-hashless-recovery.png');
  await audit('Mobile hashless request recovery');
  report.checks.push('Hashless signing attempts survive reload; a different same-account transaction is rejected; the matching hash verifies native bytes and memo without another signature');

  // The same popup rejection can arrive after successful submission. Retaining
  // this request is necessary even though an earlier identical response was unsent.
  await page.goto(`${origin}/app/live/market/?id=${LIVE_MARKET}`); await ready();
  await quote('1'); await review();
  fixture.nextWalletOutcome = 'closed-after-submit';
  await confirm();
  await page.getByRole('heading', { name: 'Execution not yet verified', exact: true }).waitFor();
  const closedHash = [...fixture.transactions.keys()].at(-1)!;
  await page.goto(`${origin}/app/live/activity/`); await ready();
  await page.reload(); await ready();
  await page.getByRole('heading', { name: 'Unresolved wallet requests', exact: true }).waitFor();
  await page.getByLabel('Transaction hash from Adena', { exact: true }).fill(closedHash);
  await button('Verify supplied hash').click(); await confirmed();
  assert.equal(fixture.walletCalls.length, 7);
  assert.equal(await page.getByRole('heading', { name: 'Unresolved wallet requests', exact: true }).count(), 0);
  report.checks.push('A popup-close rejection after accepted submission remains unresolved across reload and recovers by its exact hash without another signature');

  // Issue #19: the routed mint fallback is an explicit Trade policy. Enabled,
  // the same routed buy mints only the unfilled remainder into the opposite
  // vault; disabled, the exact previous route applies and nothing is minted.
  await page.setViewportSize({ width: 1440, height: 1040 });
  await page.goto(`${origin}/app/live/market/?id=${LIVE_MARKET}`); await ready();
  await ticket().getByLabel('Trade amount', { exact: true }).fill('40');
  await ticket().locator('.live-ticket-settings > summary').click();
  const fallbackToggle = ticket().getByRole('checkbox', { name: 'Allow mint-and-vault fallback for the remainder', exact: true });
  await fallbackToggle.check();
  await quote('40');
  const estimated = page.getByRole('region', { name: 'Estimated route', exact: true });
  await estimated.locator('.live-route-fork-vault').waitFor();
  assert.match(await estimated.locator('.live-route-fork-vault').innerText(), /NO/);
  assert.match(await estimated.locator('.live-route-fork-wallet').innerText(), /YES/);
  assert(await estimated.locator('.live-route-badge').isVisible(), 'The fork labels the vault position state');
  await screenshot('16-live-desktop-fallback-quote.png');
  await review();
  const fallbackDialog = page.getByRole('dialog');
  await fallbackDialog.getByText('Enabled for the unfilled remainder', { exact: true }).waitFor();
  const nativeDetails = JSON.parse(await fallbackDialog.locator('details pre').first().textContent() ?? '{}');
  assert.equal(nativeDetails.messages[0]!.value.func, 'BuyWithPolicy');
  assert.equal(nativeDetails.messages[0]!.value.args[6], 'true');
  const fallbackConfirm = fallbackDialog.getByRole('button', { name: 'Confirm in Adena', exact: true });
  assert(await fallbackConfirm.isDisabled(), 'Mint exposure requires the opposite-side consent');
  await fallbackDialog.getByRole('checkbox', { name: /will also own NO shares in the vault/ }).check();
  assert(await fallbackConfirm.isEnabled());
  await screenshot('17-live-desktop-fallback-review.png');
  await audit('Desktop fallback review');
  await fallbackDialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  assert.equal(fixture.walletCalls.length, 7, 'Reviewing the fallback policy must never sign');
  await fallbackToggle.uncheck();
  await quote('40');
  await estimated.locator('.live-route-fork-vault').waitFor({ state: 'hidden' });
  assert.equal(await estimated.getByText('Complete-set mint', { exact: true }).count(), 0, 'A disabled fallback quotes no mint venue');
  report.checks.push('The routed mint fallback is an explicit toggle: disabled by default, re-quoted when enabled, consent-gated in review, and the signed request carries the exact policy without dispatching');

  await page.goto(`${origin}/app/live/portfolio/`); await ready();
  await positionMetric('YES in wallet').filter({ hasText: '72.500003' }).waitFor();
  await noOverflow('Mobile portfolio');
  await audit('Mobile live portfolio');

  // Another actor sells part of this fixture account's vault inventory and
  // funded incentives accrue. These are explicit test data, not native proof.
  fixture.assets().vaultNo = 4_000_000n; fixture.vaultProceeds = 400_000n; fixture.vaultRewards = 100_000n;
  fixture.makerPageSize = 1;
  fixture.makerPositions = [4000, 4100].map((priceBps, index) => ({ marketId: LIVE_MARKET, poolId: `fixture-maker-${index}`, isYes: true, isBid: false,
    priceBps, unitsRaw: '1000000', remainingRaw: '1000000', claimableRaw: '0' }));
  await page.goto(`${origin}/app/live/market/?id=${LIVE_MARKET}`); await ready();
  await page.getByRole('tab', { name: 'Vault', exact: true }).click();
  await positionMetric('Sale proceeds').filter({ hasText: '0.4 GNOT' }).waitFor();
  await positionMetric('Funded rewards').filter({ hasText: '0.1 GNOT' }).waitFor();
  await page.getByRole('table', { name: 'Vault accounting by outcome', exact: true }).waitFor();
  assert(await button('Claim proceeds and rewards').isDisabled(), 'Attribution does not bypass the existing cooldown');
  fixture.lpBalance = 1_000_000_000n;
  await page.getByRole('tab', { name: 'Liquidity', exact: true }).click();
  await positionMetric('LP tokens').filter({ hasText: '1000' }).waitFor();
  await positionMetric('Pool YES share').filter({ hasText: '600' }).waitFor();
  await page.getByLabel('Add liquidity · GNOT').fill('10');
  await page.getByText(/Returned to wallet: 0 YES \+ 3\.333334 NO/).waitFor();
  await page.getByLabel('Remove liquidity · LP tokens').fill('100');
  await page.getByText(/You receive about 40 GNOT; 20 YES \+ 0 NO return/).waitFor();
  fixture.lpBalance = 0n;
  report.checks.push('The Liquidity tab reads the LP balance through pamm and shares and previews add/remove amounts client-side');
  await page.setViewportSize({ width: 1440, height: 1040 });
  await page.getByRole('tab', { name: 'Vault', exact: true }).scrollIntoViewIfNeeded();
  await screenshot('11-live-vault-proceeds-and-rewards.png');
  await page.getByRole('tab', { name: 'Limit positions', exact: true }).click();
  await button('Load the next maker positions').waitFor();
  const firstMakerHeight = fixture.height;
  fixture.height += 1n;
  await button('Load the next maker positions').click();
  await page.getByText(/All account pages have been checked/).waitFor();
  await page.getByText(`Maker positions observed across blocks ${firstMakerHeight}–${fixture.height}.`, { exact: false }).waitFor();
  assert.equal(await page.getByText('YES ask', { exact: true }).count(), 2);
  assert(fixture.reads.filter(read => read.query?.includes('FrontendBookPositionsJSON')).every(read => read.height === '0'));
  report.checks.push('Maker pagination loads every current-state cursor page and exposes a changing observed block range; vault categories remain separate under one cooldown-aware claim');
  await page.goto(`${origin}/app/live/activity/`); await ready();
  await page.getByRole('heading', { name: 'Account history', exact: true }).scrollIntoViewIfNeeded();
  await page.locator('.live-history-row').first().waitFor();
  assert.equal(await page.locator('.live-history-row').count(), fixture.transactions.size);
  await screenshot('12-live-indexed-account-history.png');
  await audit('Desktop indexed account history');
  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflow('Mobile indexed account history');
  await audit('Mobile indexed account history');
  report.checks.push('Activity shows included native history and exact fees alongside browser-local pending recovery');

  // Portfolio refresh must re-read the wallet balance too, not only positions.
  await page.setViewportSize({ width: 1440, height: 1040 });
  await page.goto(`${origin}/app/live/portfolio/`); await ready();
  const walletValue = page.locator('.live-portfolio-overview > div').filter({ has: page.getByText('Wallet balance', { exact: true }) }).locator('dd');
  await walletValue.waitFor();
  const stale = await walletValue.evaluate(el => el.childNodes[0]?.textContent ?? '');
  const nextRaw = BigInt(Math.round(Number(stale) * 1e6)) + 250_000_000n;
  const whole = nextRaw / 1_000_000n, fraction = (nextRaw % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
  const expected = `${whole}${fraction ? `.${fraction}` : ''}`;
  fixture.assets().balance += 250_000_000n;
  await page.getByRole('button', { name: 'Refresh balances' }).click();
  await page.waitForFunction((wanted) => {
    const divs = Array.from(document.querySelectorAll('.live-portfolio-overview > div'));
    return divs.find(el => el.querySelector('dt')?.textContent === 'Wallet balance')?.querySelector('dd')?.childNodes[0]?.textContent === wanted;
  }, expected, { timeout: 15_000 });
  report.checks.push('Refresh balances re-reads the wallet along with positions, updating the estimated portfolio value after out-of-band funds');
  // A configured realm path alone must not enable the new ticket or trigger order reads.
  assert(!fixture.reads.some(read => read.query?.includes('.FrontendOrdersJSON(')));
  const marketUrl = `${origin}/app/live/market/?id=${LIVE_MARKET}`;
  await page.goto(marketUrl); await ready();
  await ticket().getByLabel('Order type').selectOption('limit');
  assert.equal(await button('Individual').count(), 0);
  fixture.unified = true;
  fixture.registered = false;
  await page.reload(); await ready();
  await ticket().getByLabel('Order type').selectOption('limit');
  await ticket().getByText(/not registered for individual orders/).waitFor();
  assert.equal(await button('Individual').count(), 0);
  fixture.registered = true;
  await page.reload(); await ready();
  await page.getByLabel('YES combined book').getByText('Individual').waitFor();
  await quote('10');
  await ticket().getByText('Book fills in price order (2)').click();
  assert.deepEqual(await ticket().locator('.live-fill-list li strong').allTextContents(), ['Pooled · 5 YES for 2 GNOT', 'Individual · 5 YES for 2 GNOT']);
  await review(); await confirm(); await confirmed();
  assert.equal(fixture.walletCalls.at(-1)!.messages[0]!.value.func, 'BuyUnified');
  const executed = page.getByRole('region', { name: 'Executed route' });
  await executed.getByText('Book fills in price order (2)').click();
  await executed.getByText('d'.repeat(64)).waitFor();
  await executed.scrollIntoViewIfNeeded();
  await screenshot('13-unified-receipt.png');
  await page.reload(); await ready();
  await ticket().getByRole('button', { name: 'Sell', exact: true }).click();
  await quote('10'); await review(); await confirm(); await confirmed();
  assert.equal(fixture.walletCalls.at(-1)!.messages[0]!.value.func, 'SellUnified');
  await executed.getByText('Individual orders', { exact: true }).waitFor();
  await executed.getByText('Unmerged shares returned').waitFor();
  await page.reload(); await ready();
  const inspectReview = async (name: string, func: string, send: string) => {
    await button(name).click();
    await page.getByRole('heading', { name: 'Simulation passed', exact: true }).waitFor();
    const call = fixture.simulationCalls.at(-1)!.messages[0]!.value;
    assert.equal(call.func, func);
    assert.equal(call.send, send);
    await page.getByRole('dialog').getByRole('button', { name: 'Close dialog', exact: true }).click();
    return call;
  };
  await ticket().getByLabel('Order type').selectOption('limit');
  await button('Provide liquidity').click();
  await ticket().getByLabel('Trade amount').fill('2');
  await inspectReview('Review pooled liquidity', 'CreateBidPool', '2000000ugnot');
  await button('Individual').click();
  await ticket().getByLabel('YES shares').fill('10');
  await ticket().getByLabel('Limit price · GNOT/share').fill('0.4');
  await ticket().getByLabel('Expiry · local time').fill('2020-01-01T00:00');
  await button('Review limit order').click();
  await ticket().getByText(/Choose a future expiry/).waitFor();
  await ticket().getByLabel('Expiry · local time').fill('');
  const bid = await inspectReview('Review limit order', 'MakeOrder', '4000000ugnot');
  assert.deepEqual(bid.args.slice(0, 5), [LIVE_MARKET, 'true', 'true', '10000000', '4000000']);
  assert.equal(bid.pkg_path, manifest.realms.pmrouter);
  await ticket().getByRole('button', { name: 'Sell', exact: true }).click();
  await ticket().getByLabel('YES shares').fill('1.000001');
  await ticket().getByLabel('Limit price · GNOT/share').fill('0.4');
  await ticket().getByLabel('Allow partial fills').uncheck();
  const ask = await inspectReview('Review limit order', 'MakeOrder', '');
  assert.deepEqual(ask.args.slice(0, 5), [LIVE_MARKET, 'true', 'false', '1000001', '400001']);
  assert.equal(ask.args[6], 'false');
  await page.setViewportSize({ width: 390, height: 844 }); await openTicket();
  await screenshot('14-individual-ticket-mobile.png');
  await audit('Individual ticket on mobile');
  await page.goto(`${origin}/app/live/portfolio/`); await ready();
  await button('Open orders').click();
  await button('Cancel order').waitFor();
  await page.getByText('Edit order', { exact: true }).click();
  // An edit opens at the order's per-share price, so changing the size alone keeps the limit and shows no warning.
  const editPrice = page.getByLabel('Limit price · GNOT/share');
  assert.equal(await editPrice.inputValue(), '0.4');
  assert.equal(await page.getByLabel('YES shares').inputValue(), '8');
  await page.getByLabel('YES shares').fill('10');
  assert.equal(await page.getByText(/changes the limit price/).count(), 0);
  await editPrice.fill('0.5');
  await page.getByText(/changes the limit price from ≈ 0.400000 GNOT \/ share to ≈ 0.500000 GNOT \/ share/).waitFor();
  await editPrice.fill('0.4');
  await screenshot('15-order-replacement-mobile.png');
  await audit('Individual orders on mobile');
  await page.setViewportSize({ width: 1440, height: 1040 });
  const replacement = await inspectReview('Review replacement', 'ReplaceOrder', '800000ugnot');
  assert.equal(replacement.args[5], '3200000', 'Bind the reviewed escrow before replacement');
  assert(BigInt(replacement.args[3]!) < fixture.now + 7200n, 'A price edit should not silently extend the one-hour expiry to market close');
  await inspectReview('Cancel order', 'CancelOrder', '');
  await inspectReview('Claim order fills', 'ClaimProceeds', '');
  const expired = await inspectReview('Reclaim expired escrow', 'CancelOrder', '');
  assert.equal(expired.args[0], 'e'.repeat(64));
  report.checks.push('Legacy and unregistered gating, unified execution receipt, pooled and individual placement reviews, expiry, replacement delta, cancellation and claims');
  await checkNetworkSwitching();
  assert.deepEqual(errors, [], 'Browser errors');
  assert.deepEqual(fixture.errors, [], 'Unrecognized fixture queries');
  assert.deepEqual(report.violations, [], 'Automated WCAG A/AA violations');
  report.checks.push('No uncaught browser errors or horizontal overflow at 1440px and 390px');
  console.log(JSON.stringify({ status: 'passed', ...report, output }));
} catch (error) {
  report.failure = error instanceof Error ? error.stack : String(error);
  await page.screenshot({ path: path.join(output, 'failure.png'), fullPage: true }).catch(() => undefined);
  await fs.writeFile(path.join(output, 'failure-body.txt'), await page.locator('body').innerText().catch(() => 'unavailable'));
  console.error(report.failure); process.exitCode = 1;
} finally {
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ ...report, browserErrors: errors, queryErrors: fixture.errors, walletRequests: fixture.walletCalls, finalAssets: fixture.assets(), reads: fixture.reads }, (_, value) => typeof value === 'bigint' ? value.toString() : value, 2));
  console.log(`Browser integration report: ${path.join(output, 'report.json')}`);
  await browser.close();
  await new Promise<void>(resolve => server.close(() => resolve()));
}
