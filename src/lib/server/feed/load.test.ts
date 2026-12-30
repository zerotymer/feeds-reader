import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { decode, fetchDocument, FeedFetchError, isPublicAddress } from './fetch.ts';
import { discoverFeeds, loadFeed } from './load.ts';
import { FeedParseError } from './parse.ts';

const RSS = '<rss><channel><title>R</title><item><title>one</title></item></channel></rss>';
const AS2 = { '@context': 'https://www.w3.org/ns/activitystreams' };

const routes: Record<string, http.RequestListener> = {
	'/rss': (_, res) => res.end(RSS),
	// Mimics Rails, which answers with HTML when the Accept list contains */*.
	'/rails': (req, res) => res.end(req.headers.accept?.includes('*/*') ? '<!doctype html>' : RSS),
	// Like mastodon.social: ActivityStreams needs a signature, other types do not.
	'/signed': (req, res) => {
		if (req.headers.accept?.includes('activity+json')) res.writeHead(401).end();
		else res.end(RSS);
	},
	'/gzip': (_, res) => res.setHeader('content-encoding', 'gzip').end(gzipSync(RSS)),
	'/bomb': (_, res) => res.setHeader('content-encoding', 'gzip').end(gzipSync(Buffer.alloc(11 * 1024 * 1024))),
	'/redirect': (_, res) => res.writeHead(302, { location: '/rss' }).end(),
	'/loop': (_, res) => res.writeHead(302, { location: '/loop' }).end(),
	'/to-private': (_, res) => res.writeHead(302, { location: 'http://127.0.0.2/' }).end(),
	'/to-file': (_, res) => res.writeHead(302, { location: 'file:///etc/passwd' }).end(),
	'/page': (_, res) =>
		res.end(`<!doctype html><link rel="alternate" type="application/rss+xml" href="/missing">
			<link rel=alternate type=application/rss+xml href=/rss>`),
	'/plain': (_, res) => res.end('<!doctype html><p>no feed</p>'),
	'/actor': (_, res) => res.end(JSON.stringify({ ...AS2, type: 'Person', name: 'Alice', outbox: `${origin}/outbox` })),
	'/outbox': (_, res) => res.end(JSON.stringify({ ...AS2, type: 'OrderedCollection', first: `${origin}/p1` })),
	'/p1': (_, res) =>
		res.end(JSON.stringify({ ...AS2, type: 'OrderedCollectionPage', orderedItems: [{ type: 'Note', id: 'n1', content: 'hi' }] })),
	'/endless': (_, res) => {
		endless++;
		res.end(JSON.stringify({ ...AS2, type: 'OrderedCollectionPage', next: `${origin}/endless` }));
	},
};

let endless = 0;
let origin = '';
const local = { allowAddress: (ip: string) => ip === '127.0.0.1' };
const server = http.createServer((req, res) => {
	const route = routes[req.url ?? ''];
	if (route) route(req, res);
	else res.writeHead(404).end();
});
before(async () => {
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

const fails = (path: string, message: RegExp, options = local) =>
	assert.rejects(fetchDocument(new URL(path, origin).href, options), (error) => {
		assert.ok(error instanceof FeedFetchError);
		assert.match(error.message, message);
		return true;
	});

test('only public addresses are allowed', () => {
	for (const ip of ['8.8.8.8', '172.32.0.1', '2606:4700::1111']) assert.equal(isPublicAddress(ip), true, ip);
	for (const ip of [
		'127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.0.1', '169.254.169.254', '100.64.0.1', '0.0.0.0',
		'::1', '::', '::ffff:127.0.0.1', '::ffff:8.8.8.8', 'fe80::1', 'fd00::1', '64:ff9b::7f00:1', '2002:7f00:1::', 'nonsense',
	]) assert.equal(isPublicAddress(ip), false, ip);
});

test('private targets are refused by default: literal, disguised literal, hostname', async () => {
	const { port } = new URL(origin);
	for (const host of ['127.0.0.1', '2130706433', '[::1]', '[::ffff:127.0.0.1]', 'localhost']) {
		await fails(`http://${host}:${port}/rss`, /not allowed/, {} as typeof local);
	}
});

test('redirects are followed, limited and re-checked', async () => {
	assert.equal((await fetchDocument(`${origin}/redirect`, local)).url, `${origin}/rss`);
	await fails('/loop', /Too many redirects/);
	await fails('/to-private', /not allowed/);
	await fails('/to-file', /Only http/);
});

test('hostnames resolve through the address check', async () => {
	const url = `${origin.replace('127.0.0.1', 'localhost')}/rss`;
	assert.equal((await fetchDocument(url, local)).text, RSS);
});

test('compression, size limit and error status', async () => {
	assert.equal((await fetchDocument(`${origin}/gzip`, local)).text, RSS);
	await fails('/bomb', /too large/);
	await fails('/missing', /404/);
});

test('charset: BOM, header, XML declaration, meta, unknown label', () => {
	const korean = Buffer.from([0xc7, 0xd1, 0xb1, 0xdb]); // "한글" in EUC-KR
	const after_ = (prefix: string) => Buffer.concat([Buffer.from(prefix), korean]);
	assert.equal(decode(korean, 'text/xml; charset=euc-kr'), '한글');
	assert.match(decode(after_('<?xml version="1.0" encoding="EUC-KR"?>')), /한글$/);
	assert.match(decode(after_('<meta charset="euc-kr">')), /한글$/);
	assert.equal(decode(Buffer.from('\ufeff한글'), 'text/xml; charset=euc-kr'), '한글');
	assert.equal(decode(Buffer.from('한글'), 'text/xml; charset=nope'), '한글');
});

test('discovery: feed links only, resolved, unescaped, without duplicates', () => {
	const html = `
		<link rel="stylesheet" href="/a.css">
		<LINK REL='Alternate' TYPE='application/rss+xml' HREF='/feed?a=1&amp;b=2'>
		<link rel="alternate" type="application/rss+xml" href="/feed?a=1&amp;b=2">
		<link rel="alternate" type="application/json" href="/wp-json/1">
		<link rel="alternate" hreflang="ko" href="/ko">
		<link href="https://social.example/users/a" rel="alternate" type="application/activity+json">`;
	assert.deepEqual(discoverFeeds(html, 'https://example.com/blog/'), [
		'https://example.com/feed?a=1&b=2',
		'https://social.example/users/a',
	]);
});

test('loadFeed: direct feed, web page with a dead first link, page without a feed', async () => {
	assert.equal((await loadFeed(`${origin}/rss`, local)).feedUrl, `${origin}/rss`);
	assert.equal((await loadFeed(`${origin}/rails`, local)).feed.title, 'R');
	assert.equal((await loadFeed(`${origin}/signed`, local)).feed.title, 'R');
	const found = await loadFeed(`${origin}/page`, local);
	assert.equal(found.feedUrl, `${origin}/rss`);
	assert.equal(found.feed.items.length, 1);
	await assert.rejects(loadFeed(`${origin}/plain`, local), FeedParseError);
});

test('loadFeed: follows actor -> outbox -> page, and stops', async () => {
	const { feed, feedUrl } = await loadFeed(`${origin}/actor`, local);
	assert.equal(feedUrl, `${origin}/actor`);
	assert.equal(feed.title, 'Alice');
	assert.deepEqual(feed.items.map((i) => i.id), ['n1']);
	await loadFeed(`${origin}/endless`, local);
	assert.equal(endless, 3);
});
