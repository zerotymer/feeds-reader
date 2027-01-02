import { getDb } from '#lib/server/app.ts';
import { listBoards, listFeeds, listFolders } from '#lib/server/store.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ depends }) => {
	depends('app:feeds', 'app:boards');
	return { feeds: listFeeds(getDb()), folders: listFolders(getDb()), boards: listBoards(getDb()) };
};
