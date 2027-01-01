import type { DatabaseSync } from 'node:sqlite';
import { FeedFetchError, fetchDocument, type FetchOptions } from './feed/fetch.ts';
import { loadFeed, type LoadedFeed } from './feed/load.ts';
import { type FeedItem, FeedParseError, parseFeed } from './feed/parse.ts';
import { saveItems } from './store.ts';

const MINUTE = 60_000;
const INTERVAL = 30 * MINUTE;
const MAX_BACKOFF = 24 * 60 * MINUTE;
const CONCURRENCY = 5;
/** Extra ActivityStreams lookups per feed and poll; the rest wait for the next poll. */
const MAX_LOOKUPS = 20;
/** How long subscribing waits for those lookups before they continue in the background. */
const LOOKUP_WAIT = 3000;

const later = (now: Date, ms: number) => new Date(now.getTime() + ms).toISOString();
const isFeedError = (error: unknown): error is Error =>
	error instanceof FeedFetchError || error instanceof FeedParseError;

/** Subscribes to a feed or web page URL. Returns the existing feed if already subscribed. */
export async function subscribe(
	db: DatabaseSync,
	url: string,
	folderId: number | null = null,
	options: FetchOptions = {},
	now = new Date(),
): Promise<number> {
	const loaded = await loadFeed(url, options);
	db.prepare('INSERT INTO feed (url, folder_id, next_fetch_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING').run(
		loaded.feedUrl,
		folderId,
		later(now, INTERVAL),
	);
	const { id } = db.prepare('SELECT id FROM feed WHERE url = ?').get(loaded.feedUrl) as { id: number };
	saveFeed(db, id, loaded, now);
	const lookups = lookUpReferences(db, id, options).catch((error) => console.error('Lookup failed', error));
	await Promise.race([lookups, new Promise((resolve) => setTimeout(resolve, LOOKUP_WAIT).unref())]);
	return id;
}

/** Fetches every feed that is due. One failing feed does not affect the others. */
export async function pollDue(db: DatabaseSync, options: FetchOptions = {}, now = new Date()): Promise<void> {
	const due = db
		.prepare('SELECT id, url, etag, last_modified, failures FROM feed WHERE next_fetch_at <= ? ORDER BY next_fetch_at')
		.all(now.toISOString()) as unknown as DueFeed[];
	await forEachLimit(due, (feed) => pollFeed(db, feed, options, now));
}

/** Polls once a minute until the returned function is called. */
export function startPolling(db: DatabaseSync): () => void {
	let running = false;
	const tick = async () => {
		if (running) return;
		running = true;
		try {
			await pollDue(db);
		} catch (error) {
			console.error('Polling failed', error);
		} finally {
			running = false;
		}
	};
	void tick();
	const timer = setInterval(tick, MINUTE);
	timer.unref(); // do not keep the process alive during shutdown
	return () => clearInterval(timer);
}

interface DueFeed {
	id: number;
	url: string;
	etag: string | null;
	last_modified: string | null;
	failures: number;
}

async function pollFeed(db: DatabaseSync, feed: DueFeed, options: FetchOptions, now: Date): Promise<void> {
	try {
		const validators = { etag: feed.etag ?? undefined, lastModified: feed.last_modified ?? undefined };
		const loaded = await loadFeed(feed.url, { ...options, validators });
		// The user may have unsubscribed in the meantime.
		if (!db.prepare('SELECT 1 FROM feed WHERE id = ?').get(feed.id)) return;
		saveFeed(db, feed.id, loaded, now);
	} catch (error) {
		if (error instanceof FeedFetchError && error.status === 304) {
			db.prepare('UPDATE feed SET next_fetch_at = ?, failures = 0, error = NULL WHERE id = ?').run(
				later(now, INTERVAL),
				feed.id,
			);
		} else {
			if (!isFeedError(error)) console.error(`Unexpected error in feed ${feed.id}`, error);
			const delay = Math.min(INTERVAL * 2 ** (feed.failures + 1), MAX_BACKOFF);
			db.prepare('UPDATE feed SET next_fetch_at = ?, failures = failures + 1, error = ? WHERE id = ?').run(
				later(now, delay),
				isFeedError(error) ? error.message : 'Internal error',
				feed.id,
			);
			return;
		}
	}
	await lookUpReferences(db, feed.id, options);
}

// ponytail: only the newest page is stored, so posts beyond it are missed if a feed
// publishes more than a page per interval. Follow nextUrl until a known id if that matters.
function saveFeed(db: DatabaseSync, id: number, { feed, validators }: LoadedFeed, now: Date): void {
	saveItems(db, id, feed, now);
	db.prepare(
		`UPDATE feed SET title = ?, home_url = ?, etag = ?, last_modified = ?, next_fetch_at = ?, failures = 0, error = NULL
		WHERE id = ?`,
	).run(
		feed.title ?? null,
		feed.homeUrl ?? null,
		validators.etag ?? null,
		validators.lastModified ?? null,
		later(now, INTERVAL),
		id,
	);
}

/** Fetches boosted posts and author names that an ActivityStreams feed gives only as URLs. */
async function lookUpReferences(db: DatabaseSync, feedId: number, options: FetchOptions): Promise<void> {
	const boosts = db
		.prepare('SELECT id, url FROM item WHERE feed_id = ? AND pending = 1 ORDER BY date DESC LIMIT ?')
		.all(feedId, MAX_LOOKUPS) as { id: number; url: string }[];
	await forEachLimit(boosts, async ({ id, url }) => {
		const post = await lookUp(url, options, parsePost);
		if (post === undefined) return;
		if (post === null) {
			db.prepare('UPDATE item SET pending = 0 WHERE id = ?').run(id);
			return;
		}
		db.prepare(
			`UPDATE item SET pending = 0, url = ?, title = ?, content_html = ?, content_text = ?, summary = ?, author = ?,
				attachments = ? WHERE id = ?`,
		).run(
			post.url ?? url,
			post.title ?? null,
			post.contentHtml ?? null,
			post.contentText ?? null,
			post.summary ?? null,
			post.author ?? null,
			JSON.stringify(post.attachments),
			id,
		);
	});

	// ponytail: names are never refreshed; add a timestamp to actor if stale names matter.
	const actors = db
		.prepare(
			`SELECT DISTINCT author AS url FROM item JOIN feed ON feed.id = feed_id
			WHERE feed_id = ? AND author LIKE 'http%://%' AND author NOT IN (SELECT url FROM actor) LIMIT ?`,
		)
		.all(feedId, MAX_LOOKUPS) as { url: string }[];
	await forEachLimit(actors, async ({ url }) => {
		const name = await lookUp(url, options, (text, base) => parseFeed(text, base).title);
		if (name !== undefined) db.prepare('INSERT OR IGNORE INTO actor (url, name) VALUES (?, ?)').run(url, name);
	});
}

/** Returns null when a retry would not help, undefined when it might. */
async function lookUp<T>(
	url: string,
	options: FetchOptions,
	parse: (text: string, url: string) => T | undefined,
): Promise<T | null | undefined> {
	try {
		const doc = await fetchDocument(url, options);
		return parse(doc.text, doc.url) ?? null;
	} catch (error) {
		if (!isFeedError(error)) throw error;
		const status = error instanceof FeedFetchError ? error.status : 0;
		const mayRecover = status === undefined || status === 429 || status >= 500;
		return mayRecover ? undefined : null;
	}
}

/** Parses a single post by treating it as a collection of one. */
function parsePost(text: string, url: string): FeedItem | undefined {
	let post: unknown;
	try {
		post = JSON.parse(text);
	} catch {
		return undefined; // usually an HTML page
	}
	const collection = { '@context': 'https://www.w3.org/ns/activitystreams', type: 'Collection', items: [post] };
	return parseFeed(JSON.stringify(collection), url).items[0];
}

async function forEachLimit<T>(items: T[], run: (item: T) => Promise<void>): Promise<void> {
	const queue = items.values();
	await Promise.all(
		Array.from({ length: CONCURRENCY }, async () => {
			for (const item of queue) await run(item);
		}),
	);
}
