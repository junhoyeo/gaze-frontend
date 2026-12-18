# gazeprotocol.org

![cover](https://gazeprotocol.org/gaze-og-image.png)

Gaze is a prediction market protocol on Gno.land. This repository contains the [Gaze website](https://gazeprotocol.org/), the trading interface, and the [research blog](https://gazeprotocol.org/blog/).

For the on-chain code, see [junhoyeo/gaze](https://github.com/junhoyeo/gaze), which contains the Gno libraries and realms.

## Mainnet deployment (`gnoland-1`)

Mainnet deployment link: [https://gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/v3/markets](https://gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/v3/markets)

Mainnet realm or package path: `gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/v3/markets`

Submitted on gnoland-1 at [block 2,359,046](https://rpc.gno.land/tx?hash=0x1a4db0faccc7efb73cc98d1e9cf331e83a3994a59858f709e663a991ef9b921b&prove=false).

### Final submission update · Dec 18

We merged [unified order execution](https://github.com/junhoyeo/gaze/pull/7). The new router compares prices across shared liquidity pools and individual limit orders, then can fill a single trade from both. Traders can also [place, replace, and cancel their own limit orders](https://github.com/junhoyeo/gazeprotocol-frontend/pull/31). The new [Gnoweb interface](https://github.com/junhoyeo/gaze/pull/6) adds market and portfolio views and lets users review transactions before signing with Adena.

## Website

- [Live (Mainnet)](https://gazeprotocol.org/app/live/markets/?network=mainnet) uses the [v3 deployment](public/deployments/mainnet.json) on `gnoland-1` with real GNOT.
- [Live (Onyx testnet)](https://gazeprotocol.org/app/live/markets/?network=onyx) uses the [v2 deployment](public/deployments/onyx.json) on `onyx-1` with testnet GNOT.
- [Practice](https://gazeprotocol.org/app/) uses a simulated balance in your browser. Practice orders never reach the network.

It is a static site built with [Astro](https://astro.build). Blog pages ship no client-side JavaScript. The landing page uses small scripts for the glass cards, proof selector, accordion and header.

## Commands

Use bun for everything.

```sh
bun install        # install dependencies
bun run dev --background # start the managed dev server at http://localhost:4321
bun run build      # build the static site into dist/
bun run preview    # serve the built site locally
bun run check      # type-check with astro check
bun test           # unit tests for the catalog, charts and trading logic
bun run test:live   # exact amounts, wallet/RPC, simulation, history and receipts
```

## Practice markets

`/app/` opens the featured market. Browse the examples at `/app/markets/`, save markets to `/app/watchlist/`, and manage positions and open orders at `/app/portfolio/`. The app uses a React island. The landing page and research articles do not load React.

Prices, charts, volume and order books are examples fixed at the `asOf` timestamp in `src/app/market.ts`. There is no wallet, live data or network settlement. `src/app/trading.ts` simulates orders in whole shares, using integer hundredths of a practice GNOT. One winning share represents 1 GNOT. Each quote starts with the same example depth. A limit can fill in part. The remainder reserves cash or shares until canceled. Portfolio values use the best bid, not the proceeds from selling an entire position.

Each browser starts with 1,000 practice GNOT. `localStorage` holds the practice account and watchlist under `gaze.practice.v1`. Resetting the practice account from the header clears positions, open orders and trade history but keeps the watchlist. Clearing site data removes both. If the browser cannot store data, the app warns that changes will be lost on navigation.

To check the built app, run `bun run build` and `bun run preview`, then run the following in a second terminal:

```sh
bunx --no-install playwright install chromium  # once per browser version
bun run test:browser http://localhost:4321
bun tests/landing-browser.ts http://localhost:4321     # use the preview URL
```

The browser test uses a fresh profile to check the ticket, an order book side change, cancellation, a mobile sale and automated accessibility rules. Photo attribution is in `public/markets/credits.txt`.

## Live markets

`/app/live/markets/` reads the Onyx testnet by default. Browsing does not require a wallet. After you choose **Connect Adena**, Live can refresh that connection in the same tab for the verified deployment. `/app/live/market/?id=<market-id>` handles runtime market IDs; `/app/live/portfolio/` reads both outcome balances, vault inventory, cursor-paginated maker positions and claims. `/app/live/activity/` checks pending transaction hashes after a reload and shows indexed on-chain account history when its service is configured.

The Live app does not import the practice matching engine. Raw balances use `bigint`; native-call arguments use canonical decimal strings. A displayed share contains 1,000,000 raw units and has a gross winning redemption value of 1 GNOT. Wallet signing uses Adena’s browser provider with an explicit chain and RPC endpoint. Requests become confirmed only after successful node execution and a fresh state read.

Use the market mode menu to switch networks. Explicit network URLs take precedence over any saved custom deployment. Navigation preserves the network; switching starts a fresh view without carrying a market, quote or recipient to the other chain.

The mainnet client checks the submission block (2,359,046), the six required realm paths, creators and submission heights, and the unified router API before loading the market directory. While awaiting activation, it checks again every minute in a visible tab and on return. When the verified directory is empty, the app keeps checking for the first market. It never substitutes Onyx data for mainnet. Signing still requires the selected chain and RPC in Adena, transaction simulation and explicit approval.

To use another deployment, open **Wallet & network → Deployment settings** and enter a manifest URL or upload the generated JSON. Live saves a verified choice in this browser. **Use Onyx testnet** restores the public default. A build-time `PUBLIC_GAZE_DEPLOYMENT_URL` takes precedence on page load, including over saved choices. For a local build, copy the generated manifest to `public/deployments/local.json` and set `PUBLIC_GAZE_DEPLOYMENT_URL=/deployments/local.json`. The manifest must match the running node and the `gauge-live-v1` API. Signing requires an immutable block anchor. There is no default funded wallet or sample Live balance.

On the public Onyx v2 deployment, ordinary **Trade** calls `BuyWithPolicy` with `allowVaultMint=false`. **Buy + vault** explicitly splits a complete set and shows the selected wallet shares, opposite vault inventory and claim/withdrawal cooldown. Estimated routes come from one policy-aware quote; executed routes come from the verified transaction’s `TradeReceipt` event. Gas and storage caps are separate from route allocations.

On a deployment that advertises unified execution, **Market** compares individual orders with pooled liquidity before the vault and AMM fallback. Better posted prices go first. Pooled levels win ties; equal individual orders fill in arrival order. A quote can stop after eight fills across the two books, so review the route and the aggregate minimum output before signing.

Under **Limit**, choose **Individual** for a separate order ID, expiry and partial-fill policy, or **Provide liquidity** for a pooled position. In Portfolio, replacing an individual order creates a new ID and resets priority. Claim prior fills on the old ID. Expiry stops fills but does not return escrow; cancel to reclaim the unfilled amount.

These controls require the router's `FrontendVersionJSON` to advertise `unifiedExecution` with a `pmrouterPath` that matches `realms.pmrouter` in the manifest. The existing Onyx v2 manifest does not enable them. To try them locally, use a fresh [Gaze protocol](https://github.com/junhoyeo/gaze) node with the unified contracts and its generated `build/live/deployment.json`. No existing balances move between deployments.

Every signing review requires a successful native `.app/simulate` result. The app estimates gas, fee and storage within deployment ceilings, then reruns the exact request before opening Adena. A fresh account without an on-chain public key can explicitly verify it through a domain-bound off-chain Adena message. Simulation failure or unavailability blocks signing.

The optional [history service](docs/HISTORY.md) indexes committed blocks and bounded protocol events into SQLite. It supplies historical prices, included transactions, exact cost allocation and profit/loss; current spendable balances still come from RPC. Missing history or ambiguous allocation remains unavailable. Vault sale proceeds and funded rewards are separately accounted, with one combined claim action. Use the [read-only deployment preflight](docs/DEPLOYMENT-PREFLIGHT.md) before running the wallet acceptance flow on a new deployment.

```sh
bun run check
bun test
bun run build
bunx --no-install playwright install chromium
bun run test:live:browser
```

The browser regression injects a test wallet and RPC transport and verifies the real application flow. It does not constitute Adena-extension acceptance. The native protocol CLI round trip, browser regressions, real Adena round trip and Onyx release gate are tracked separately in [the Live implementation plan](docs/LIVE-INTEGRATION.md).

## Posts

Posts live in `src/content/posts/` as Markdown files. The file name is the URL slug, so `src/content/posts/<slug>.md` is published at `/blog/<slug>/`. The blog index at `/blog/` lists posts newest first, and the RSS feed is at `/blog/rss.xml`. Links between posts use the `/blog/<slug>/` form.

Each post starts with this frontmatter:

```yaml
---
title: "Post title"
description: "One or two sentences for the index, the RSS feed and the meta description."
pubDate: 2026-12-11
order: 1 # optional; orders posts that share a date, lower first
---
```

Math uses KaTeX through remark-math and rehype-katex: `$...$` inline and `$$...$$` for display. The KaTeX stylesheet and fonts are bundled with the site, so no CDN is involved. Diagrams, if any, go in as plain SVG or as ASCII in code blocks.

## Landing page

The hero in `src/pages/index.astro` keeps the Figma glass cards and cube artwork. The cards scroll to the oracle, economic primitives and app sections in `src/components/Protocol.astro`. The header links directly to Onyx Live, and the Practice preview links to the simulated market. Research shows the six most recent posts.

The oracle comparison replays the two outcomes in [Which block decides the market?](src/content/posts/which-block-decides-the-market.md). It uses recorded examples and does not query a chain. See [landing artwork](scripts/landing/README.md) for the Blender generators and screenshot settings.

- Font: Goldman Regular from google/fonts, self-hosted as WOFF2 in `public/fonts/goldman/` with its SIL Open Font License (`OFL.txt`).
- Artwork: `public/landing/` holds the wordmark SVG and the cubes image as PNG and as a smaller AVIF.
- Glass cards: `src/components/Glass.astro` and `src/lib/figma-glass.ts` port [Holybasil/figma-glass-effect](https://github.com/Holybasil/figma-glass-effect). That repository has no license, so both files keep the author attribution in their header comment. Chromium runs the glass SVG filter as a `backdrop-filter`. Safari and Firefox drop SVG filters in `backdrop-filter`, so there the same filter runs as a `filter` on a copy of the backdrop.

## Old URLs

The blog used to live at the root of the site. `vercel.json` redirects `/posts/<slug>`, `/about` and `/rss.xml`, with or without a trailing slash, to the same pages under `/blog` with a 308. `bun run preview` does not apply these redirects; only Vercel does.

## Layout

- `src/content/posts/`: the posts
- `src/content.config.ts`: the post schema
- `src/pages/index.astro`: the landing page
- `src/pages/app/` and `src/app/`: the market routes, trading logic, React components and app styles
- `src/pages/blog/`: the blog index, the about page, the post pages and the RSS feed
- `src/layouts/BlogLayout.astro`: the blog's page shell
- `src/styles/blog.css`: the blog's styles
- `src/styles/landing.css`: the landing page's styles
- `src/components/Glass.astro`, `src/lib/figma-glass.ts`: the glass effect
- `public/`: the font and the landing page artwork
- `vercel.json`: the redirects from the old blog URLs
- `astro.config.mjs`: the site URL and the Markdown and KaTeX setup

## Real Adena acceptance

The [desktop acceptance runner](tests/acceptance/README.md) uses the verified official Adena release, an isolated disposable profile, a pinned local node, and human wallet approvals. It records the buy → partial sale → reload flow and invokes independent CLI verification. This opt-in workflow is distinct from the injected-provider browser regression suite.

## Styling

The blog's styling is intentionally minimal until the brand pass. Blog pages use black text on white, inverted to white on black for `prefers-color-scheme: dark`, with system fonts and a single column. The only other color is the `#f4f4f4` code background. Only blog pages load `src/styles/blog.css`, so the brand pass can replace that one file without touching the landing page.

## License

AGPL-3.0-only, except for the third-party material listed in [LICENSING.md](LICENSING.md). The two glass-card files are not covered by that license, and their attribution comments do not give permission to reuse them. The Gaze protocol is developed in [junhoyeo/gaze](https://github.com/junhoyeo/gaze) under its own license. Every contributor, including the repository owner, signs the [Contributor License Agreement](CLA.md) once; see [CONTRIBUTING.md](CONTRIBUTING.md).
