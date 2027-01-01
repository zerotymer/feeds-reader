import { getDb, toId } from '#lib/server/app.ts';
import { markAllRead } from '#lib/server/store.ts';
import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request }) => {
	const body = await request.json().catch(() => null);
	const maxId = toId(body?.maxId);
	// A malformed scope must not silently become "everything".
	const scope = { feedId: toId(body?.feedId), folderId: toId(body?.folderId) };
	if (maxId === undefined || (body.feedId != null && !scope.feedId) || (body.folderId != null && !scope.folderId)) {
		error(400, 'Invalid request');
	}
	markAllRead(getDb(), scope, maxId);
	return new Response(null, { status: 204 });
};
