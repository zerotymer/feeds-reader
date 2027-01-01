import { FeedFetchError, fetchDocument, type FetchedDocument, type FetchOptions, type Validators } from './fetch.ts';
import { decodeEntities, type Feed, FeedParseError, parseFeed } from './parse.ts';

// Enough for actor -> outbox -> first page.
const MAX_DOCUMENTS = 3;
const MAX_CANDIDATES = 3;

export interface LoadedFeed {
	/** URL to subscribe to; differs from the input when discovered from a web page. */
	feedUrl: string;
	feed: Feed;
	/** Pass these to the next loadFeed() call for the same feedUrl. */
	validators: Validators;
}

/** Loads a feed from its own URL or from a web page that advertises one. */
export async function loadFeed(url: string, { validators, ...options }: FetchOptions = {}): Promise<LoadedFeed> {
	const doc = await fetchDocument(url, { ...options, validators });
	let failure: unknown;
	let feed: Feed | undefined;
	try {
		feed = parseFeed(doc.text, doc.url);
	} catch (error) {
		if (!(error instanceof FeedParseError)) throw error;
		failure = error;
	}
	if (feed) return finish(url, doc, feed, options);

	for (const feedUrl of discoverFeeds(doc.text, doc.url).slice(0, MAX_CANDIDATES)) {
		try {
			const found = await fetchDocument(feedUrl, options);
			return await finish(feedUrl, found, parseFeed(found.text, found.url), options);
		} catch (error) {
			if (!(error instanceof FeedParseError || error instanceof FeedFetchError)) throw error;
			failure = error;
		}
	}
	throw failure;
}

async function finish(feedUrl: string, doc: FetchedDocument, first: Feed, options: FetchOptions): Promise<LoadedFeed> {
	const feed = await followPages(first, options);
	// An unchanged actor or outbox says nothing about the page that holds the posts.
	return { feedUrl, feed, validators: feed === first ? doc.validators : {} };
}

/** ActivityStreams actors and outboxes often hold no posts and only link to them. */
async function followPages(first: Feed, options: FetchOptions): Promise<Feed> {
	let feed = first;
	for (let i = 1; i < MAX_DOCUMENTS; i++) {
		if (feed.format !== 'activitystreams' || feed.items.length || !feed.nextUrl) break;
		const doc = await fetchDocument(feed.nextUrl, options);
		const next = parseFeed(doc.text, doc.url);
		feed = {
			...next,
			title: feed.title ?? next.title,
			description: feed.description ?? next.description,
			homeUrl: feed.homeUrl ?? next.homeUrl,
		};
	}
	return feed;
}

// Plain application/json is left out: WordPress uses it for its REST API.
const FEED_TYPES = /^application\/(?:(?:rss|atom)\+xml|(?:feed|activity)\+json)\b/i;

// ponytail: regex scan of <link> tags; use an HTML parser if real pages defeat it.
export function discoverFeeds(html: string, pageUrl: string): string[] {
	const urls = new Set<string>();
	for (const [tag] of html.matchAll(/<link\b[^<>]*>/gi)) {
		const attrs: Record<string, string> = {};
		for (const [, name, a, b, c] of tag.matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
			attrs[name!.toLowerCase()] ??= decodeEntities(a ?? b ?? c ?? '').trim();
		}
		const isAlternate = attrs.rel?.toLowerCase().split(/\s+/).includes('alternate');
		if (isAlternate && attrs.href && FEED_TYPES.test(attrs.type ?? '') && URL.canParse(attrs.href, pageUrl)) {
			urls.add(new URL(attrs.href, pageUrl).href);
		}
	}
	return [...urls];
}
