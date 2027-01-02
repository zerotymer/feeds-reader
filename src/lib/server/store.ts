import type { DatabaseSync } from 'node:sqlite';
import { foldText, transaction } from './db.ts';
import type { Attachment, Feed } from './feed/parse.ts';
import type { OpmlEntry } from './opml.ts';

export interface FeedRow {
	id: number;
	url: string;
	title: string;
	homeUrl: string | null;
	folderId: number | null;
	/** Why the last fetch failed, if it did. */
	error: string | null;
	unread: number;
}

export interface ItemRow {
	id: number;
	feedId: number;
	url: string | null;
	title: string | null;
	/** UNTRUSTED HTML: sanitize before display. */
	contentHtml: string | null;
	contentText: string | null;
	summary: string | null;
	author: string | null;
	attachments: Attachment[];
	date: string;
	read: boolean;
	readLater: boolean;
}

/** Which items to act on; an empty scope means all of them. */
export interface Scope {
	feedId?: number;
	folderId?: number;
}

export interface ItemQuery extends Scope {
	unreadOnly?: boolean;
	readLaterOnly?: boolean;
	boardId?: number;
	/** Words that must all occur in the title or text; parts of words match too. */
	search?: string;
	/** Last item of the previous page. */
	after?: { date: string; id: number };
	limit?: number;
}

// --- Folders and feeds ---

export function createFolder(db: DatabaseSync, name: string): number {
	return Number(db.prepare('INSERT INTO folder (name) VALUES (?)').run(name).lastInsertRowid);
}

export function renameFolder(db: DatabaseSync, id: number, name: string): void {
	db.prepare('UPDATE folder SET name = ? WHERE id = ?').run(name, id);
}

/** Feeds in the folder are kept and end up outside any folder. */
export function deleteFolder(db: DatabaseSync, id: number): void {
	db.prepare('DELETE FROM folder WHERE id = ?').run(id);
}

export function listFolders(db: DatabaseSync): { id: number; name: string }[] {
	return db.prepare('SELECT id, name FROM folder ORDER BY name').all() as { id: number; name: string }[];
}

export function listFeeds(db: DatabaseSync): FeedRow[] {
	return db
		.prepare(
			`SELECT id, url, coalesce(custom_title, title, url) AS title, home_url AS homeUrl, folder_id AS folderId, error,
				(SELECT count(*) FROM item WHERE feed_id = feed.id AND read = 0) AS unread
			FROM feed ORDER BY 3 COLLATE NOCASE`,
		)
		.all() as unknown as FeedRow[];
}

/** An empty title restores the feed's own title. */
export function renameFeed(db: DatabaseSync, id: number, title: string): void {
	db.prepare('UPDATE feed SET custom_title = ? WHERE id = ?').run(title.trim() || null, id);
}

export function moveFeed(db: DatabaseSync, id: number, folderId: number | null): void {
	db.prepare('UPDATE feed SET folder_id = ? WHERE id = ?').run(folderId, id);
}

/** Deletes the feed and all its items, including those saved for later. */
export function deleteFeed(db: DatabaseSync, id: number): void {
	db.prepare('DELETE FROM feed WHERE id = ?').run(id);
}

/**
 * Adds feeds without fetching them; they are due at once, so the next poll does that.
 * Feeds that already exist are left alone. Returns the number of new feeds.
 */
export function importFeeds(db: DatabaseSync, entries: OpmlEntry[], now = new Date()): number {
	const addFolder = db.prepare('INSERT INTO folder (name) VALUES (?) ON CONFLICT DO NOTHING');
	const addFeed = db.prepare(
		`INSERT INTO feed (url, title, folder_id, next_fetch_at) VALUES (?, ?, (SELECT id FROM folder WHERE name = ?), ?)
		ON CONFLICT DO NOTHING`,
	);
	return transaction(db, () => {
		let added = 0;
		for (const { url, title, folder } of entries) {
			if (folder) addFolder.run(folder);
			added += Number(addFeed.run(url, title ?? null, folder ?? null, now.toISOString()).changes);
		}
		return added;
	});
}

// --- Boards: named collections of saved items ---

/** Returns the existing board if the name is taken. */
export function createBoard(db: DatabaseSync, name: string): number {
	db.prepare('INSERT INTO board (name) VALUES (?) ON CONFLICT DO NOTHING').run(name);
	return (db.prepare('SELECT id FROM board WHERE name = ?').get(name) as { id: number }).id;
}

export function renameBoard(db: DatabaseSync, id: number, name: string): void {
	db.prepare('UPDATE board SET name = ? WHERE id = ?').run(name, id);
}

/** The items themselves are kept. */
export function deleteBoard(db: DatabaseSync, id: number): void {
	db.prepare('DELETE FROM board WHERE id = ?').run(id);
}

export function listBoards(db: DatabaseSync): { id: number; name: string }[] {
	return db.prepare('SELECT id, name FROM board ORDER BY name').all() as { id: number; name: string }[];
}

/** Ids of the boards that contain the item. */
export function boardsOf(db: DatabaseSync, itemId: number): number[] {
	return db.prepare('SELECT board_id AS id FROM board_item WHERE item_id = ?').all(itemId).map((row) => row.id as number);
}

/** Does nothing if the board no longer exists. */
export function setOnBoard(db: DatabaseSync, itemId: number, boardId: number, saved: boolean): void {
	const sql = saved
		? 'INSERT INTO board_item (item_id, board_id) SELECT ?, id FROM board WHERE id = ? ON CONFLICT DO NOTHING'
		: 'DELETE FROM board_item WHERE item_id = ? AND board_id = ?';
	db.prepare(sql).run(itemId, boardId);
}

// --- Items ---

function scopeFilter({ feedId, folderId }: Scope): { where: string[]; params: number[] } {
	const where: string[] = [];
	const params: number[] = [];
	if (feedId !== undefined) {
		where.push('feed_id = ?');
		params.push(feedId);
	}
	if (folderId !== undefined) {
		where.push('feed_id IN (SELECT id FROM feed WHERE folder_id = ?)');
		params.push(folderId);
	}
	return { where, params };
}

const SELECT_ITEM = `
	SELECT item.id, feed_id AS feedId, item.url, title, content_html AS contentHtml, content_text AS contentText,
		summary, coalesce(actor.name, author) AS author, attachments, date, read, read_later AS readLater
	FROM item LEFT JOIN actor ON actor.url = author`;

const toItem = (row: Record<string, unknown>): ItemRow => ({
	...(row as unknown as ItemRow),
	attachments: JSON.parse(row.attachments as string),
	read: row.read === 1,
	readLater: row.readLater === 1,
});

/** Newest first. */
export function listItems(db: DatabaseSync, query: ItemQuery = {}): ItemRow[] {
	const { where, params } = scopeFilter(query);
	const values: (string | number)[] = [...params];
	if (query.unreadOnly) where.push('read = 0');
	if (query.readLaterOnly) where.push('read_later = 1');
	if (query.boardId !== undefined) {
		where.push('item.id IN (SELECT item_id FROM board_item WHERE board_id = ?)');
		values.push(query.boardId);
	}
	// ponytail: scans every item. FTS5's trigram index is faster but cannot find two-letter words,
	// which are most Korean nouns; add it for longer words if searching gets slow.
	for (const word of foldText(query.search ?? '').split(/\s+/).filter(Boolean)) {
		where.push('instr(search_text, ?) > 0');
		values.push(word);
	}
	if (query.after) {
		where.push('(date, item.id) < (?, ?)');
		values.push(query.after.date, query.after.id);
	}
	return db
		.prepare(
			`${SELECT_ITEM} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
			ORDER BY date DESC, item.id DESC LIMIT ?`,
		)
		.all(...values, query.limit ?? 50)
		.map(toItem);
}

export function getItem(db: DatabaseSync, id: number): ItemRow | undefined {
	const row = db.prepare(`${SELECT_ITEM} WHERE item.id = ?`).get(id);
	return row && toItem(row);
}

/** Highest item id so far, for markAllRead(). */
export function latestItemId(db: DatabaseSync): number {
	return (db.prepare('SELECT coalesce(max(id), 0) AS id FROM item').get() as { id: number }).id;
}

export function setRead(db: DatabaseSync, itemId: number, read: boolean): void {
	db.prepare('UPDATE item SET read = ? WHERE id = ?').run(Number(read), itemId);
}

export function setReadLater(db: DatabaseSync, itemId: number, readLater: boolean): void {
	db.prepare('UPDATE item SET read_later = ? WHERE id = ?').run(Number(readLater), itemId);
}

/** `maxId` is the highest item id the user has seen, so items that arrived since stay unread. */
export function markAllRead(db: DatabaseSync, scope: Scope, maxId: number): void {
	const { where, params } = scopeFilter(scope);
	db.prepare(`UPDATE item SET read = 1 WHERE ${['read = 0', 'id <= ?', ...where].join(' AND ')}`).run(maxId, ...params);
}

/** Adds new items and updates known ones, keeping their date and read state. */
export function saveItems(db: DatabaseSync, feedId: number, feed: Feed, now: Date): void {
	const seen = now.toISOString();
	const insert = db.prepare(`
		INSERT INTO item (feed_id, guid, url, title, content_html, content_text, summary, author, attachments, date, pending)
		VALUES (:feedId, :guid, :url, :title, :html, :text, :summary, :author, :attachments, :date, :pending)
		ON CONFLICT (feed_id, guid) DO UPDATE SET
			url = excluded.url, title = excluded.title, content_html = excluded.content_html,
			content_text = excluded.content_text, summary = excluded.summary, author = excluded.author,
			attachments = excluded.attachments
		-- A bare reference must not overwrite the post that was fetched for it.
		WHERE excluded.pending = 0`);
	transaction(db, () => {
		// Oldest first, so that ids break ties in feed order when dates are missing, and the
		// newest version wins when an outbox lists several updates of one post.
		for (const item of feed.items.toReversed()) {
			const isReference = !(item.title ?? item.contentHtml ?? item.contentText ?? item.summary) && !item.attachments.length;
			insert.run({
				feedId,
				guid: item.id,
				url: item.url ?? null,
				title: item.title ?? null,
				html: item.contentHtml ?? null,
				text: item.contentText ?? null,
				summary: item.summary ?? null,
				author: item.author ?? null,
				attachments: JSON.stringify(item.attachments),
				date: item.publishedAt && item.publishedAt < seen ? item.publishedAt : seen,
				pending: Number(feed.format === 'activitystreams' && isReference),
			});
		}
	});
}
