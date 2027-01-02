import { getDb, toId } from '#lib/server/app.ts';
import { createBoard, getItem, setOnBoard, setRead, setReadLater } from '#lib/server/store.ts';
import { article } from '#lib/server/views.ts';
import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

// Does not mark the article as read: links are also loaded when merely hovered.
export const GET: RequestHandler = ({ params }) => {
	const data = article(toId(params.id));
	if (!data) error(404, 'Not found');
	return json(data);
};

export const PATCH: RequestHandler = async ({ params, request }) => {
	const id = toId(params.id);
	if (id === undefined || !getItem(getDb(), id)) error(404, 'Not found');
	const change = await request.json().catch(() => null);
	if (typeof change?.read === 'boolean') setRead(getDb(), id, change.read);
	if (typeof change?.readLater === 'boolean') setReadLater(getDb(), id, change.readLater);
	if (change?.board) {
		const { id: board, name, saved = true } = change.board;
		const boardId = typeof name === 'string' && name.trim() ? createBoard(getDb(), name.trim()) : toId(board);
		if (boardId === undefined || typeof saved !== 'boolean') error(400, 'Invalid request');
		setOnBoard(getDb(), id, boardId, saved);
	}
	return new Response(null, { status: 204 });
};
