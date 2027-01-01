import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, test } from 'node:test';
import { openDatabase } from './db.ts';
import { pollDue, subscribe } from './poll.ts';
import * as store from './store.ts';

const local = { allowAddress: (ip: string) => ip === '127.0.0.1' };
const START = new Date('2024-06-01T00:00:00Z');
const at = (minutes: number) => new Date(START.getTime() + minutes * 60_000);
const AS2 = { '@context': 'https://www.w3.org/ns/activitystreams' };

let origin = '';
let hits: Record<string, number> = {};
let routes: Record<string, http.RequestListener> = {};
const server = http.createServer((req, res) => {
	const path = req.url ?? '';
	hits[path] = (hits[path] ?? 0) + 1;
	const route = routes[path];
	if (route) route(req, res);
	else res.writeHead(404).end();
});
before(async () => {
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());
beforeEach(() => {
	hits = {};
	routes = {};
});

const rss = (...titles: string[]) =>
	`<rss><channel><title>R</title>${titles.map((t) => `<item><title>${t}</title><guid>${t}</guid></item>`).join('')}</channel></rss>`;
const json = (body: object): http.RequestListener => (_, res) => res.end(JSON.stringify({ ...AS2, ...body }));

test('subscribe stores the feed once; polling waits for the interval and adds new items', async () => {
	const db = openDatabase(':memory:');
	routes['/rss'] = (_, res) => res.end(rss('one'));
	const id = await subscribe(db, `${origin}/rss`, null, local, START);
	assert.equal(await subscribe(db, `${origin}/rss`, null, local, START), id);
	assert.deepEqual(store.listFeeds(db).map((f) => [f.title, f.unread]), [['R', 1]]);

	routes['/rss'] = (_, res) => res.end(rss('two', 'one'));
	await pollDue(db, local, at(29));
	assert.equal(hits['/rss'], 2);
	await pollDue(db, local, at(30));
	assert.equal(hits['/rss'], 3);
	assert.deepEqual(store.listItems(db).map((i) => i.title), ['two', 'one']);
});

test('a failed subscription stores nothing', async () => {
	const db = openDatabase(':memory:');
	await assert.rejects(subscribe(db, `${origin}/missing`, null, local, START));
	assert.deepEqual(store.listFeeds(db), []);
});

test('unchanged feeds are not downloaded again', async () => {
	const db = openDatabase(':memory:');
	let notModified = 0;
	routes['/rss'] = (req, res) => {
		if (req.headers['if-none-match'] === '"v1"' && req.headers['if-modified-since'] === 'yesterday') {
			notModified++;
			res.writeHead(304).end();
		} else res.writeHead(200, { etag: '"v1"', 'last-modified': 'yesterday' }).end(rss('one'));
	};
	await subscribe(db, `${origin}/rss`, null, local, START);
	await pollDue(db, local, at(30));
	await pollDue(db, local, at(60));
	assert.equal(notModified, 2);
	assert.equal(store.listFeeds(db)[0]!.error, null);
});

test('failures back off, are reported, do not affect other feeds, and clear on success', async () => {
	const db = openDatabase(':memory:');
	const ok: http.RequestListener = (_, res) => res.end(rss('one'));
	routes['/a'] = ok;
	routes['/b'] = ok;
	const a = await subscribe(db, `${origin}/a`, null, local, START);
	await subscribe(db, `${origin}/b`, null, local, START);
	const errorOf = () => store.listFeeds(db).find((f) => f.id === a)!.error;

	delete routes['/a'];
	routes['/b'] = (_, res) => res.end(rss('new', 'one'));
	await pollDue(db, local, at(30));
	assert.match(errorOf()!, /404/);
	assert.ok(store.listItems(db).some((i) => i.title === 'new'));

	// First failure doubles the interval: due again at 30 + 60.
	const before_ = hits['/a'];
	await pollDue(db, local, at(89));
	assert.equal(hits['/a'], before_);
	routes['/a'] = ok;
	await pollDue(db, local, at(90));
	assert.equal(errorOf(), null);
});

test('ActivityStreams: boosts and author names are looked up once', async () => {
	const db = openDatabase(':memory:');
	const alice = `${origin}/alice`;
	const bob = `${origin}/bob`;
	routes['/alice'] = json({ type: 'Person', name: 'Alice', outbox: `${origin}/outbox` });
	routes['/bob'] = json({ type: 'Person', name: 'Bob', outbox: `${origin}/none` });
	routes['/outbox'] = json({
		type: 'OrderedCollection',
		orderedItems: [
			{ type: 'Announce', id: 'boost-1', actor: alice, published: '2024-05-03T00:00:00Z', object: `${origin}/note` },
			{ type: 'Announce', id: 'boost-2', actor: alice, published: '2024-05-02T00:00:00Z', object: `${origin}/gone` },
			{ type: 'Create', actor: alice, published: '2024-05-01T00:00:00Z', object: { type: 'Note', id: 'n', content: 'mine', attributedTo: alice } },
		],
	});
	routes['/note'] = json({ type: 'Note', id: `${origin}/note`, url: `${origin}/@bob/1`, content: 'boosted', attributedTo: bob });

	await subscribe(db, alice, null, local, START);
	const check = () => {
		const [boost, gone, own] = store.listItems(db);
		assert.equal(boost!.contentHtml, 'boosted');
		assert.equal(boost!.author, 'Bob');
		assert.equal(boost!.url, `${origin}/@bob/1`);
		assert.equal(boost!.date, '2024-05-03T00:00:00.000Z');
		assert.equal(gone!.url, `${origin}/gone`);
		assert.equal(own!.author, 'Alice');
	};
	check();
	await pollDue(db, local, at(30));
	check();
	assert.deepEqual([hits['/note'], hits['/gone'], hits['/bob'], hits['/outbox']], [1, 1, 1, 2]);
});

test('ActivityStreams: subscribing does not wait for slow servers of boosted posts', async () => {
	const db = openDatabase(':memory:');
	let release = () => {};
	routes['/outbox'] = json({ type: 'OrderedCollection', orderedItems: [{ type: 'Announce', id: 'b', object: `${origin}/slow` }] });
	routes['/slow'] = (req, res) => {
		release = () => json({ type: 'Note', content: 'late' })(req, res);
	};
	const started = Date.now();
	await subscribe(db, `${origin}/outbox`, null, local, START);
	assert.ok(Date.now() - started < 6000);
	assert.equal(store.listItems(db).length, 1);
	release();
	for (let i = 0; i < 50 && !store.listItems(db)[0]!.contentHtml; i++) await new Promise((r) => setTimeout(r, 20));
	assert.equal(store.listItems(db)[0]!.contentHtml, 'late');
});

test('ActivityStreams: a temporary failure is retried, a refusal is not', async () => {
	const db = openDatabase(':memory:');
	routes['/outbox'] = json({
		type: 'OrderedCollection',
		orderedItems: [
			{ type: 'Announce', id: 'b1', object: `${origin}/flaky` },
			{ type: 'Announce', id: 'b2', object: `${origin}/refused` },
		],
	});
	routes['/flaky'] = (_, res) => res.writeHead(503).end();
	routes['/refused'] = (_, res) => res.writeHead(401).end();
	await subscribe(db, `${origin}/outbox`, null, local, START);
	const refused = hits['/refused'];
	routes['/flaky'] = json({ type: 'Note', content: 'back' });
	await pollDue(db, local, at(30));
	assert.ok(store.listItems(db).some((i) => i.contentHtml === 'back'));
	assert.equal(hits['/refused'], refused);
});
