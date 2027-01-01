import { getDb } from '#lib/server/app.ts';
import { buildOpml } from '#lib/server/opml.ts';
import { listFeeds, listFolders } from '#lib/server/store.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = () => {
	const folders = new Map(listFolders(getDb()).map(({ id, name }) => [id, name]));
	const entries = listFeeds(getDb()).map(({ url, title, folderId }) => ({
		url,
		title,
		folder: folderId === null ? undefined : folders.get(folderId),
	}));
	return new Response(buildOpml(entries), {
		headers: {
			'content-type': 'text/x-opml; charset=utf-8',
			'content-disposition': 'attachment; filename="feeds.opml"',
		},
	});
};
