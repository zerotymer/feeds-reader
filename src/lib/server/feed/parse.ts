import { createHash } from 'node:crypto';
import { DOMParser, XMLSerializer, type Element } from '@xmldom/xmldom';

export type FeedFormat = 'rss' | 'atom' | 'jsonfeed' | 'activitystreams';

export interface Attachment {
	url: string;
	type?: string;
	size?: number;
}

export interface FeedItem {
	/** Stable within a feed, not globally unique. */
	id: string;
	url?: string;
	/** Plain text. */
	title?: string;
	/** UNTRUSTED HTML: sanitize before display. Relative URLs are not resolved. */
	contentHtml?: string;
	contentText?: string;
	/** Plain text. For ActivityStreams this is often a content warning. */
	summary?: string;
	author?: string;
	/** ISO 8601. */
	publishedAt?: string;
	updatedAt?: string;
	attachments: Attachment[];
}

export interface Feed {
	format: FeedFormat;
	title?: string;
	description?: string;
	homeUrl?: string;
	/**
	 * Next document to fetch. An ActivityStreams actor or collection may have no
	 * items of its own and only point here (actor -> outbox -> first page).
	 */
	nextUrl?: string;
	items: FeedItem[];
}

export class FeedParseError extends Error {
	override name = 'FeedParseError';
}

/** Detects the format from the content (not the MIME type, which is often wrong). */
export function parseFeed(source: string, feedUrl: string): Feed {
	const text = source.trim(); // also strips a BOM
	if (text.startsWith('{')) return parseJson(text, feedUrl);
	if (text.startsWith('<')) return parseXml(text, feedUrl);
	throw new FeedParseError('Not an XML or JSON document');
}

// --- Shared helpers ---

type Draft = Omit<FeedItem, 'id'> & { id?: string };

/** Drops empty items and fills in a missing id, which read state depends on. */
function finish(drafts: Draft[]): FeedItem[] {
	return drafts.flatMap((d) => {
		const body = d.title ?? d.contentHtml ?? d.contentText ?? d.summary;
		if (!d.url && !body && !d.attachments.length) return [];
		const id =
			d.id ??
			d.url ??
			createHash('sha256')
				.update(JSON.stringify([d.title, d.publishedAt, d.contentHtml, d.contentText, d.summary, d.attachments]))
				.digest('hex');
		return [{ ...d, id }];
	});
}

/** Resolves a URL; anything but http(s), such as javascript:, is dropped. */
function httpUrl(value: string | undefined, base: string): string | undefined {
	if (!value || !URL.canParse(value, base)) return undefined;
	const url = new URL(value, base);
	return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined;
}

// ponytail: Date parsing; zone names it does not know (e.g. KST) yield undefined.
function isoDate(value: string | undefined): string | undefined {
	const date = new Date(value ?? NaN);
	return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function attachment(url: string | undefined, type?: string, size?: string): Attachment[] {
	if (!url) return [];
	const bytes = Number(size);
	return [{ url, type, size: bytes > 0 && Number.isFinite(bytes) ? bytes : undefined }];
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

// ponytail: common entities only; use a full table if others show up in titles.
export function decodeEntities(value: string): string {
	return value.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w{2,8}));/gi, (match, dec, hex, name) => {
		if (name) return ENTITIES[name] ?? match;
		const code = dec ? Number(dec) : parseInt(hex, 16);
		return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
	});
}

/** For display as text only. This is NOT a sanitizer. */
export function htmlToText(html: string | undefined): string | undefined {
	if (!html) return undefined;
	const stripped = html.replace(/<\/?(?:br|p|div|li|h[1-6])\b[^<>]*>/gi, ' ').replace(/<[^<>]*>/g, '');
	return decodeEntities(stripped).replace(/\s+/g, ' ').trim() || undefined;
}

// --- RSS and Atom ---

const ATOM = 'http://www.w3.org/2005/Atom';
const CONTENT = 'http://purl.org/rss/1.0/modules/content/';
const DC = 'http://purl.org/dc/elements/1.1/';
const MEDIA = 'http://search.yahoo.com/mrss/';
const XML = 'http://www.w3.org/XML/1998/namespace';

function parseXml(text: string, feedUrl: string): Feed {
	let root: Element | null;
	try {
		root = new DOMParser({
			// Prefixes that feeds commonly use without declaring them.
			xmlns: { content: CONTENT, dc: DC, atom: ATOM, media: MEDIA },
			// Recoverable errors are tolerated; fatal ones still throw.
			onError: () => {},
		}).parseFromString(text, 'text/xml').documentElement;
	} catch (cause) {
		throw new FeedParseError('Malformed XML', { cause });
	}
	if (root?.localName === 'feed' && root.namespaceURI === ATOM) return parseAtom(root, feedUrl);
	if (root?.localName === 'rss' || root?.localName === 'RDF') return parseRss(root, feedUrl);
	throw new FeedParseError(`Unsupported XML root element: ${root?.nodeName}`);
}

/** Direct children by name; without a namespace, only unprefixed ones (so not itunes:title). */
function children(el: Element, name: string, ns?: string): Element[] {
	return Array.from(el.childNodes).filter((node): node is Element => {
		const child = node as Element;
		return child.nodeType === 1 && child.localName === name && (ns ? child.namespaceURI === ns : !child.prefix);
	});
}

function childText(el: Element, name: string, ns?: string): string | undefined {
	return children(el, name, ns)[0]?.textContent?.trim() || undefined;
}

function parseRss(root: Element, feedUrl: string): Feed {
	const channel = children(root, 'channel')[0];
	if (!channel) throw new FeedParseError('RSS feed has no channel');
	const homeUrl = httpUrl(childText(channel, 'link'), feedUrl);
	const base = homeUrl ?? feedUrl;
	// RSS 1.0 (RDF) puts items next to the channel instead of inside it.
	const items = [...children(channel, 'item'), ...children(root, 'item')];
	const title = (el: Element) => decodeEntities(childText(el, 'title') ?? '') || undefined;

	return {
		format: 'rss',
		title: title(channel),
		description: htmlToText(childText(channel, 'description')),
		homeUrl,
		items: finish(
			items.map((item) => {
				const guid = children(item, 'guid')[0];
				const id = guid?.textContent?.trim() || undefined;
				const permalink = id && /^https?:/i.test(id) && guid?.getAttribute('isPermaLink') !== 'false' ? id : undefined;
				const encoded = childText(item, 'encoded', CONTENT);
				const description = childText(item, 'description');
				return {
					id,
					url: httpUrl(childText(item, 'link') ?? permalink, base),
					title: title(item),
					contentHtml: encoded ?? description,
					summary: encoded ? htmlToText(description) : undefined,
					author: childText(item, 'creator', DC) ?? childText(item, 'author'),
					publishedAt: isoDate(childText(item, 'pubDate') ?? childText(item, 'date', DC)),
					attachments: children(item, 'enclosure').flatMap((e) =>
						attachment(
							httpUrl(e.getAttribute('url') ?? undefined, base),
							e.getAttribute('type') || undefined,
							e.getAttribute('length') ?? undefined,
						),
					),
				};
			}),
		),
	};
}

function xmlBase(el: Element, feedUrl: string): string {
	const chain: string[] = [];
	for (let node: Element | null = el; node?.nodeType === 1; node = node.parentNode as Element | null) {
		const base = node.getAttributeNS(XML, 'base');
		if (base) chain.unshift(base);
	}
	return chain.reduce((base, next) => httpUrl(next, base) ?? base, feedUrl);
}

/** Reads an Atom text construct or content element. */
function atomText(el: Element | undefined): { html?: string; text?: string } {
	if (!el) return {};
	const type = (el.getAttribute('type') || 'text').toLowerCase();
	const value = el.textContent?.trim() || undefined;
	if (type === 'html' || type === 'text/html') return { html: value };
	if (type === 'xhtml' || type === 'application/xhtml+xml') {
		const serializer = new XMLSerializer();
		const html = Array.from(el.childNodes, (node) => serializer.serializeToString(node)).join('').trim();
		return { html: html || undefined };
	}
	// Anything else is media (e.g. base64) that cannot be shown as text.
	return type.startsWith('text') ? { text: value } : {};
}

function parseAtom(root: Element, feedUrl: string): Feed {
	const plain = (el: Element, name: string) => {
		const { html, text } = atomText(children(el, name, ATOM)[0]);
		return text ?? htmlToText(html);
	};
	const links = (el: Element, rel: string) =>
		children(el, 'link', ATOM).filter((link) => (link.getAttribute('rel') || 'alternate') === rel);
	const href = (link: Element | undefined) =>
		link && httpUrl(link.getAttribute('href') || undefined, xmlBase(link, feedUrl));
	const alternate = (el: Element) => {
		const all = links(el, 'alternate');
		return href(all.find((link) => link.getAttribute('type') === 'text/html') ?? all[0]);
	};
	const author = (el: Element) => {
		const person = children(el, 'author', ATOM)[0];
		return person && childText(person, 'name', ATOM);
	};

	return {
		format: 'atom',
		title: plain(root, 'title'),
		description: plain(root, 'subtitle'),
		homeUrl: alternate(root),
		nextUrl: href(links(root, 'next')[0]),
		items: finish(
			children(root, 'entry', ATOM).map((entry) => {
				const content = atomText(children(entry, 'content', ATOM)[0]);
				const updatedAt = isoDate(childText(entry, 'updated', ATOM));
				// YouTube puts the video description here and has no content element.
				const media = children(entry, 'group', MEDIA)[0];
				return {
					id: childText(entry, 'id', ATOM),
					url: alternate(entry),
					title: plain(entry, 'title'),
					contentHtml: content.html,
					contentText: content.text ?? (content.html ? undefined : media && childText(media, 'description', MEDIA)),
					summary: plain(entry, 'summary'),
					author: author(entry) ?? author(root),
					publishedAt: isoDate(childText(entry, 'published', ATOM)) ?? updatedAt,
					updatedAt,
					attachments: links(entry, 'enclosure').flatMap((link) =>
						attachment(href(link), link.getAttribute('type') || undefined, link.getAttribute('length') ?? undefined),
					),
				};
			}),
		),
	};
}

// --- JSON Feed and ActivityStreams 2.0 ---

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

/** JSON-LD and JSON Feed 1.0/1.1 both mix single values and arrays. */
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : value == null ? [] : [value]);

function str(value: unknown): string | undefined {
	if (typeof value === 'number') return String(value);
	return typeof value === 'string' ? value.trim() || undefined : undefined;
}

function parseJson(text: string, feedUrl: string): Feed {
	let doc: Json;
	try {
		doc = JSON.parse(text);
	} catch (cause) {
		throw new FeedParseError('Malformed JSON', { cause });
	}
	if (/^https?:\/\/jsonfeed\.org\/version\//.test(str(doc.version) ?? '')) return parseJsonFeed(doc, feedUrl);
	const contexts = list(doc['@context']);
	if (contexts.some((c) => typeof c === 'string' && /^https?:\/\/www\.w3\.org\/ns\/activitystreams#?$/.test(c))) {
		return parseActivityStreams(doc, feedUrl);
	}
	throw new FeedParseError('JSON is neither JSON Feed nor ActivityStreams 2.0');
}

function parseJsonFeed(doc: Json, feedUrl: string): Feed {
	const author = (value: Json) =>
		list(value.authors ?? value.author)
			.flatMap((a) => (isObject(a) ? (str(a.name) ?? []) : []))
			.join(', ') || undefined;

	return {
		format: 'jsonfeed',
		title: str(doc.title),
		description: str(doc.description),
		homeUrl: httpUrl(str(doc.home_page_url), feedUrl),
		nextUrl: httpUrl(str(doc.next_url), feedUrl),
		items: finish(
			list(doc.items)
				.filter(isObject)
				.map((item) => ({
					id: str(item.id),
					url: httpUrl(str(item.url) ?? str(item.external_url), feedUrl),
					title: str(item.title),
					contentHtml: str(item.content_html),
					contentText: str(item.content_text),
					summary: str(item.summary),
					author: author(item) ?? author(doc),
					publishedAt: isoDate(str(item.date_published)),
					updatedAt: isoDate(str(item.date_modified)),
					attachments: list(item.attachments)
						.filter(isObject)
						.flatMap((a) => attachment(httpUrl(str(a.url), feedUrl), str(a.mime_type), str(a.size_in_bytes))),
				})),
		),
	};
}

function parseActivityStreams(doc: Json, feedUrl: string): Feed {
	/** A reference is a URL string, an object with an id, or a Link with an href. */
	const ref = (value: unknown) =>
		httpUrl(isObject(value) ? (str(value.href) ?? str(value.id)) : str(value), feedUrl);
	const text = (obj: Json, key: string) => {
		const map = obj[`${key}Map`];
		return str(obj[key]) ?? (isObject(map) ? str(Object.values(map)[0]) : undefined);
	};
	const page = (obj: Json) => {
		const urls = list(obj.url);
		return ref(urls.find((u) => isObject(u) && u.mediaType === 'text/html') ?? urls[0]);
	};
	const feed = {
		format: 'activitystreams' as const,
		title: text(doc, 'name') ?? str(doc.preferredUsername),
		description: htmlToText(text(doc, 'summary')),
		homeUrl: page(doc),
	};

	if (doc.outbox) return { ...feed, nextUrl: ref(doc.outbox), items: [] };
	if (!list(doc.type).some((t) => /^(Ordered)?Collection(Page)?$/.test(String(t)))) {
		throw new FeedParseError('ActivityStreams document is neither a collection nor an actor');
	}

	// A collection holds its items itself, in an embedded first page, or behind a link.
	const entriesOf = (obj: Json) => list(obj.orderedItems ?? obj.items);
	const embedded = !entriesOf(doc).length && isObject(doc.first) && entriesOf(doc.first).length ? doc.first : undefined;
	const source = embedded ?? doc;
	const nextUrl = ref(source.next) ?? (embedded || entriesOf(doc).length ? undefined : ref(doc.first));

	const toDraft = (entry: unknown): Draft[] => {
		let object = entry;
		let activity: Json | undefined;
		if (isObject(entry) && entry.object !== undefined) {
			// Likes, follows, deletes and so on are not readable posts.
			if (!list(entry.type).some((t) => t === 'Create' || t === 'Announce' || t === 'Update')) return [];
			activity = entry;
			object = list(entry.object)[0];
		}
		const announce = activity !== undefined && list(activity.type).includes('Announce');
		// A boost is its own item: it has its own id and date.
		const activityId = announce ? str(activity?.id) : undefined;
		const activityDate = isoDate(str(activity?.published));
		if (!isObject(object)) {
			// Only a reference: keep the link so that the post can be opened.
			const url = ref(object);
			return url ? [{ id: activityId ?? url, url, publishedAt: activityDate, attachments: [] }] : [];
		}
		const post = object;
		const by = list(post.attributedTo ?? activity?.actor)[0];
		const content = text(post, 'content');
		const isHtml = (str(post.mediaType) ?? 'text/html') === 'text/html';
		const published = isoDate(str(post.published));
		return [
			{
				id: activityId ?? str(post.id),
				url: page(post) ?? ref(post.id),
				title: text(post, 'name'),
				contentHtml: isHtml ? content : undefined,
				contentText: isHtml ? undefined : content,
				summary: htmlToText(text(post, 'summary')),
				author: isObject(by) ? (text(by, 'name') ?? str(by.preferredUsername) ?? str(by.id)) : str(by),
				publishedAt: announce ? (activityDate ?? published) : (published ?? activityDate),
				updatedAt: isoDate(str(post.updated)),
				attachments: list(post.attachment)
					.filter(isObject)
					.flatMap((a) => attachment(page(a) ?? httpUrl(str(a.href), feedUrl), str(a.mediaType))),
			},
		];
	};

	return { ...feed, nextUrl, items: finish(entriesOf(source).flatMap(toDraft)) };
}
