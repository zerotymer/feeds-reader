import { api } from '#lib/api.svelte.ts';
import type { Sidebar } from '#lib/server/views.ts';
import type { LayoutLoad } from './$types';

// Private and interactive: rendering on the client avoids time zone and locale mismatches,
// and makes one HTML page serve every address while offline.
export const ssr = false;

export const load: LayoutLoad = ({ fetch, depends }) => {
	depends('app:feeds', 'app:boards');
	return api<Sidebar>(fetch, '/api/sidebar');
};
