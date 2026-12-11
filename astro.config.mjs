// @ts-check
import { unified } from '@astrojs/markdown-remark';
import { defineConfig } from 'astro/config';
import rehypeKatex from 'rehype-katex';
import remarkMath from 'remark-math';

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
	markdown: {
		processor: unified({
			remarkPlugins: [remarkMath],
			rehypePlugins: [rehypeKatex, rehypeScrollableTables],
		}),
		syntaxHighlight: false,
	},
});
