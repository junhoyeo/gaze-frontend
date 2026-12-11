# Gaze Research

The research blog of the Gaze protocol (formerly Gauge), for gazeprotocol.org. Gaze is a prediction market protocol on gno.land, and these notes record design research and reviews.

It is a static site built with [Astro](https://astro.build) from Markdown content collections. It ships no client-side JavaScript.

## Commands

Use bun for everything.

```sh
bun install        # install dependencies
bun run dev        # start the dev server at http://localhost:4321
bun run build      # build the static site into dist/
bun run preview    # serve the built site locally
bun run check      # type-check with astro check
```

## Posts

Posts live in `src/content/posts/` as Markdown files. The file name is the URL slug, so `src/content/posts/<slug>.md` is published at `/posts/<slug>/`. The index lists posts newest first, and the RSS feed is at `/rss.xml`.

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

## Layout

- `src/content/posts/`: the posts
- `src/content.config.ts`: the post schema
- `src/pages/`: the index, the about page, the post pages and the RSS feed
- `src/layouts/Base.astro`: the shared page shell
- `src/styles/global.css`: every site style
- `astro.config.mjs`: the site URL and the Markdown and KaTeX setup

## Styling

Styling is intentionally minimal until the brand pass. Pages use black text on white, inverted to white on black for `prefers-color-scheme: dark`, with system fonts and a single column. The only other color is the `#f4f4f4` code background. All site styles are in `src/styles/global.css`, so the brand pass can replace that one file.
