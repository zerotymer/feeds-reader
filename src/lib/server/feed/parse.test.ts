import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { FeedParseError, parseFeed } from './parse.ts';

const URL_ = 'https://example.com/feed';
const fixture = (name: string) =>
	parseFeed(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'), URL_);
const as2 = (doc: object) =>
	parseFeed(JSON.stringify({ '@context': 'https://www.w3.org/ns/activitystreams', ...doc }), URL_);
const rss = (items: string) => parseFeed(`<rss><channel>${items}</channel></rss>`, URL_);

test('RSS: full item, sparse item, empty item', () => {
	const feed = fixture('rss.xml');
	assert.equal(feed.format, 'rss');
	assert.equal(feed.title, 'Example RSS');
	assert.equal(feed.description, 'News & notes');
	assert.equal(feed.homeUrl, 'https://example.com/');
	assert.equal(feed.items.length, 2);
	assert.deepEqual(feed.items[0], {
		id: 'post-1',
		url: 'https://example.com/posts/1',
		title: 'Tom & Jerry',
		contentHtml: '<p>Full <b>body</b></p>',
		summary: 'Short',
		author: 'Alice',
		publishedAt: '2024-01-02T00:00:00.000Z',
		attachments: [{ url: 'https://example.com/1.mp3', type: 'audio/mpeg', size: 1234 }],
	});
	const sparse = feed.items[1]!;
	assert.match(sparse.id, /^[\da-f]{64}$/);
	assert.equal(sparse.id, fixture('rss.xml').items[1]!.id);
	assert.equal(sparse.contentHtml, 'Only a description');
	assert.equal(sparse.publishedAt, undefined);
});

test('RSS 1.0: items next to the channel', () => {
	const feed = parseFeed(
		`<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/">
		<channel><title>Old</title></channel><item><title>A</title><link>https://example.com/a</link></item></rdf:RDF>`,
		URL_,
	);
	assert.deepEqual(feed.items.map((i) => [i.id, i.title]), [['https://example.com/a', 'A']]);
});

test('RSS: tolerates a BOM, undeclared prefixes and HTML entities', () => {
	const feed = parseFeed(
		'\ufeff\n<?xml version="1.0"?><rss><channel><item><title>a&nbsp;b</title><dc:creator>Al</dc:creator></item></channel></rss>',
		URL_,
	);
	assert.equal(feed.items[0]!.title, 'a b');
	assert.equal(feed.items[0]!.author, 'Al');
});

test('guid is used as the URL only when it is a permalink', () => {
	const feed = rss(
		'<item><guid>https://example.com/a</guid></item><item><title>b</title><guid isPermaLink="false">https://example.com/b</guid></item>',
	);
	assert.deepEqual(feed.items.map((i) => i.url), ['https://example.com/a', undefined]);
});

test('non-http URLs are dropped', () => {
	const item = rss('<item><title>x</title><link>javascript:alert(1)</link><enclosure url="file:///etc/passwd"/></item>').items[0]!;
	assert.equal(item.url, undefined);
	assert.deepEqual(item.attachments, []);
});

test('Atom: xml:base, xhtml content, fallbacks', () => {
	const feed = fixture('atom.xml');
	assert.equal(feed.format, 'atom');
	assert.equal(feed.title, 'Example Atom');
	assert.equal(feed.homeUrl, 'https://example.com/blog/');
	assert.equal(feed.nextUrl, 'https://example.com/blog/atom.xml?page=2');
	const [first, second] = feed.items;
	assert.equal(first!.id, 'urn:example:1');
	assert.equal(first!.url, 'https://example.com/blog/1');
	assert.equal(first!.author, 'Bob');
	assert.equal(first!.summary, 'Short');
	assert.match(first!.contentHtml!, /<p>a &lt; b<br\/?><\/p>/);
	assert.equal(first!.publishedAt, '2024-01-02T00:00:00.000Z');
	assert.equal(first!.updatedAt, '2024-01-03T00:00:00.000Z');
	assert.deepEqual(first!.attachments, [{ url: 'https://example.com/blog/1.png', type: 'image/png', size: 10 }]);
	assert.equal(second!.author, 'Alice');
	assert.equal(second!.publishedAt, '2024-01-04T00:00:00.000Z');
	assert.equal(second!.contentHtml, undefined);
	assert.equal(second!.contentText, '1 < 2');
});

test('Atom: media:group description is the fallback content', () => {
	const feed = parseFeed(
		`<feed xmlns="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/">
		<entry><id>v</id><media:group><media:description>About</media:description></media:group></entry></feed>`,
		URL_,
	);
	assert.equal(feed.items[0]!.contentText, 'About');
});

test('JSON Feed: full item, sparse item, junk items', () => {
	const feed = fixture('jsonfeed.json');
	assert.equal(feed.format, 'jsonfeed');
	assert.equal(feed.nextUrl, 'https://example.com/feed.json?page=2');
	assert.equal(feed.items.length, 2);
	const [first, second] = feed.items;
	assert.equal(first!.id, '1');
	assert.equal(first!.author, 'Bob, Carol');
	assert.equal(first!.publishedAt, '2024-01-02T00:00:00.000Z');
	assert.deepEqual(first!.attachments, [{ url: 'https://example.com/1.mp3', type: 'audio/mpeg', size: 1234 }]);
	assert.equal(second!.contentText, 'Text only');
	assert.equal(second!.author, 'Alice');
});

test('ActivityStreams: posts, boosts, bare objects; other activities are skipped', () => {
	const feed = fixture('activitystreams.json');
	assert.equal(feed.format, 'activitystreams');
	assert.equal(feed.nextUrl, 'https://social.example/users/alice/outbox?max_id=1');
	assert.equal(feed.items.length, 3);
	const [note, boost, article] = feed.items;
	assert.equal(note!.id, 'https://social.example/notes/1');
	assert.equal(note!.url, 'https://social.example/@alice/1');
	assert.equal(note!.contentHtml, '<p>Hello</p>');
	assert.equal(note!.summary, 'Spoiler');
	assert.equal(note!.author, 'https://social.example/users/alice');
	assert.deepEqual(note!.attachments, [{ url: 'https://social.example/1.png', type: 'image/png', size: undefined }]);
	assert.equal(boost!.id, 'https://social.example/boosts/2');
	assert.equal(boost!.url, 'https://other.example/notes/9');
	assert.equal(article!.title, 'An article');
	assert.equal(article!.url, 'https://social.example/4');
	assert.equal(article!.author, 'Bob');
	assert.equal(article!.contentText, 'plain');
	assert.equal(article!.contentHtml, undefined);
});

test('ActivityStreams: actor and collection point to the next document', () => {
	const actor = as2({ type: 'Person', preferredUsername: 'alice', outbox: 'https://social.example/outbox' });
	assert.equal(actor.title, 'alice');
	assert.equal(actor.nextUrl, 'https://social.example/outbox');
	const outbox = as2({ type: 'OrderedCollection', totalItems: 5, first: 'https://social.example/outbox?page=1' });
	assert.equal(outbox.nextUrl, 'https://social.example/outbox?page=1');
	assert.deepEqual(outbox.items, []);
});

test('ActivityStreams: embedded first page', () => {
	const feed = as2({
		type: 'Collection',
		first: { type: 'CollectionPage', next: '/p2', items: { type: 'Note', id: 'https://social.example/1', content: 'x' } },
	});
	assert.equal(feed.items.length, 1);
	assert.equal(feed.nextUrl, 'https://example.com/p2');
});

test('malformed or unsupported input throws FeedParseError', () => {
	const inputs = {
		empty: '',
		text: 'hello',
		'truncated RSS': '<rss><channel><item>',
		'truncated Atom': '<feed xmlns="http://www.w3.org/2005/Atom"><entry>',
		'RSS without channel': '<rss/>',
		'HTML page': '<!doctype html><html><body>hi</body></html>',
		'other XML': '<svg/>',
		'truncated JSON': '{"version":',
		'other JSON': '{"a":1}',
		'single note': '{"@context":"https://www.w3.org/ns/activitystreams","type":"Note","content":"x"}',
	};
	for (const [name, input] of Object.entries(inputs)) {
		assert.throws(() => parseFeed(input, URL_), FeedParseError, name);
	}
});

test('wrongly typed JSON fields do not throw', () => {
	const feed = parseFeed(
		JSON.stringify({ version: 'https://jsonfeed.org/version/1', title: {}, items: [{ id: [], title: 'ok', url: 5, attachments: 'x', authors: [null] }] }),
		URL_,
	);
	assert.equal(feed.title, undefined);
	assert.equal(feed.items[0]!.title, 'ok');
	assert.doesNotThrow(() => as2({ type: 'Collection', items: [null, 3, { type: 'Create', object: null }, { type: 'Note', url: {}, attributedTo: 1 }] }));
});
