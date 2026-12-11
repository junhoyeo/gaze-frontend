import rss from '@astrojs/rss';
import { getPosts, SITE_DESCRIPTION, SITE_TITLE } from '../../lib/posts';

export async function GET() {
	const posts = await getPosts();
	return rss({
		title: SITE_TITLE,
		description: SITE_DESCRIPTION,
		site: new URL('/blog/', import.meta.env.SITE),
		items: posts.map((post) => ({
			title: post.data.title,
			description: post.data.description,
			pubDate: post.data.pubDate,
			link: `/blog/${post.id}/`,
		})),
	});
}
