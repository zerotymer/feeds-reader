import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { MIGRATIONS, openDatabase } from './db.ts';
import type { Feed, FeedItem } from './feed/parse.ts';
import * as store from './store.ts';

const NOW = new Date('2024-06-01T00:00:00Z');
const item = (id: string, extra: Partial<FeedItem> = {}): FeedItem => ({ id, title: id, attachments: [], ...extra });
const feed = (...items: FeedItem[]): Feed => ({ format: 'rss', items });

function addFeed(db: DatabaseSync, url: string, folderId: number | null = null): number {
	const sql = "INSERT INTO feed (url, folder_id, next_fetch_at) VALUES (?, ?, '')";
	return Number(db.prepare(sql).run(url, folderId).lastInsertRowid);
}
const titles = (db: DatabaseSync, query?: store.ItemQuery) => store.listItems(db, query).map((i) => i.title);

test('database file: reopening keeps data, newer schema is refused', () => {
	const dir = mkdtempSync(join(tmpdir(), 'feeds-reader-'));
	try {
		const path = join(dir, 'test.db');
		let db = openDatabase(path);
		store.createFolder(db, 'News');
		db.close();
		db = openDatabase(path);
		assert.deepEqual(store.listFolders(db).map((f) => f.name), ['News']);
		db.exec('PRAGMA user_version = 999');
		db.close();
		assert.throws(() => openDatabase(path), /newer version/);
	} finally {
		rmSync(dir, { recursive: true });
	}
});

test('saving again updates content but keeps date and read state', () => {
	const db = openDatabase(':memory:');
	const id = addFeed(db, 'a');
	store.saveItems(db, id, feed(item('1', { publishedAt: '2024-01-01T00:00:00.000Z' })), NOW);
	const [first] = store.listItems(db);
	store.setRead(db, first!.id, true);
	store.setReadLater(db, first!.id, true);
	store.saveItems(db, id, feed(item('1', { title: 'edited', publishedAt: '2024-02-01T00:00:00.000Z' })), NOW);
	const items = store.listItems(db);
	assert.equal(items.length, 1);
	assert.deepEqual({ ...items[0] }, { ...first, title: 'edited', read: true, readLater: true });
});

test('missing and future dates become the first-seen time, in feed order', () => {
	const db = openDatabase(':memory:');
	const id = addFeed(db, 'a');
	store.saveItems(db, id, feed(item('new'), item('old'), item('future', { publishedAt: '2999-01-01T00:00:00.000Z' })), NOW);
	assert.deepEqual(titles(db), ['new', 'old', 'future']);
	assert.ok(store.listItems(db).every((i) => i.date === NOW.toISOString()));
});

test('several versions of one item in a feed: the first listed, newest one wins', () => {
	const db = openDatabase(':memory:');
	store.saveItems(db, addFeed(db, 'a'), feed(item('1', { title: 'v2' }), item('1', { title: 'v1' })), NOW);
	assert.deepEqual(titles(db), ['v2']);
});

test('the same guid in two feeds is two items', () => {
	const db = openDatabase(':memory:');
	for (const url of ['a', 'b']) store.saveItems(db, addFeed(db, url), feed(item('1')), NOW);
	assert.equal(store.listItems(db).length, 2);
});

test('filters, pagination and unread counts', () => {
	const db = openDatabase(':memory:');
	const folder = store.createFolder(db, 'F');
	const a = addFeed(db, 'a', folder);
	const b = addFeed(db, 'b');
	store.saveItems(db, a, feed(item('a3'), item('a2'), item('a1')), NOW);
	store.saveItems(db, b, feed(item('b1')), NOW);
	assert.deepEqual(titles(db, { feedId: b }), ['b1']);
	assert.deepEqual(titles(db, { folderId: folder }), ['a3', 'a2', 'a1']);

	const page = store.listItems(db, { folderId: folder, limit: 2 });
	assert.deepEqual(page.map((i) => i.title), ['a3', 'a2']);
	assert.deepEqual(titles(db, { folderId: folder, limit: 2, after: page[1]! }), ['a1']);

	store.setRead(db, page[0]!.id, true);
	store.setReadLater(db, page[1]!.id, true);
	assert.deepEqual(titles(db, { feedId: a, unreadOnly: true }), ['a2', 'a1']);
	assert.deepEqual(titles(db, { readLaterOnly: true }), ['a2']);
	assert.deepEqual(store.listFeeds(db).map((f) => [f.title, f.unread]), [['a', 2], ['b', 1]]);
});

test('search: all words, any case, Korean parts of words, text but not markup', () => {
	const db = openDatabase(':memory:');
	const a = addFeed(db, 'a');
	const b = addFeed(db, 'b');
	store.saveItems(
		db,
		a,
		feed(
			item('SvelteKit 배포하기', { contentHtml: '<p class="lead">도커로 <b>검</b>색 서버를 R&amp;D</p>' }),
			item('100% 완료', { contentText: 'ÉCOLE' }),
		),
		NOW,
	);
	store.saveItems(db, b, feed(item('검색 엔진')), NOW);
	const search = (text: string, query: store.ItemQuery = {}) => titles(db, { ...query, search: text });
	assert.deepEqual(search('검색'), ['검색 엔진', 'SvelteKit 배포하기']);
	assert.deepEqual(search('검색'.normalize('NFD'), { feedId: a }), ['SvelteKit 배포하기']);
	assert.deepEqual(search(' sveltekit  서버 '), ['SvelteKit 배포하기']);
	assert.deepEqual(search('r&d'), ['SvelteKit 배포하기']);
	assert.deepEqual(search('école'), ['100% 완료']);
	assert.deepEqual(search('0%'), ['100% 완료']);
	assert.deepEqual(search('%'), ['100% 완료']);
	assert.deepEqual(search('lead'), []);
	assert.deepEqual(search('엔진 도커'), []);
	assert.equal(search(' ').length, 3);
	assert.equal(search('가 '.repeat(100)).length, 0);

	// Edits, including those made outside saveItems(), are found.
	db.prepare("UPDATE item SET title = '바뀐 제목' WHERE title = '검색 엔진'").run();
	assert.deepEqual(search('엔진'), []);
	assert.deepEqual(search('바뀐'), ['바뀐 제목']);
});

test('items saved before search existed become searchable', () => {
	const dir = mkdtempSync(join(tmpdir(), 'feeds-reader-'));
	try {
		const path = join(dir, 'test.db');
		const old = new DatabaseSync(path);
		old.exec(`${MIGRATIONS[0]}; PRAGMA user_version = 1;
			INSERT INTO feed (url, next_fetch_at) VALUES ('a', '');
			INSERT INTO item (feed_id, guid, title, attachments, date) VALUES (1, '1', '옛날 글', '[]', '2024')`);
		old.close();
		const db = openDatabase(path);
		assert.deepEqual(titles(db, { search: '옛날' }), ['옛날 글']);
		db.close();
	} finally {
		rmSync(dir, { recursive: true });
	}
});

test('mark all read respects the scope and items that arrived later', () => {
	const db = openDatabase(':memory:');
	const a = addFeed(db, 'a');
	const b = addFeed(db, 'b');
	store.saveItems(db, a, feed(item('a1')), NOW);
	store.saveItems(db, b, feed(item('b1')), NOW);
	const maxId = Math.max(...store.listItems(db).map((i) => i.id));
	store.saveItems(db, a, feed(item('a2')), NOW);
	store.markAllRead(db, { feedId: a }, maxId);
	assert.deepEqual(titles(db, { unreadOnly: true }).sort(), ['a2', 'b1']);
	store.markAllRead(db, {}, maxId);
	assert.deepEqual(titles(db, { unreadOnly: true }), ['a2']);
});

test('deleting a folder keeps its feeds; deleting a feed removes its items', () => {
	const db = openDatabase(':memory:');
	const folder = store.createFolder(db, 'F');
	const id = addFeed(db, 'a', folder);
	store.saveItems(db, id, feed(item('1')), NOW);
	store.renameFeed(db, id, 'Mine');
	store.deleteFolder(db, folder);
	assert.deepEqual(store.listFeeds(db).map((f) => [f.title, f.folderId]), [['Mine', null]]);
	store.renameFeed(db, id, ' ');
	assert.equal(store.listFeeds(db)[0]!.title, 'a');
	store.deleteFeed(db, id);
	assert.deepEqual(store.listItems(db), []);
});

test('boards: an item can be on several; removing boards keeps items, removing items empties boards', () => {
	const db = openDatabase(':memory:');
	const feedId = addFeed(db, 'a');
	store.saveItems(db, feedId, feed(item('2'), item('1')), NOW);
	const [second, first] = store.listItems(db).map((i) => i.id) as [number, number];
	const work = store.createBoard(db, '일');
	const home = store.createBoard(db, '집');
	assert.equal(store.createBoard(db, '일'), work);

	for (const board of [work, work, home]) store.setOnBoard(db, first, board, true);
	store.setOnBoard(db, second, work, true);
	store.setOnBoard(db, second, 999, true); // a board deleted in another tab
	store.setRead(db, first, true);
	assert.deepEqual(titles(db, { boardId: work }), ['2', '1']);
	assert.deepEqual(titles(db, { boardId: work, search: '1' }), ['1']);
	assert.deepEqual(store.boardsOf(db, first).sort(), [work, home].sort());
	assert.deepEqual(store.boardsOf(db, second), [work]);

	store.setOnBoard(db, second, work, false);
	assert.deepEqual(titles(db, { boardId: work }), ['1']);
	store.renameBoard(db, home, '우리 집');
	store.deleteBoard(db, work);
	assert.deepEqual(store.listBoards(db).map((b) => b.name), ['우리 집']);
	assert.equal(store.listItems(db).length, 2);
	store.deleteFeed(db, feedId);
	assert.deepEqual(titles(db, { boardId: home }), []);
});
