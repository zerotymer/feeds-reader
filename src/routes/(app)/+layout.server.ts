import { getDb } from '#lib/server/app.ts';
import { listFeeds, listFolders } from '#lib/server/store.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ depends }) => {
	depends('app:feeds');
	return { feeds: listFeeds(getDb()), folders: listFolders(getDb()) };
};
