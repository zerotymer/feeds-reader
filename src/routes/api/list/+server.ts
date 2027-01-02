import { list } from '#lib/server/views.ts';
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ url }) => json(list(url.searchParams));
