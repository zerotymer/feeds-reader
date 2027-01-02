import { getDb, toId } from '#lib/server/app.ts';
import { FeedFetchError } from '#lib/server/feed/fetch.ts';
import { FeedParseError } from '#lib/server/feed/parse.ts';
import { parseOpml } from '#lib/server/opml.ts';
import { subscribe } from '#lib/server/poll.ts';
import * as store from '#lib/server/store.ts';
import { fail, redirect } from '@sveltejs/kit';
import type { Actions } from './$types';

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

/** Undefined when the folder does not exist, null for "no folder". */
function folderFrom(form: FormData): number | null | undefined {
	const value = text(form, 'folder');
	if (!value) return null;
	return store.listFolders(getDb()).find((folder) => folder.id === toId(value))?.id;
}

function describe(error: unknown): string | undefined {
	if (error instanceof FeedParseError) return '이 주소에서 피드를 찾지 못했습니다.';
	if (!(error instanceof FeedFetchError)) return undefined;
	return error.status
		? `서버가 오류를 돌려줬습니다 (${error.status}).`
		: `주소에 연결하지 못했습니다 (${error.message}).`;
}

export const actions: Actions = {
	subscribe: async ({ request }) => {
		const form = await request.formData();
		const input = text(form, 'url');
		const url = /^[a-z]+:\/\//i.test(input) ? input : `https://${input}`;
		const folder = folderFrom(form);
		if (!input || folder === undefined) return fail(400, { url: input, error: '주소를 입력하세요.' });
		let id: number;
		try {
			id = await subscribe(getDb(), url, folder);
		} catch (error) {
			const message = describe(error);
			if (!message) throw error;
			return fail(400, { url: input, error: message });
		}
		redirect(303, `/?feed=${id}`);
	},
	importOpml: async ({ request }) => {
		const file = (await request.formData()).get('file');
		if (!(file instanceof File) || !file.size) return fail(400, { importError: 'OPML 파일을 선택하세요.' });
		try {
			const entries = parseOpml(await file.text());
			return { imported: store.importFeeds(getDb(), entries), found: entries.length };
		} catch (error) {
			if (!(error instanceof FeedParseError)) throw error;
			return fail(400, { importError: 'OPML 파일이 아니거나 내용이 손상됐습니다.' });
		}
	},
	updateFeed: async ({ request }) => {
		const form = await request.formData();
		const id = toId(form.get('id'));
		const folder = folderFrom(form);
		if (id === undefined || folder === undefined) return fail(400, { error: '저장하지 못했습니다.' });
		store.renameFeed(getDb(), id, text(form, 'title'));
		store.moveFeed(getDb(), id, folder);
	},
	deleteFeed: async ({ request }) => {
		const id = toId((await request.formData()).get('id'));
		if (id !== undefined) store.deleteFeed(getDb(), id);
	},
	saveFolder: async ({ request }) => {
		const form = await request.formData();
		const name = text(form, 'name');
		const id = toId(form.get('id'));
		if (!name) return fail(400, { folderError: '폴더 이름을 입력하세요.' });
		if (store.listFolders(getDb()).some((folder) => folder.name === name && folder.id !== id)) {
			return fail(400, { folderError: '같은 이름의 폴더가 이미 있습니다.' });
		}
		if (id === undefined) store.createFolder(getDb(), name);
		else store.renameFolder(getDb(), id, name);
	},
	deleteFolder: async ({ request }) => {
		const id = toId((await request.formData()).get('id'));
		if (id !== undefined) store.deleteFolder(getDb(), id);
	},
	saveBoard: async ({ request }) => {
		const form = await request.formData();
		const name = text(form, 'name');
		const id = toId(form.get('id'));
		if (!name) return fail(400, { boardError: '보드 이름을 입력하세요.' });
		if (store.listBoards(getDb()).some((board) => board.name === name && board.id !== id)) {
			return fail(400, { boardError: '같은 이름의 보드가 이미 있습니다.' });
		}
		if (id === undefined) store.createBoard(getDb(), name);
		else store.renameBoard(getDb(), id, name);
	},
	deleteBoard: async ({ request }) => {
		const id = toId((await request.formData()).get('id'));
		if (id !== undefined) store.deleteBoard(getDb(), id);
	},
};
