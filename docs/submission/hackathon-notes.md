# Gnome Tavern: hackathon notes

> Historical research before deployment. For the verified 17-package Onyx release and current status, see the [submission checklist](checklist.md).

Read on 2026-12-15 from 16:15 to 16:30 UTC (2026-12-16, 01:15 to 01:30 KST), read-only and without logging in. KST is UTC+9. Quotes are copied from the sources. Everything else is a summary or is marked as an inference.

## Sources

| # | Source | URL |
| --- | --- | --- |
| S1 | Hackathon page: update, rules, judging, prizes, timeline and terms. The page embeds the full description and the BUIDL settings in its server-rendered data. The `/detail`, `/rules` and `/qa` routes embed the same text. | https://dorahacks.io/hackathon/gnome-tavern |
| S2 | Q&A tab, read through the public API that the page calls | https://dorahacks.io/api/v1/hub/hackathon-discussions?hackathon_id=gnome-tavern&page=1&page_size=100 |
| S3 | Announcements, same API | https://dorahacks.io/api/v1/hub/hackathons/2470/announcements |
| S4 | BUIDL form validation in the DoraHacks web bundle | https://dorahacks.io/_nuxt/entry.9aa9b4fb.js |
| S5 | Public BUIDL list of the hackathon, searched by name | https://dorahacks.io/api/v1/hub/hackathons/2470/buidls?search=gaze |
| S6 | Gno.land networks | https://docs.gno.land/resources/gnoland-networks/ |
| S7 | Deployment guide. The hackathon's link, https://docs.gno.land/builders/deploy-packages, redirects here. | https://docs.gno.land/builders/getting-started/ |
| S8 | Package approval status (GPAS), Onyx and mainnet | https://gpas.onyx.testnets.gno.land and https://gpas.gno.land |
| S9 | Onyx gnoweb. https://latest.testnets.gno.land redirects here. | https://onyx.testnets.gno.land |
| S10 | Account queries (`abci_query` of `bank/balances/<address>` and `auth/accounts/<address>`) and `/consensus_params` | https://rpc.onyx.testnets.gno.land:443 and https://rpc.gno.land:443 |

## Timeline (S1)

| Event | UTC | KST |
| --- | --- | --- |
| Submissions open | Nov 23, 01:00 | Nov 23, 10:00 |
| Mainnet deployment becomes required ("As of December 11, 2026") | Dec 11 | Dec 11 |
| Cutoff for the second GNOT batch: pass GPAS and initial screening | Dec 16, 01:00 | Dec 16, 10:00 |
| Second and final GNOT batch sent | by Dec 16, 13:00 | by Dec 16, 22:00 |
| Submissions close; mainnet lines must be saved in Details | Dec 18, 01:00 | Dec 18, 10:00 |
| Judging | Dec 18 to 21 | |
| Winners announced and contacted for KYC | Dec 21 | |
| KYC deadline for winners | Dec 22 | |
| Prizes paid in GNOT, or USDC where required | Dec 23 to 24 | |

The page's own timeline data matches: `timelineStart` is 2026-11-23 01:00 UTC and `timelineEnd` is 2026-12-18 01:00 UTC.

## What a submission needs (S1)

> - A live deployment on the Gno.land testnet, with the deployment link
> - A live deployment on Gno.land mainnet, with the mainnet link added to the top of your build's Details
> - A public code repository
> - A genuine Gno component, such as a realm or package
> - A README that explains what the project does and how to use it
> - A demo video showing the project working
> - A short description of what your project does

> Not eligible: design mockups, slides, or concepts only; code that is not deployed; projects without a real Gno component; and duplicate, copied, or mass generated entries.

Naming: "Project names cannot use the "Gno" prefix or any branding that implies an official connection to Gno.land." The name Gaze does not use the prefix.

"Projects must be deployed and working on the Gno.land testnet at the time you submit, and on Gno.land mainnet by the submission deadline."

There are no required themes and one track ("Default Track"). The hackathon allows bounties in its settings, but it lists none.

## Judging (S1)

| Criterion | Weight | Text |
| --- | --- | --- |
| Technical quality | 40% | "correct, clear code that works as described in the deployment" |
| User appeal | 20% | "something people would want to use or share, with a clear and polished experience" |
| Creativity | 20% | "an original idea, or a fresh take on what can be built on Gno.land" |
| Docs and demo | 20% | "a clear README and a demo that clearly shows what the product does" |

"Submissions without a working deployment on Gno.land, a public repo, and real use of Gno are disqualified." Gno.land team members judge, and "Judges review your mainnet deployment as the final version of your build."

## Prizes (S1)

- Upfront: 1st place US$2,000, 2nd place US$1,000, 14 Builder Awards of US$500 each, paid in GNOT at the market price when prizes are sent. One upfront prize per project.
- Builder Retention Prize, US$30,000 in total: up to the upfront amount at month 3 and up to twice that at month 6, by the judges' decision. The criteria include a live mainnet realm at each checkpoint, at least one release or mainnet deployment per month, 50 then 100 unique addresses, 500 then 1,500 transactions that call the project's realms directly, 20 then 50 monthly active addresses, adoption by another project, 200 then 500 community followers, and two public updates per month. "Team funded wallets do not count toward usage."

## BUIDL form

Fields and limits, from the form code (S4) and a public BUIDL record of this hackathon (id 54341, used only for field names):

| Field | Rule |
| --- | --- |
| Name | Required, at most 256 characters |
| Logo | Required |
| Vision (the one-line summary) | At most 256 characters |
| Links | For this hackathon the form requires "a GitHub, GitLab, or Bitbucket link and a demo video (YouTube, Vimeo, Loom, or a direct file such as .mp4)". It also rejects duplicate links. |
| Details (`description`) | Required, Markdown, at most 30,000 characters. The mainnet lines go at its top. |
| Team description | At most 3,000 characters |
| Tech tags, contact | No rule found for tech tags. The form asks for contact details in some modes. |

Organizer questions for the build (S1, `submissionForm`):

| ID | Question | Required |
| --- | --- | --- |
| 1 | Gno.land testnet deployment link (gnoweb URL of your realm or app) | Yes |
| 2 | Realm or package path (for example, gno.land/r/yourname/project) | Yes |
| 4 | Is this a new project, or one started before Gnome Tavern? If it existed before, briefly describe what you built during the program. | Yes |
| 5 | Gno.land wallet address for prize payout (optional at submission, required if you win) | No |
| 6 | How did you hear about Gnome Tavern? | No |
| 7 | Country of residence | Yes |
| 8 | Contact for prize verification (email or Telegram) | Yes |
| 9 | If your project wins, can one team member complete identity verification (KYC) before payout? (Yes or No) | Yes |

Each question takes one value, so Gaze must name one primary realm for questions 1 and 2 and list the other packages in Details.

## Demo video

- Required. The form accepts YouTube, Vimeo, Loom or a direct file such as .mp4 (S4).
- The video carries part of the 20% docs and demo score: "a demo that clearly shows what the product does" (S1).
- Neither the page nor the form code states a length, a format or a language.
- Because judges review the mainnet deployment as the final version, the final video should show the deployed realms working on Gno.land.

## The December 11 update (S1)

- The first GNOT batch has been sent "to the address that deployed each build on testnet, one payment per address". Receiving it means the build passed initial screening and "moved to core team review".
- Builds that receive GNOT publish on mainnet "using the same key that deployed it on testnet" (RPC https://rpc.gno.land/, chain ID gnoland-1, gnoweb https://gno.land), then add two lines at the top of Details: "Mainnet deployment link: [gnoweb URL]" and "Mainnet realm or package path: [gno.land/r/yourname/project]", and save before Dec 18, 01:00 UTC.
- A build without GNOT "didn't score high enough in the initial screening", or its package "didn't pass GPAS on testnet, for example because it didn't compile or didn't have enough tokens to deploy". It may be resubmitted as a new build; only the newest is judged.
- The second and final batch goes to "builds that pass GPAS and initial screening by December 16, 2026 at 01:00 UTC". "Builds that pass later need to get mainnet GNOT on their own."
- "Mainnet package paths are permanent." "Deploying locks a storage deposit on top of the gas fee."
- The announcements feed (S3) is empty; the update exists only on the page.

## Networks, deposits and GPAS

- Onyx (Test17): chain ID `onyx-1`, RPC https://rpc.onyx.testnets.gno.land:443, indexer https://indexer.onyx.testnets.gno.land/graphql, gnoweb https://onyx.testnets.gno.land. It runs mainnet's code and package set, has a faucet and open transfers, and keeps state across upgrades (S6, S9).
- Mainnet: chain ID `gnoland-1`, RPC https://rpc.gno.land:443, gnoweb https://gno.land. No faucet. Transfers have been unlocked by GovDAO, so the deployer needs unlocked GNOT from a transfer or the genesis allocation (S6, S7).
- The faucet at https://faucet.gno.land uses a CAPTCHA and is rate-limited per address (page source; S7).
- Both chains report a limit of 1,000,000 bytes per transaction (`MaxTxBytes`) and 3,000,000,000 gas per block (`MaxGas`), read at Onyx height 1,881,384 and mainnet height 2,307,310 (S10).
- An account that has never received coins does not exist on chain, and `addpkg` from it fails (gnolang/gno a9d308e, `gno.land/pkg/sdk/vm/keeper.go`).
- Every byte of code and state a package adds locks 100 ugnot of storage deposit. The gas fee divided by gas wanted must reach 1 ugnot per 1,000 gas. `-max-deposit` caps the deposit a transaction may lock (S7).
- New packages start inactive until GPAS enables them. Both GPAS instances say "automatic: Packages that pass the checks are enabled automatically" and look up one exact path with `/?path=<package path>` (S8).
- Statuses seen on the first page of each list: "passed", "in review queue", "refused by the chain at enable" (one Onyx package, reason "invalid gno package; type check failed") and "not enough gnot for storage" (one mainnet package). On mainnet, two recent rows read "passed, enabling at" one hour after their verdict time, so mainnet enabling may lag the verdict by about an hour (S8, observed on 2026-12-15).
- At 16:14 UTC on 2026-12-15, GPAS Onyx reported "No package gno.land/r/g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl/gaze/router is known." At about 16:20 UTC, neither onyx-1 nor gnoland-1 had an account for g1v8krx65gcmn0329ar5as27veh9fljqhrf20jkl (S8, S10).

## Q&A tab (S2)

The tab holds 13 participant questions from Dec 8 to Dec 15. None has an answer. They are participant statements, not rules. The relevant ones:

- Several builders (Dec 8 to 14) reported onyx-1 packages left inactive, "waiting for a package approver", with gnoweb returning 404 until an approver enabled them. GPAS now reports automatic enabling (S8).
- A builder asked on Dec 13 for a check of mainnet packages that were inactive after deployment.
- A builder asked on Dec 15 whether a build submitted before the Dec 16 01:00 UTC cutoff can still be edited until Dec 18.
- A builder asked on Dec 10 whether onyx-1 will be reset before judging.
- Two builders without GNOT asked for about 2 mainnet GNOT to deploy.

## Other prediction market builds (S5)

A name search of the public BUIDL list finds at least two other prediction market builds. Tankard (53934) describes itself as "Prediction markets that settle themselves in public, in one Gno.land realm." Mimir Markets (53521) describes markets "settled transparently by an AI oracle with on-chain evidence hashes and disputes." Neither summary mentions settlement from proofs of another chain's state. No public BUIDL named Gaze existed at about 16:25 UTC. Unconfirmed or private builds do not appear in this list.

## Terms that matter for Gaze (S1)

- Original work (section 3): third-party code is allowed "if their licenses allow it and they are credited"; "Duplicate, copied, or mass generated entries will be disqualified." Gaze ports z-fi/pm and ZAMM, both MIT, and credits them in its README and file headers. The BUIDL should state the port and the new Gaze layer in its first paragraphs.
- Projects started before the program may enter (section 2). The first commit of the protocol repository is dated 2026-12-11 (UTC+9), after the program opened.
- License grant (section 7): the organizer may display the project's name, description, screenshots, demo and repository link. "Code deployed to the Gno.land network is also subject to the Gno.land Network Interaction Terms and Contributor License Agreement." The gnoweb footer says code published through Gno.land is made available under the "GNO Network General Public License v6 or later", with "Strong Attribution" terms. Gaze is AGPL-3.0-or-later. The owner should confirm the license position before the mainnet deployment; these notes are not legal advice. The deployment guide says the CLA requirement "is currently off on every network" (S7).
- Conduct (section 8): "manipulating usage numbers" leads to disqualification.
- Winners complete KYC and give a Gno.land wallet address; verification is due by Dec 22, and a prize unclaimed 30 days after notice is forfeited (sections 5 and 6).

## Inferences for the plan

1. Screening reads submitted builds, so the Gaze BUIDL must be on DoraHacks before Dec 16, 01:00 UTC (10:00 KST) to receive the second GNOT batch.
2. The form refuses a submission without a GitHub link and a video link, and judges cannot open a private repository. The public repository and a first demo video are therefore needed before 10:00 KST on Dec 16, not only by Dec 18.
3. The GNOT batch amount is not published. The initial estimate counted 18 modules, including test data. Their production files (`.gno` and `gnomod.toml`) total 681,201 bytes, and with tests 1,797,971 bytes (commit 01acd82). At 100 ugnot per byte that is about 68 to 180 GNOT of deposit before gas. In gnolang/gno a9d308e, `addpkg` uploads the test files and the chain stores them with the package, so the larger figure is closer, and stored size can exceed source size. The Onyx deployment receipts will give the real figure. Deploying without `_test.gno` files would lower the deposit; the tests would stay on GitHub.

## Not verified

- Whether a build can be edited after the Dec 16 cutoff without losing its screening result. The Dec 11 update itself asks builders to edit Details before Dec 18, so editing is possible.
- Whether builds that pass screening after the cutoff are still judged. The page says only that they "need to get mainnet GNOT on their own". The owner's notes say they are excluded from prize judging; this text does not appear on the page.
- The size of each GNOT payment.
- Any limit on video length or format.
- The `/rules` and `/qa` tabs were read from embedded data and the public API, not rendered in a browser.
