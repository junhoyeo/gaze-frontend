# Real Adena local acceptance

This opt-in desktop workflow prepares the actual Live application, loads the **unmodified official Adena 1.24.0 release** into an isolated browser profile, and records the reference buy → partial sale → reload scenario. A person imports the disposable account, connects the wallet, and approves each transaction in Adena. The runner drives the Gaze forms and collects evidence; it never approves a wallet prompt, imports a key, or signs/broadcasts a transaction itself.

## Current validation status

The full browser workflow has **not completed in the authoring environment**. The official extension ZIP was downloaded and its published SHA-256 verified. Full Chrome for Testing 159.0.8154.6 was obtained and its version checked. Chrome then aborted before opening a page because the environment rejects local `AF_UNIX` IPC sockets (`Operation not permitted` in its process-singleton startup). A separate socket probe confirmed the restriction. No browser modification or platform workaround was used.

The new `--preflight` path reproduced that blocker after verifying the real pinned node's chain/ABI/anchor, the extension archive, and the hashes of all three Gno binaries. The read-only evidence collector also read a real market, position, and bank balance on Gno `9956370d367859acac54491ab8b6a57022ed8662`. The helper tests check transaction-byte hashes, receipt identity, exact returned shares, broadcast fingerprinting and the local-only boundary. Those checks do not establish a real extension signature or prove that every desktop UI step works.

The compact [environment record](./environment-2026-12-14.json) retains the artifact identities, exact startup blocker and successful non-browser checks.

## Requirements

- A desktop graphical session with full Playwright Chromium or Chrome for Testing, normal local IPC, and browser sandbox support. The headless-shell renderer is not an extension acceptance environment.
- Bun, Python 3.10+, Git, and the locked frontend dependencies.
- Clean committed checkouts of this frontend revision and the [companion protocol with the local devnet tooling](https://github.com/junhoyeo/gazeprotocol/pull/23).
- A fresh local node built, seeded, and source-verified by the protocol's `tools/live-devnet` tooling.
- The official release ZIP below. The runner verifies its digest before extracting it and checks its manifest name/version.

| Artifact | Pin |
| --- | --- |
| Adena version | `1.24.0` |
| Release source | [`1b6d371c9ee72d864e380438e2a6ae5daa5cc5c3`](https://github.com/onbloc/adena-wallet/tree/1b6d371c9ee72d864e380438e2a6ae5daa5cc5c3) |
| Release | [`adena-wallet/extension-v1.24.0`](https://github.com/onbloc/adena-wallet/releases/tag/adena-wallet/extension-v1.24.0) |
| ZIP SHA-256 | `ce31b12ac64ee19c4fad8abc8f039b3b9a1e80879dee12143a8c5ea4955d5fe8` |
| Fixture account | `g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5` |

This is the official GitHub release ZIP loaded unpacked. It does not claim verification of a separately distributed Chrome Web Store package.

## 1. Start the pinned devnet

In the protocol checkout:

```sh
bash tools/live-devnet/build.sh
python3 tools/live-devnet/check.py
python3 tools/live-devnet/run.py
```

Leave the node running. In a second terminal in that same checkout:

```sh
python3 tools/live-devnet/seed.py
```

Use a fresh node and omit `--round-trip` here; the browser is about to submit the reference trades. The seeder generates `build/live/deployment.json`, including the actual protocol/runtime revisions, an immutable anchor and the fixture market. It funds the documented public gnodev fixture account. Its seed phrase is public development material in `tools/live-devnet/seed.py`; import that account into this isolated Adena profile, never a real wallet seed.

The launcher requires a loopback RPC, chain ID `gaze-local`, an immutable block anchor and this public fixture account. The generated `realms` map must contain exactly `router`, `pamm`, `shares` and `orderbook`, each at `gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/<realm>`. Both trades require a `TradeReceipt` from the verified manifest's router. Onyx and arbitrary accounts are not supported.

Run `bun test tests/acceptance/evidence.test.ts` to check these boundaries without a browser. The pinned native captures use `gno.land/r/gauge/router`, which the tests pass explicitly when checking historical receipts. Neither that path nor `gno.land/r/gaze/router` is valid for a new run. Regenerate stale manifests with the current seeder.

## 2. Prepare the frontend and browser

In the frontend checkout:

```sh
bun install --frozen-lockfile
bun run build
bunx --no-install playwright install chromium
mkdir -p test-results
curl --fail --location \
  'https://github.com/onbloc/adena-wallet/releases/download/adena-wallet/extension-v1.24.0/adena-extension-v1.24.0.zip' \
  --output test-results/adena-extension-v1.24.0.zip
bun -e "import { chromium } from 'playwright'; console.log(chromium.executablePath())"
```

Use the printed full Chromium executable path for `--chrome`. A full Chrome for Testing executable also works as an explicit path; the runner records its actual version. Do not point it to a headless-shell binary or an existing personal browser profile.

## 3. Run the opt-in acceptance

Replace the paths below with the clean protocol checkout and the actual printed browser path. The node must remain running in the same network environment as the browser.

```sh
bun tests/acceptance/adena-local.ts \
  --manifest /absolute/path/to/gazeprotocol/build/live/deployment.json \
  --protocol /absolute/path/to/gazeprotocol \
  --toolchain /absolute/path/to/gazeprotocol/build/live/toolchain.json \
  --extension-zip /absolute/path/to/frontend/test-results/adena-extension-v1.24.0.zip \
  --chrome /absolute/path/to/chromium/chrome \
  --buy 10
```

Add `--preflight` to validate the local prerequisites without starting a browser or requesting a transaction. `--output` can select a new evidence directory. An existing output directory is rejected so two sessions cannot be mixed.

The full run rebuilds the frontend from its recorded clean Git revision, creates a local static server, and starts a new isolated profile. It loads the manifest through the application's normal file input. It never injects an Adena replacement, overrides RPC responses, writes an authoritative balance to browser storage, or calls the node's broadcast API.

Complete setup in the opened browser:

1. Import the public fixture account into Adena using its normal import flow. Choose a temporary local password; the runner never receives it.
2. In Live settings, add the local network, switch to it, and connect Adena. Approve the wallet's setup requests.
3. Return to the terminal and type `ready`. The runner independently checks the selected account, chain and RPC before proceeding.
4. If the funded account has never submitted a transaction, its public key may be absent from the node. The runner selects the app's explicit **Verify public key with Adena** action. Review and approve the off-chain identity message yourself; it binds this browser origin, account, deployment chain and a fresh nonce. It sends no transaction. The app verifies the returned signature and derived address before using that key for simulation.
5. Wait for **Simulation passed**, then review and approve the **10 GNOT YES buy** in Adena. The Gaze review must show automatic vault mint disabled and the proposed fee, gas and storage cap. Failed, unavailable or expired simulations block the transaction request.
6. Approve the second request to sell **half of the newly acquired YES shares**, after its own successful simulation. The runner derives that quantity from the actual buy receipt, including raw precision.

Do not send unrelated transactions while this scenario is recording. Preserve the reviewed native calls and the transaction-attempt memo. Adena may recalculate its gas fee and gas limit; the included transaction and independent verifier are the authority for actual chain charges.

The runner then reloads the market page, compares both displayed outcome balances with fresh chain reads, records direct `gnokey` share queries, and invokes the protocol's independent receipt verifier.

## 4. Evidence and pass criteria

The evidence directory contains the generated deployment identity, wallet/browser/runtime metadata, a frontend build log, review and confirmation screenshots, both UI exports, exact-hash native transaction responses, before/after/reloaded positions and bank queries, independent token queries, CLI transcripts, and verification results.

The report separates the evidence layers:

| Layer | Required observation |
| --- | --- |
| Release identity | Official ZIP digest and manifest version match. |
| Provider loading | The extension worker is present; its injected provider reports the expected public fixture account and local network. |
| Wallet provenance | The browser observes a broadcast from that exact extension's worker or approval page. The signed-byte hash must match each included transaction. |
| Execution | Exact transaction lookup succeeds; byte hashes, execution results and trusted router receipts match the action, account and market. |
| Reload | A new position query occurs after reload and both displayed balances agree with the chain. |
| Independent reconciliation | The separate Python verifier and direct `gnokey` balance queries agree on the remaining position and charges. |

Extension presence alone never sets `realWalletSigningVerified`. If the browser cannot attribute both broadcasts to the verified extension, the run preserves the valid execution evidence but exits as incomplete. Do not relabel it as full wallet acceptance.

Only share the evidence directory after inspection. The isolated profile and unpacked wallet live separately under ignored `test-results/adena-profiles/`; they can contain the disposable encrypted wallet and must not be committed or included in an evidence bundle. The runner never captures wallet onboarding pages or seed phrases.

## If a wallet request fails or its result is unknown

The runner stops on rejection, failed execution, an unknown result, or a timeout. It never automatically signs again. The isolated browser profile remains available so the transaction can be inspected in Adena and Live Activity. Resolve the original attempt or recover its exact hash before beginning a new run. Restarting a local node creates a new deployment and invalidates its earlier anchor; generate a new manifest rather than reusing one.

The manual extension steps are the outstanding acceptance work. Until a complete desktop run produces the evidence above, the implementation should retain its draft/release gate.
