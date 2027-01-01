import { getDb, toId } from '#lib/server/app.ts';
import { getItem, setRead, setReadLater } from '#lib/server/store.ts';
import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

export const PATCH: RequestHandler = async ({ params, request }) => {
	const id = toId(params.id);
	if (id === undefined || !getItem(getDb(), id)) error(404, 'Not found');
	const change = await request.json().catch(() => null);
	if (typeof change?.read === 'boolean') setRead(getDb(), id, change.read);
	if (typeof change?.readLater === 'boolean') setReadLater(getDb(), id, change.readLater);
	return new Response(null, { status: 204 });
};
