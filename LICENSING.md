# Licensing

The Gaze frontend in this repository is licensed under the **GNU Affero General Public License, version 3 only** (`AGPL-3.0-only`), except for the third-party material listed below. The full text is in [`LICENSE`](./LICENSE).

## What this covers

- The code and content of the site in this repository: the landing page, the practice and Live apps, the research blog and its posts, and the scripts, tools and tests.
- It does not cover the third-party material below. The license grants only the rights that its licensor holds. It does not license anyone else's work.
- It does not cover the Gaze protocol. The protocol is developed separately in [junhoyeo/gaze](https://github.com/junhoyeo/gaze), under that repository's own license (AGPL-3.0-or-later).

## Third-party material

- `src/components/Glass.astro` and `src/lib/figma-glass.ts` are ported from [Holybasil/figma-glass-effect](https://github.com/Holybasil/figma-glass-effect) (commit 3a04533). That repository has no license. These two files are **not** licensed under the AGPL or any other license from this repository. Their attribution comments do not give permission to reuse them. See [issue #18](https://github.com/junhoyeo/gazeprotocol-frontend/issues/18).
- `public/fonts/goldman/`: Goldman, Copyright 2018 The Goldman Project Authors, under the SIL Open Font License 1.1 in `OFL.txt` next to the font.
- `public/landing/gno-symbol.svg`: the symbol from [Gno by Example](https://github.com/gnolang/gno-by-example/blob/f531fabb096889dc198806d29897c3f34a1f4483/src/assets/img/gno-white-logo.svg), with the lettering removed and the viewBox cropped. See [Apache License 2.0](./public/landing/gno-symbol-LICENSE.txt). The mark identifies the hackathon organizer.
- `public/markets/sam-altman.webp`: a cropped photo by Steve Jurvetson, CC BY 2.0. The source, the changes and the credit line are in `public/markets/credits.txt`. The license covers copyright only. It gives no publicity rights and implies no endorsement.

Other third-party material is not stored in this repository:

- Google Sans is loaded from Google Fonts when a page is viewed.
- Dependencies are installed with bun from `package.json` and `bun.lock` and keep their own licenses. A build in `dist/` includes code, styles and fonts from some of them. Keep their notices with any copy of a build that you distribute.

## If you run a modified version

The AGPL lets you use, change and run this site, including for commercial purposes. If people interact with your modified version over a network, you must offer them its source code under the AGPL (section 13).

## Trademarks

The AGPL gives no rights to the Gaze name or logo.

## Contributing

Every contributor, including the repository owner, signs the [Contributor License Agreement](./CLA.md) once. Under it, Junho Yeo can also license contributions under other terms, including commercial licenses, and each contribution stays available under the AGPL. See [`CONTRIBUTING.md`](./CONTRIBUTING.md).
