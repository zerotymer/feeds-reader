import { getDb, toId } from '#lib/server/app.ts';
import { sanitize } from '#lib/server/sanitize.ts';
import { boardsOf, getItem, listFeeds } from '#lib/server/store.ts';
import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

// Does not mark the article as read: links are also loaded when merely hovered.
export const load: PageServerLoad = ({ params, depends }) => {
	depends('app:boards');
	const id = toId(params.id);
	const item = id === undefined ? undefined : getItem(getDb(), id);
	if (!item) error(404, 'Not found');
	const { contentHtml, ...rest } = item;
	const base = item.url ?? listFeeds(getDb()).find((feed) => feed.id === item.feedId)?.homeUrl;
	return { item: { ...rest, html: contentHtml && sanitize(contentHtml, base) }, boardIds: boardsOf(getDb(), item.id) };
};
