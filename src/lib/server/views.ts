// What the API returns to the client-side load functions.
import { getDb, toId } from './app.ts';
import { htmlToText } from './feed/parse.ts';
import { firstImage, sanitize } from './sanitize.ts';
import { boardsOf, getItem, latestItemId, listBoards, listFeeds, listFolders, listItems } from './store.ts';

const PAGE = 50;

export type Sidebar = ReturnType<typeof sidebar>;
export function sidebar() {
	return { feeds: listFeeds(getDb()), folders: listFolders(getDb()), boards: listBoards(getDb()) };
}

export type List = ReturnType<typeof list>;
export function list(params: URLSearchParams) {
	const view = params.get('view');
	// Limited because SQLite refuses very long conditions.
	const search = params.get('q')?.trim().slice(0, 200) || undefined;
	const feedId = toId(params.get('feed'));
	const folderId = toId(params.get('folder'));
	const boardId = toId(params.get('board'));
	// ponytail: "load more" reloads a longer list; page with listItems({ after }) if lists get huge.
	const limit = Math.min(Math.max(toId(params.get('n')) ?? PAGE, PAGE), 1000);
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
}

export type Article = NonNullable<ReturnType<typeof article>>;
export function article(id: number | undefined) {
	const item = id === undefined ? undefined : getItem(getDb(), id);
	if (!item) return undefined;
	const { contentHtml, ...rest } = item;
	const base = item.url ?? listFeeds(getDb()).find((feed) => feed.id === item.feedId)?.homeUrl;
	return { item: { ...rest, html: contentHtml && sanitize(contentHtml, base) }, boardIds: boardsOf(getDb(), item.id) };
}
