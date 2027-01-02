import { error, redirect } from '@sveltejs/kit';

/** Whether the last data shown came from the service worker's cache. */
export const connection = $state({ offline: false });

/** Loads data for a page. The service worker answers when the server cannot be reached. */
export async function api<T>(fetch: typeof globalThis.fetch, path: string): Promise<T> {
	const response = await fetch(path).catch(() => undefined);
	connection.offline = !response || response.headers.has('x-offline');
	if (!response) error(503, '오프라인 상태이고, 이 화면은 기기에 저장되어 있지 않습니다.');
	if (response.status === 401) redirect(303, '/login');
	if (!response.ok) error(response.status, response.statusText);
	return response.json();
}
