import { api } from '#lib/api.svelte.ts';
import type { List } from '#lib/server/views.ts';
import type { LayoutLoad } from './$types';

// Depends only on the query string, so opening an article does not reload the list.
export const load: LayoutLoad = ({ fetch, url }) => api<List>(fetch, `/api/list${url.search}`);
