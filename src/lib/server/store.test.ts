import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openDatabase } from './db.ts';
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
