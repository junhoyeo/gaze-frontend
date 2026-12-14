# Practice and Live UI unification

This follow-up to the December 14, 2026 Live integration addresses the visual and interaction differences identified at frontend commit `fab0b2979591da97145266c2a136dbd58ea5ddfc`.

Practice and Live now share the application shell, trade-card controls, chart renderer and dialog surface. Their balances, quotes and execution remain owned by their respective providers. Live continues to read and verify native Gno state.

## User-visible changes

| Area | Implemented behavior |
| --- | --- |
| Navigation | The same logo, primary navigation, search, menu and fixed Practice/Live switch. Switching from Portfolio preserves that page type. Live adds network and wallet status. |
| Market detail | Practice's page width, two-column grid, title scale and 380 px desktop order column. Status and close time remain visible; reserves, resolver and technical provenance move into disclosures. |
| Trading | Shared Buy/Sell controls, YES/NO colors, textured card, amount field and quick increments. Live retains Market/Limit, exact amounts, recipient, route selection and pre-signing review. |
| Mobile | The market and chart come first. A fixed Trade button opens a bottom sheet at widths up to 940 px. One mounted ticket preserves input, selected side and quote across closing, reopening and resizing. |
| Charts | Shared legend, axes, range controls, tooltips and keyboard interaction. Live uses committed step observations, leaves missing history as gaps and avoids interpolating trades. |
| Portfolio | Four summary metrics and compact position rows, with Sell YES/NO links and expandable management. Open orders and history remain accessible without showing all technical panels initially. |
| Directory | Shared market cards, headings, search and sort controls. Live search/filtering explicitly covers loaded markets and supports bounded pagination. |

The design uses neutral market artwork when real metadata is unavailable. It does not create sample Live categories, volume, price history or profit to fill the layout.

### Measured layout

These measurements come from the built application, at 1440 × 1040 desktop and 390 × 844 mobile. The test market and its timestamps are fixtures.

| Measurement | Practice | Previous Live | Updated Live |
| --- | ---: | ---: | ---: |
| Desktop header, including secondary row | 122 px | 79 px | 122 px |
| Desktop order column | 380 px | 499.2 px | 380 px |
| Desktop market title | 28.8 px | 40 px | 28.8 px |
| Mobile chart top, from viewport top | 266.2 px | 1,173.6 px | 314.2 px |
| Mobile chart plot height | 229 px | Separate renderer | 229 px |

Live's remaining vertical difference before the mobile chart is its visible trading status and close time. The order form no longer precedes the chart.

## Shared implementation

- `src/app/AppHeader.tsx` and `src/app/styles/shell.css`: common header, mode switch and footer.
- `src/app/TradeCard.tsx`: common card, direction tabs, outcome selector and quick-amount controls. Practice and Live provide their own behavior.
- `src/app/ProbabilityChart.tsx` and `src/app/probability-chart.ts`: shared chart presentation and pure geometry. Practice's `PriceChart` is an adapter; Live supplies observed history.
- `src/app/DialogFrame.tsx`: shared native dialog and visible focus return.
- `src/live/ui/TradeSurface.tsx`: one stable portal host moved between the desktop column and mobile sheet, avoiding a second trade state or duplicate ticket.
- `src/live/data/portfolio-value.ts`: pure exact display valuation, independently tested without React or CSS.

## Execution and accounting behavior

Ordinary Trade still sends the explicit on-chain mint opt-out. Buy + vault still displays wallet shares, opposite-side vault ownership and cooldown consent before signing. Estimated route and Executed route remain separate, and native simulation, signing, inclusion, receipt validation and refresh retain their existing lifecycle.

Quick amount increments use raw `bigint` arithmetic. Sell links initialize the form without quoting, simulating or dispatching a transaction. A trade intent cannot rewrite an open review. Moving or closing the mobile sheet retains the same form instance; closing a resized review returns focus to a visible control.

Portfolio value is an estimate of current assets. It includes wallet and vault outcome shares, remaining asks, acquired bid shares, remaining bid collateral and claimable collateral exactly once. It uses current AMM spot or gross winning redemption after resolution, without subtracting an invented cost basis or future fee. The UI labels execution impact and future fees as excluded. Incomplete market discovery, missing required prices or truncated maker previews leave the total unavailable. Cooldown-locked assets remain part of value without becoming withdrawable.

History still distinguishes observed pool spot from a trade's average acquisition price. Range controls operate over loaded observations. Missing history remains visible as missing coverage.

## Validation

| Gate | Result |
| --- | --- |
| Full Bun suite | 168 passed, 0 failed; 1,329 assertions across 12 files. |
| Chart geometry regressions | 7 tests: missing values, step interpolation, incomplete coverage, endpoint gaps and single observations. |
| Portfolio value regressions | 9 tests: custody/escrow aggregation, both settlements, unknown values, locked assets, amounts above 2^53 and raw-unit rounding. |
| Astro check | 94 files; 0 errors, 0 warnings, 36 informational hints. |
| Production build | 37 pages. |
| Live built-UI browser regression | 29 checks; 15 screenshots; 9 automated WCAG A/AA audits with 0 violations; no browser or unexpected query errors. |
| Practice browser regression | Existing buy, limit/cancel, mobile partial-sale and focus checks pass; 6 automated WCAG A/AA audits with 0 violations. |
| Visual comparison | 11 current screenshots: both modes' desktop market/directory/portfolio, both mobile markets/tickets, and Live first visit. |
| Responsive checks | No horizontal overflow; chart-first layout at 820 and 390 px; one ticket and preserved input/quote across mobile close/reopen and desktop resize. |

The added Live browser scenarios check exact `0.000001 + 1 = 1.000001` input, desktop-review-to-mobile focus return, and both Sell NO and Sell YES deep links without wallet activity. Existing simulation failure/retry, native-envelope, buy/sell/reload, vault consent, maker pagination, historical accounting and unresolved-submission recovery scenarios continue to pass.

Run the unit suite, type check and build with:

```sh
bun test
bun run check
bun run build
bun run test:live:browser
```

For Practice browser regression, serve the static build and run `bun run test:browser -- http://localhost:4321`. Both browser runners honor optional `CHROMIUM_PATH` and `CHROMIUM_ARGS`; the default uses Playwright's installed browser.

The compact [UI validation evidence](./evidence/ui-unification-2026-12-14.json) records checks, measurements and compiled-asset hashes. Screenshots use the real built frontend with isolated test wallet/RPC/history responses. They establish rendered UI and integration behavior, not actual Adena extension signing or new Gno execution.

## Release boundary

This follow-up changes frontend presentation and adds regression coverage. The existing [Live validation record](./LIVE-VALIDATION.md) retains native execution evidence and outstanding release gates. Real Adena signing, elapsed vault qualification/cooldown acceptance, hosted Actions execution and public Onyx acceptance remain separate requirements.
