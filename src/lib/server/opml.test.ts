import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openDatabase } from './db.ts';
import { FeedParseError } from './feed/parse.ts';
import { buildOpml, parseOpml } from './opml.ts';
import { importFeeds, listFeeds, listFolders } from './store.ts';

test('parseOpml: folders, missing titles, unusable entries', () => {
	const entries = parseOpml(`\ufeff<?xml version="1.0"?><opml version="1.0"><body>
		<outline text="Tech"><outline text="Deep">
			<outline type="rss" text="A &amp; B" xmlUrl="https://a.example/rss?x=1&amp;y=2"/>
		</outline></outline>
		<outline xmlUrl="https://b.example/feed"/>
		<outline text="bad" xmlUrl="javascript:alert(1)"/><outline text="none"/>
	</body></opml>`);
	assert.deepEqual(entries, [
		{ url: 'https://a.example/rss?x=1&y=2', title: 'A & B', folder: 'Deep' },
		{ url: 'https://b.example/feed', title: undefined, folder: undefined },
	]);
});

test('parseOpml rejects other documents', () => {
	for (const bad of ['', 'x', '<rss/>', '<opml><body>']) assert.throws(() => parseOpml(bad), FeedParseError, bad);
});

test('export and import round trip, including special characters', () => {
	const entries = [
		{ url: 'https://a.example/?a=1&b=2', title: '<"한글" & \'x\'>\u0001', folder: 'A & "B"' },
		{ url: 'https://b.example/', title: 'b', folder: undefined },
	];
	assert.deepEqual(parseOpml(buildOpml(entries)), [{ ...entries[0], title: '<"한글" & \'x\'>' }, entries[1]]);
});

test('importing adds new feeds once and reuses folders', () => {
	const db = openDatabase(':memory:');
	const entries = [
		{ url: 'https://a.example/', title: 'A', folder: 'F' },
		{ url: 'https://b.example/', folder: 'F' },
		{ url: 'https://a.example/', title: 'again', folder: 'G' },
	];
	assert.equal(importFeeds(db, entries), 2);
	assert.equal(importFeeds(db, entries), 0);
	const folder = listFolders(db).find((f) => f.name === 'F')!.id;
	assert.deepEqual(listFeeds(db).map((f) => [f.title, f.folderId]), [['A', folder], ['https://b.example/', folder]]);
});
