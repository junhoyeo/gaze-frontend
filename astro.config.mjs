// @ts-check
import react from '@astrojs/react';
import { unified } from '@astrojs/markdown-remark';
import { createHighlighter } from '@pierre/highlights/core';
import go from '@pierre/highlights/langs/go';
import githubDarkDefault from '@pierre/highlights/themes/github-dark-default';
import githubLightDefault from '@pierre/highlights/themes/github-light-default';
import { defineConfig } from 'astro/config';
import { fromHtml } from 'hast-util-from-html';
import rehypeKatex from 'rehype-katex';
import remarkMath from 'remark-math';

// The languages used in posts. Gno code is fenced as go. Fences in other languages, and `text`, stay plain.
const langs = [go];
const highlighter = await createHighlighter({ langs, themes: [githubLightDefault, githubDarkDefault] });
const highlightedLanguages = new Set(langs.flatMap((lang) => Object.keys(lang.aliases)));

/**
 * Highlights fenced code at build time. Spans carry both themes as CSS custom
 * properties, and blog.css picks the light or dark one.
 */
function rehypeHighlights() {
	/** @param {import('hast').RootContent} node @returns {string} */
	const textOf = (node) =>
		node.type === 'text' ? node.value : 'children' in node ? node.children.map(textOf).join('') : '';
	/** @param {import('hast').Root | import('hast').Element} node */
	const highlightBlocks = (node) => {
		node.children = node.children.map((child) => {
			if (child.type !== 'element') return child;
			const code = child.tagName === 'pre' ? child.children.find((c) => c.type === 'element' && c.tagName === 'code') : undefined;
			const classes = code?.type === 'element' ? code.properties.className : undefined;
			const lang = Array.isArray(classes)
				? classes.map(String).find((c) => c.startsWith('language-'))?.slice('language-'.length)
				: undefined;
			if (code && lang && highlightedLanguages.has(lang)) {
				const html = highlighter.codeToHtml(textOf(code), {
					lang,
					themes: { light: 'github-light-default', dark: 'github-dark-default' },
					defaultColor: false,
				});
				// Reuse the <pre> node and take the highlighter's attributes and spans.
				const [pre] = fromHtml(new TextDecoder().decode(html), { fragment: true }).children;
				if (pre?.type === 'element') {
					child.properties = pre.properties;
					child.children = pre.children;
				}
				return child;
			}
			highlightBlocks(child);
			return child;
		});
	};
	return highlightBlocks;
}

/** Wraps each Markdown table in a div that can scroll sideways on narrow screens. */
function rehypeScrollableTables() {
	/** @param {import('hast').Root | import('hast').Element} node */
	const wrapTables = (node) => {
		node.children = node.children.map((child) => {
			if (child.type !== 'element') return child;
			if (child.tagName === 'table') {
				return { type: 'element', tagName: 'div', properties: { className: ['table'] }, children: [child] };
			}
			wrapTables(child);
			return child;
		});
	};
	return wrapTables;
}

// https://astro.build/config
export default defineConfig({
	site: 'https://gazeprotocol.org',
	integrations: [react()],
	markdown: {
		processor: unified({
			remarkPlugins: [remarkMath],
			rehypePlugins: [rehypeKatex, rehypeHighlights, rehypeScrollableTables],
		}),
		syntaxHighlight: false,
	},
});
