import { lookup as dnsLookup } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP, type LookupFunction, setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';
import { pipeline } from 'node:stream/promises';
import { createBrotliDecompress, createGunzip } from 'node:zlib';

// Process-wide. Node's default of 250 ms per address is too short for distant servers.
setDefaultAutoSelectFamilyAttemptTimeout(3000);

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const TIMEOUT_MS = 15_000;

// ActivityStreams comes first: servers such as Mastodon answer with the first type they know.
// Do not add */*: Mastodon (Rails) then ignores this list and sends HTML.
const ACCEPT = [
	'application/activity+json',
	'application/ld+json; profile="https://www.w3.org/ns/activitystreams"',
	'application/feed+json',
	'application/rss+xml',
	'application/atom+xml',
	'application/xml;q=0.9',
	'text/xml;q=0.9',
	'text/html;q=0.8',
].join(', ');

/** For servers that refuse the list above, e.g. because they want signed ActivityPub requests. */
const FALLBACK_ACCEPT = 'application/rss+xml, application/atom+xml, text/html;q=0.8, */*;q=0.1';

export class FeedFetchError extends Error {
	override name = 'FeedFetchError';
	readonly status: number | undefined;
	constructor(message: string, options?: ErrorOptions & { status?: number }) {
		super(message, options);
		this.status = options?.status;
	}
}

export interface FetchOptions {
	/** Decides which IP addresses may be contacted. Defaults to public ones only. */
	allowAddress?: (ip: string) => boolean;
	/** Validators from the previous fetch. An unchanged document fails with status 304. */
	validators?: Validators;
}

export interface Validators {
	etag?: string | undefined;
	lastModified?: string | undefined;
}

export interface FetchedDocument {
	/** Final URL after redirects; the base for relative URLs. */
	url: string;
	text: string;
	validators: Validators;
}

const blocked = new BlockList();
for (const range of [
	'0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12',
	'192.0.0.0/24', '192.0.2.0/24', '192.168.0.0/16', '198.18.0.0/15', '198.51.100.0/24',
	'203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4',
]) {
	const [net, bits] = range.split('/');
	blocked.addSubnet(net!, Number(bits), 'ipv4');
}
// Teredo, documentation and 6to4 ranges, which can embed or stand in for other addresses.
blocked.addSubnet('2001::', 32, 'ipv6');
blocked.addSubnet('2001:db8::', 32, 'ipv6');
blocked.addSubnet('2002::', 16, 'ipv6');
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');

/** False for loopback, LAN, link-local (cloud metadata), mapped and reserved addresses. */
export function isPublicAddress(ip: string): boolean {
	const family = isIP(ip);
	if (family === 4) return !blocked.check(ip, 'ipv4');
	return family === 6 && globalV6.check(ip, 'ipv6') && !blocked.check(ip, 'ipv6');
}

/** Fetches a document, guarding against SSRF, oversized bodies and slow servers. */
export async function fetchDocument(url: string, options: FetchOptions = {}): Promise<FetchedDocument> {
	try {
		return await fetchAs(ACCEPT, url, options);
	} catch (error) {
		const status = (error instanceof FeedFetchError && error.status) || 0;
		if (![401, 403, 406].includes(status) && status < 500) throw error;
		return fetchAs(FALLBACK_ACCEPT, url, options);
	}
}

async function fetchAs(accept: string, url: string, options: FetchOptions): Promise<FetchedDocument> {
	const signal = AbortSignal.timeout(TIMEOUT_MS);
	let current = url;
	try {
		for (let i = 0; i <= MAX_REDIRECTS; i++) {
			const result = await request(current, accept, options, signal);
			if ('text' in result) return { url: current, ...result };
			current = result.location;
		}
	} catch (cause) {
		if (cause instanceof FeedFetchError) throw cause;
		// Connecting to several addresses fails with an AggregateError, which has a code but no message.
		const { code, message } = cause as NodeJS.ErrnoException;
		throw new FeedFetchError(signal.aborted ? 'Request timed out' : `Request failed: ${message || code}`, { cause });
	}
	throw new FeedFetchError('Too many redirects');
}

async function request(
	target: string,
	accept: string,
	{ allowAddress: allow = isPublicAddress, validators }: FetchOptions,
	signal: AbortSignal,
): Promise<Omit<FetchedDocument, 'url'> | { location: string }> {
	const url = URL.parse(target);
	if (url?.protocol !== 'http:' && url?.protocol !== 'https:') throw new FeedFetchError('Only http(s) URLs are supported');

	// lookup() is not called for IP literals, so check those here.
	const host = url.hostname.replace(/^\[|\]$/g, '');
	if (isIP(host) && !allow(host)) throw new FeedFetchError('Address is not allowed');

	// Checking inside lookup() means the checked address is the one connected to,
	// so DNS rebinding cannot swap it afterwards.
	const lookup: LookupFunction = (hostname, opts, callback) => {
		dnsLookup(hostname, { ...opts, all: true }, (err, found) => {
			if (err) return callback(err, '');
			const addresses = found.filter((a) => allow(a.address));
			const first = addresses[0];
			if (!first) return callback(new FeedFetchError('Address is not allowed'), '');
			if (opts.all) callback(null, addresses);
			else callback(null, first.address, first.family);
		});
	};

	const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
		(url.protocol === 'https:' ? https : http)
			.get(
				url,
				{
					agent: false,
					lookup,
					signal,
					headers: {
						accept,
						'accept-encoding': 'gzip, br',
						'user-agent': 'Mozilla/5.0 (compatible; FeedReader)',
						...(validators?.etag && { 'if-none-match': validators.etag }),
						...(validators?.lastModified && { 'if-modified-since': validators.lastModified }),
					},
				},
				resolve,
			)
			.on('error', reject);
	});

	const status = res.statusCode ?? 0;
	const location = res.headers.location;
	if ([301, 302, 303, 307, 308].includes(status) && location) {
		res.destroy();
		if (!URL.canParse(location, url)) throw new FeedFetchError('Invalid redirect');
		return { location: new URL(location, url).href };
	}
	if (status !== 200) {
		res.destroy();
		throw new FeedFetchError(`Server responded with status ${status}`, { status });
	}

	const chunks: Buffer[] = [];
	let tooLarge = false;
	const collect = async (source: AsyncIterable<Buffer>) => {
		let size = 0;
		for await (const chunk of source) {
			// Counted after decompression, so a compression bomb is stopped too.
			size += chunk.length;
			tooLarge = size > MAX_BYTES;
			if (tooLarge) throw new Error('stop');
			chunks.push(chunk);
		}
	};
	const encoding = (res.headers['content-encoding'] ?? 'identity').toLowerCase();
	try {
		if (encoding === 'gzip' || encoding === 'x-gzip') await pipeline(res, createGunzip(), collect);
		else if (encoding === 'br') await pipeline(res, createBrotliDecompress(), collect);
		else if (encoding === 'identity') await pipeline(res, collect);
		else throw new FeedFetchError('Unsupported content encoding');
	} catch (error) {
		res.destroy();
		// pipeline() may report the resulting abort instead of the original error.
		throw tooLarge ? new FeedFetchError('Document is too large') : error;
	}
	return {
		text: decode(Buffer.concat(chunks), res.headers['content-type']),
		validators: { etag: res.headers.etag, lastModified: res.headers['last-modified'] },
	};
}

/** Picks the charset from the BOM, then the header, then the document itself. */
export function decode(body: Buffer, contentType = ''): string {
	const head = body.subarray(0, 1024).toString('latin1');
	const label =
		(head.startsWith('\xef\xbb\xbf') && 'utf-8') ||
		(head.startsWith('\xff\xfe') && 'utf-16le') ||
		(head.startsWith('\xfe\xff') && 'utf-16be') ||
		/charset=["']?([\w-]+)/i.exec(contentType)?.[1] ||
		/^\s*<\?xml[^>]*encoding=["']([\w-]+)/i.exec(head)?.[1] ||
		/<meta[^<>]*charset=["']?([\w-]+)/i.exec(head)?.[1] ||
		'utf-8';
	try {
		return new TextDecoder(label).decode(body);
	} catch {
		return new TextDecoder().decode(body); // unknown label
	}
}
