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

export async function mark(id: number, change: Mark): Promise<void> {
	const before = marks.get(id);
	marks.set(id, { ...before, ...change });
	const response = await fetch(`/api/items/${id}`, {
		method: 'PATCH',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(change),
	}).catch(() => undefined);
	if (response?.ok) await invalidate('app:feeds');
	else if (before) marks.set(id, before);
	else marks.delete(id);
}
