import { getCollection } from 'astro:content';

export const SITE_TITLE = 'Gaze Research';
export const SITE_DESCRIPTION = 'Design research and reviews for Gaze, a prediction market protocol on gno.land.';

/** All posts, newest date first. */
export async function getPosts() {
	const posts = await getCollection('posts');
	return posts.sort(
		(a, b) => b.data.pubDate.valueOf() - a.data.pubDate.valueOf() || a.data.order - b.data.order,
	);
}

/** Formats a date as YYYY-MM-DD. */
export function formatDate(date: Date) {
	return date.toISOString().slice(0, 10);
}
