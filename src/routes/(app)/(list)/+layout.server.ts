import { getDb, toId } from '#lib/server/app.ts';
import { htmlToText } from '#lib/server/feed/parse.ts';
import { firstImage } from '#lib/server/sanitize.ts';
import { latestItemId, listItems } from '#lib/server/store.ts';
import type { LayoutServerLoad } from './$types';

const PAGE = 50;

// Depends only on the query string, so opening an article does not reload the list.
export const load: LayoutServerLoad = ({ url }) => {
	const view = url.searchParams.get('view');
	// Limited because SQLite refuses very long conditions.
	const search = url.searchParams.get('q')?.trim().slice(0, 200) || undefined;
	const feedId = toId(url.searchParams.get('feed'));
	const folderId = toId(url.searchParams.get('folder'));
	const boardId = toId(url.searchParams.get('board'));
	// ponytail: "load more" reloads a longer list; page with listItems({ after }) if lists get huge.
	const limit = Math.min(Math.max(toId(url.searchParams.get('n')) ?? PAGE, PAGE), 1000);
	const rows = listItems(getDb(), {
		feedId,
		folderId,
		unreadOnly: !search && boardId === undefined && view !== 'all' && view !== 'later',
		readLaterOnly: view === 'later',
		boardId,
		search,
		limit: limit + 1,
	});
	return {
		view: view === 'all' || view === 'later' ? view : ('unread' as const),
		search,
		feedId,
		folderId,
		boardId,
		maxId: latestItemId(getDb()),
		nextLimit: rows.length > limit && limit < 1000 ? limit + PAGE : undefined,
		items: rows.slice(0, limit).map((row) => {
			const text = row.summary ?? row.contentText ?? htmlToText(row.contentHtml?.slice(0, 2000)) ?? '';
			const image =
				row.attachments.find((a) => a.type?.startsWith('image/'))?.url ??
				firstImage(row.contentHtml ?? '', row.url);
			const { id, url, title, author, date, read, readLater } = row;
			return { id, feedId: row.feedId, url, title, author, date, read, readLater, image, excerpt: text.slice(0, 200) };
		}),
	};
};
