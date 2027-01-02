// Lets the app open and show stored articles while the server cannot be reached.
import { version } from '$app/env';
import { assets, immutable } from '$app/manifest';
import { self } from '$app/service-worker';

const APP = `app-${version}`;
// Outlives app updates. Change the name when the API's responses change incompatibly.
const DATA = 'data-1';
const ASSETS = new Set<string>([...immutable, ...assets].map(({ path }) => `/${path}`));
const SHELL = '/';
const API = /^\/api\/(?:sidebar$|list$|items\/)/;
const PATIENCE = 3000;

/** After a timeout, stored data is used at once until this time, instead of waiting again. */
let offlineUntil = 0;

self.addEventListener('install', (event) => {
	event.waitUntil(
		(async () => {
			const cache = await caches.open(APP);
			await Promise.all([cache.addAll([...ASSETS]), storeShell()]);
		})(),
	);
});

self.addEventListener('activate', (event) => {
	event.waitUntil(
		(async () => {
			for (const name of await caches.keys()) if (name !== APP && name !== DATA) await caches.delete(name);
			await self.clients.claim();
		})(),
	);
});

self.addEventListener('message', (event) => {
	if (event.data === 'sync') event.waitUntil(sync());
});

self.addEventListener('fetch', (event) => {
	const { request } = event;
	const url = new URL(request.url);
	if (url.origin !== self.location.origin) return;
	if (request.method !== 'GET') {
		// Logging out also removes the stored articles.
		if (url.pathname === '/login') event.waitUntil(caches.delete(DATA));
	} else if (request.mode === 'navigate') {
		if (url.pathname !== '/feeds/opml') event.respondWith(openPage(request));
	} else if (API.test(url.pathname)) {
		event.respondWith(loadData(url));
	} else if (ASSETS.has(url.pathname)) {
		event.respondWith(caches.match(url.pathname, { cacheName: APP }).then((stored) => stored ?? fetch(request)));
	}
});

/** Like fetch(), but also fails when the server is slow or a proxy reports it as down. */
async function reach(request: Request | string): Promise<Response> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timeout = new Promise<never>((_, reject) => {
		timer = setTimeout(() => {
			offlineUntil = Date.now() + 30_000;
			reject(new Error('Timed out'));
		}, PATIENCE);
	});
	try {
		const response = await Promise.race([fetch(request), timeout]);
		if ([502, 503, 504].includes(response.status)) throw new Error('Server is down');
		return response;
	} finally {
		clearTimeout(timer);
	}
}

async function openPage(request: Request): Promise<Response> {
	// Every page has the same HTML, because pages are rendered in the browser.
	const shell = await caches.match(SHELL, { cacheName: APP });
	if (!shell) return fetch(request);
	return Date.now() < offlineUntil ? shell : reach(request).catch(() => shell);
}

async function loadData(url: URL): Promise<Response> {
	const path = url.pathname + url.search;
	const stored = await caches.match(path, { cacheName: DATA });
	if (!stored) return fetchData(path, fetch);
	if (Date.now() >= offlineUntil) {
		try {
			return await fetchData(path, reach);
		} catch {
			// Fall back to the stored copy.
		}
	}
	return new Response(stored.body, { headers: { 'content-type': 'application/json', 'x-offline': '1' } });
}

async function fetchData(path: string, get: (path: string) => Promise<Response>): Promise<Response> {
	const response = await get(path);
	if (response.status === 401) await caches.delete(DATA);
	// Searches are not worth keeping.
	if (response.ok && !/[?&]q=/.test(path)) await (await caches.open(DATA)).put(path, response.clone());
	return response;
}

/** Stores the newest unread and read-later articles, and drops the others. */
async function sync(): Promise<void> {
	offlineUntil = 0;
	if (!(await caches.match(SHELL, { cacheName: APP }))) await storeShell();
	await fetchData('/api/sidebar', reach);
	const wanted = new Set<string>();
	for (const path of ['/api/list', '/api/list?view=later']) {
		const response = await fetchData(path, reach);
		if (!response.ok) return;
		const { items } = (await response.json()) as { items: { id: number }[] };
		for (const { id } of items) wanted.add(`/api/items/${id}`);
	}
	const cache = await caches.open(DATA);
	for (const { url } of await cache.keys()) {
		const { pathname } = new URL(url);
		if (pathname.startsWith('/api/items/') && !wanted.delete(pathname)) await cache.delete(url);
	}
	for (const path of wanted) await fetchData(path, reach);
}

/** Without a session, the server redirects to the login page, which must not be stored. */
async function storeShell(): Promise<void> {
	const response = await fetch(SHELL);
	if (response.ok && !response.redirected) await (await caches.open(APP)).put(SHELL, response);
}
