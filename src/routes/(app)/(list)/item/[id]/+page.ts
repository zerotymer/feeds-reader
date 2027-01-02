import { api } from '#lib/api.svelte.ts';
import type { Article } from '#lib/server/views.ts';
import type { PageLoad } from './$types';

export const load: PageLoad = ({ fetch, params, depends }) => {
	depends('app:boards');
	return api<Article>(fetch, `/api/items/${encodeURIComponent(params.id)}`);
};
