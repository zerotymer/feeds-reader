import { invalidate } from '$app/navigation';
import { SvelteMap } from 'svelte/reactivity';

export interface Mark {
	read?: boolean;
	readLater?: boolean;
}

/**
 * Changes made since the list was loaded. Applying them on top of the list, rather
 * than reloading it, keeps an article in the unread list while it is being read.
 */
export const marks = new SvelteMap<number, Mark>();

// Changes the server has not confirmed yet. They survive restarts, so reading works offline.
const KEY = 'unsent-marks';
const unsent = (): Record<string, Mark> => JSON.parse(localStorage.getItem(KEY) ?? '{}');
const setUnsent = (value: Record<string, Mark>) => localStorage.setItem(KEY, JSON.stringify(value));

/** For a freshly loaded list, which already contains everything the server knows. */
export function resetMarks(): void {
	marks.clear();
	for (const [id, change] of Object.entries(unsent())) marks.set(Number(id), change);
}

export function mark(id: number, change: Mark): Promise<void> {
	marks.set(id, { ...marks.get(id), ...change });
	const all = unsent();
	setUnsent({ ...all, [id]: { ...all[id], ...change } });
	return sendMarks();
}

let sending: Promise<void> | undefined;
/** Sends unsent changes, one at a time. What cannot be sent now stays for the next call. */
export function sendMarks(): Promise<void> {
	return (sending ??= send().finally(() => (sending = undefined)));
}

async function send(): Promise<void> {
	let sent = false;
	for (let entry; (entry = Object.entries(unsent())[0]); ) {
		const [id, change] = entry;
		const body = JSON.stringify(change);
		const response = await fetch(`/api/items/${id}`, {
			method: 'PATCH',
			headers: { 'content-type': 'application/json' },
			body,
			signal: AbortSignal.timeout(10_000),
		}).catch(() => undefined);
		if (!response || response.status === 401 || response.status >= 500) break;
		// Saved, or refused for good because the article is gone. Keep it if it changed meanwhile.
		const { [id]: latest, ...rest } = unsent();
		if (JSON.stringify(latest) === body) setUnsent(rest);
		sent = true;
	}
	if (sent) await invalidate('app:feeds');
}
