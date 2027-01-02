// Drives the production build in a real browser. Run with `pnpm test:e2e`.
import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { type Browser, chromium, type Page } from 'playwright';
import { openDatabase } from '../src/lib/server/db.ts';
import type { FeedItem } from '../src/lib/server/feed/parse.ts';
import { createFolder, saveItems } from '../src/lib/server/store.ts';

const PASSWORD = 'correct horse';
const dir = mkdtempSync(join(tmpdir(), 'feeds-reader-e2e-'));
let server: ChildProcess;
let browser: Browser;
let page: Page;
let origin = '';
const problems: string[] = [];

/** Seeds two feeds that are not due for polling, so no test touches the network. */
function seed(path: string) {
	const db = openDatabase(path);
	const folder = createFolder(db, '기술');
	const add = (url: string, title: string, folderId: number | null, items: FeedItem[]) => {
		const sql = "INSERT INTO feed (url, title, folder_id, next_fetch_at) VALUES (?, ?, ?, '9999')";
		const id = Number(db.prepare(sql).run(url, title, folderId).lastInsertRowid);
		saveItems(db, id, { format: 'rss', items }, new Date());
	};
	const contentHtml =
		'<p>본문 <b>굵게</b></p><script>window.pwned = 1</script><img src="/x.png" onerror="window.pwned = 1"><a href="/more">링크</a>';
	add('https://blog.example/rss', '블로그', folder, [
		{ id: '1', title: '첫 글', url: 'https://blog.example/1', contentHtml, attachments: [], publishedAt: '2024-01-03T00:00:00.000Z' },
		{ id: '2', title: '둘째 글', contentText: '텍스트', attachments: [], publishedAt: '2024-01-02T00:00:00.000Z' },
	]);
	add(
		'https://social.example/users/alice',
		'앨리스',
		null,
		Array.from({ length: 60 }, (_, i) => ({
			id: `n${i}`,
			contentHtml: `<p>노트 ${i}</p>`,
			author: 'https://social.example/users/alice',
			attachments: [],
			publishedAt: new Date(Date.UTC(2023, 0, 1, 0, 60 - i)).toISOString(),
		})),
	);
	db.close();
}

const freePort = () =>
	new Promise<number>((resolve) => {
		const probe = createServer().listen(0, '127.0.0.1', () => {
			const { port } = probe.address() as AddressInfo;
			probe.close(() => resolve(port));
		});
	});

async function startServer() {
	const { port } = new URL(origin);
	const DATABASE_PATH = join(dir, 'test.db');
	server = spawn(process.execPath, ['build'], {
		env: { ...process.env, APP_PASSWORD: PASSWORD, DATABASE_PATH, ORIGIN: origin, HOST: '127.0.0.1', PORT: port },
		stdio: 'inherit',
	});
	for (let i = 0; i < 100; i++) {
		if (await fetch(`${origin}/login`).then((r) => r.ok, () => false)) break;
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
}

before(async () => {
	seed(join(dir, 'test.db'));
	origin = `http://127.0.0.1:${await freePort()}`;
	await startServer();
	browser = await chromium.launch();
	page = await browser.newPage({ viewport: { width: 1300, height: 800 } });
	page.setDefaultTimeout(5000);
	// Images of the made-up feeds must not cause real requests.
	await page.route((url) => url.origin !== origin, (route) => route.abort());
	page.on('pageerror', (error) => problems.push(String(error)));
	page.on('console', (message) => {
		if (/content security policy|hydration/i.test(message.text())) problems.push(message.text());
	});
});
after(async () => {
	await browser?.close();
	server?.kill('SIGKILL');
	rmSync(dir, { recursive: true, force: true });
});

const nav = () => page.getByRole('navigation', { name: '피드' });
const list = () => page.getByRole('region', { name: '글 목록' });
const count = (name: string) => nav().getByRole('link', { name }).locator('.count').innerText({ timeout: 2000 });
async function eventually(check: () => Promise<void>) {
	for (let i = 0; ; i++) {
		try {
			return await check();
		} catch (error) {
			if (i === 30) throw error;
			await page.waitForTimeout(100);
		}
	}
}

test('everything but the login page needs a session', async () => {
	for (const path of ['/', '/feeds', '/item/1', '/nope']) {
		const response = await fetch(origin + path, { redirect: 'manual' });
		assert.equal(response.status, 303, path);
		assert.equal(response.headers.get('location'), '/login', path);
	}
	const data = await fetch(`${origin}/__data.json`);
	assert.doesNotMatch(await data.text(), /블로그/);
	for (const path of ['/api/sidebar', '/api/list', '/api/items/1']) {
		assert.equal((await fetch(origin + path)).status, 401, path);
	}
	const headers = { 'content-type': 'application/json' };
	const patch = await fetch(`${origin}/api/items/1`, { method: 'PATCH', headers, body: '{"read":true}' });
	assert.equal(patch.status, 401);
	const post = await fetch(`${origin}/api/read`, { method: 'POST', headers, body: '{"maxId":999}' });
	assert.equal(post.status, 401);
});

test('login: wrong password is refused, the right one opens the list', async () => {
	await page.goto(origin);
	await page.getByLabel('비밀번호').fill('wrong');
	await page.getByRole('button', { name: '로그인' }).click();
	await page.getByRole('alert').getByText('비밀번호가 맞지 않습니다').waitFor();
	await page.getByLabel('비밀번호').fill(PASSWORD);
	await page.getByRole('button', { name: '로그인' }).click();
	await list().getByRole('heading', { name: '모든 글' }).waitFor();
	const [cookie] = await page.context().cookies();
	assert.equal(cookie?.httpOnly, true);
	assert.equal(await count('모든 글'), '62');
	assert.equal(await count('기술'), '2');
});

test('offline: the app opens, unopened articles can be read, and changes are sent later', async () => {
	const stored = () =>
		page.evaluate(async () => (await (await caches.open('data-1')).keys()).filter((r) => r.url.includes('/api/items/')).length);
	await eventually(async () => assert.equal(await stored(), 50));

	server.kill('SIGSTOP'); // accepts connections but never answers, like a home server seen from outside
	await page.goto(`${origin}/?view=later`, { timeout: 15_000 });
	await nav().getByRole('link', { name: '모든 글' }).click({ timeout: 15_000 });
	await list().getByRole('status').getByText('오프라인').waitFor({ timeout: 15_000 });
	server.kill('SIGKILL');

	await list().getByRole('link', { name: '둘째 글' }).click();
	await page.getByRole('article').getByText('텍스트').waitFor();
	await page.keyboard.press('s');
	await page.reload();
	await page.getByRole('article').getByRole('button', { name: '★ 나중에 읽기' }).waitFor();
	await nav().getByRole('link', { name: '앨리스' }).click();
	await page.getByText('기기에 저장되어 있지 않습니다').waitFor();

	await startServer();
	assert.equal(await count('기술'), '2');
	await page.evaluate(() => dispatchEvent(new Event('online')));
	await eventually(async () => assert.equal(await count('기술'), '1'));
	// Restore what the next tests expect.
	await nav().getByRole('link', { name: '나중에 읽기' }).click();
	await list().getByRole('link', { name: '둘째 글' }).click();
	await page.getByRole('article').getByRole('button', { name: '★ 나중에 읽기' }).click();
	await page.getByRole('article').getByRole('button', { name: '안 읽음으로 표시' }).click();
	await eventually(async () => assert.equal(await count('기술'), '2'));
	await nav().getByRole('link', { name: '모든 글' }).click();
	await list().getByRole('link', { name: '첫 글' }).waitFor();
	assert.equal(await list().getByRole('status').count(), 0);
});

test('opening an article shows it sanitized and marks it read without removing it from the list', async () => {
	await list().getByRole('link', { name: '첫 글' }).click();
	const article = page.getByRole('article');
	await article.getByText('본문 굵게').waitFor();
	assert.equal(await page.evaluate(() => 'pwned' in window), false);
	assert.equal(await article.getByRole('link', { name: '링크' }).getAttribute('href'), 'https://blog.example/more');
	await eventually(async () => assert.equal(await count('블로그'), '1'));
	assert.equal(await list().getByRole('link', { name: '첫 글' }).count(), 1);

	// Marking it unread again must stick while the article stays open.
	await article.getByRole('button', { name: '안 읽음으로 표시' }).click();
	await eventually(async () => assert.equal(await count('블로그'), '2'));
	await page.waitForTimeout(300);
	assert.equal(await count('블로그'), '2');
	await article.getByRole('button', { name: '읽음으로 표시' }).click();
	await eventually(async () => assert.equal(await count('블로그'), '1'));
});

test('read later has its own view; read articles leave the unread view on the next visit', async () => {
	await page.getByRole('article').getByRole('button', { name: '나중에 읽기' }).click();
	await page.getByRole('button', { name: '★ 나중에 읽기' }).waitFor();
	await nav().getByRole('link', { name: '나중에 읽기' }).click();
	await list().getByRole('heading', { name: '나중에 읽기' }).waitFor();
	assert.equal(await list().getByRole('listitem').count(), 1);

	await nav().getByRole('link', { name: '블로그' }).click();
	await list().getByRole('heading', { name: '블로그' }).waitFor();
	assert.equal(await list().getByRole('link', { name: '첫 글' }).count(), 0);
	await list().getByRole('link', { name: '읽은 글도 보기' }).click();
	await list().getByRole('link', { name: '첫 글' }).waitFor();
});

test('keyboard: move, toggle, go back; typing in fields is left alone', async () => {
	// Opens in a clean state: the blog with read articles shown.
	const current = list().locator('[aria-current]');
	await page.keyboard.press('j');
	await current.getByText('첫 글').waitFor();
	await page.keyboard.press('j');
	await current.getByText('둘째 글').waitFor();
	await eventually(async () => assert.equal(await nav().getByRole('link', { name: '블로그' }).locator('.count').count(), 0));
	await page.keyboard.press('m');
	await eventually(async () => assert.equal(await count('블로그'), '1'));
	await page.keyboard.press('s');
	await page.getByRole('article').getByRole('button', { name: '★ 나중에 읽기' }).waitFor();
	await page.keyboard.press('k');
	await current.getByText('첫 글').waitFor();
	const popup = page.context().waitForEvent('page');
	await page.keyboard.press('v');
	await (await popup).close();
	await page.keyboard.press('Escape');
	await page.getByText('목록에서 글을 선택하세요').waitFor();
	await page.keyboard.press('?');
	await page.getByRole('dialog').getByText('다음 / 이전 글').waitFor();
	await page.keyboard.press('j'); // ignored while the dialog is open
	await page.keyboard.press('Escape');
	await page.getByRole('dialog').waitFor({ state: 'hidden' });
	assert.equal(await page.getByRole('article').count(), 0);
});

test('card view shows images, opens articles alone and is remembered', async () => {
	await list().getByRole('button', { name: '카드로 보기' }).click();
	assert.equal(await list().locator('img').first().getAttribute('src'), 'https://blog.example/x.png');
	await page.reload();
	await list().getByRole('link', { name: '첫 글' }).click();
	await page.getByRole('article').waitFor();
	assert.equal(await list().isVisible(), false);
	await page.getByRole('link', { name: '← 목록' }).click();
	await list().getByRole('button', { name: '목록으로 보기' }).click();
	assert.equal(await list().locator('img').count(), 0);
});

test('search finds read articles, keeps the scope, and can be cleared', async () => {
	await nav().getByRole('link', { name: '블로그' }).click();
	await list().getByRole('link', { name: '읽은 글도 보기' }).waitFor();
	await page.keyboard.press('/');
	await page.keyboard.type('굵게');
	await page.keyboard.press('Enter');
	await list().getByRole('link', { name: '검색 지우기' }).waitFor();
	assert.equal(await list().getByRole('listitem').count(), 1);
	assert.equal(await list().getByRole('button', { name: '모두 읽음' }).count(), 0);
	await page.keyboard.press('j'); // shortcuts work again right after searching
	await page.getByRole('article').getByText('본문 굵게').waitFor();
	assert.equal(await page.getByRole('searchbox').inputValue(), '굵게');

	// Refreshing the list must not discard a query being typed.
	await page.getByRole('searchbox').fill('노트');
	const refreshed = page.waitForResponse(/\/api\/list/);
	await list().getByRole('button', { name: '새로고침' }).click();
	await (await refreshed).finished();
	await page.waitForTimeout(200);
	assert.equal(await page.getByRole('searchbox').inputValue(), '노트');
	await page.getByRole('searchbox').focus();
	await page.keyboard.press('Enter');
	await list().getByText('검색 결과가 없습니다').waitFor(); // those are in the other feed
	await list().getByRole('link', { name: '검색 지우기' }).click();
	await list().getByRole('link', { name: '둘째 글' }).waitFor();
	assert.equal(await page.getByRole('searchbox').inputValue(), '');
});

test('boards: save with the keyboard, browse, remove, rename, delete', async () => {
	await nav().getByRole('link', { name: '블로그' }).click();
	await list().getByRole('link', { name: '읽은 글도 보기' }).waitFor();
	await list().getByRole('link', { name: '둘째 글' }).click();
	const article = page.getByRole('article');
	await article.getByText('텍스트').waitFor();
	// Saving must not mark the article as read again.
	await article.getByRole('button', { name: '안 읽음으로 표시' }).click();
	await eventually(async () => assert.equal(await count('블로그'), '1'));

	await page.keyboard.press('b');
	const dialog = page.getByRole('dialog', { name: '보드에 저장' });
	await dialog.getByLabel('새 보드 이름').fill('읽을거리');
	await page.keyboard.press('Enter');
	await eventually(async () => assert.equal(await dialog.getByLabel('읽을거리').isChecked(), true));
	await dialog.getByLabel('새 보드 이름').fill('업무');
	await page.keyboard.press('Enter');
	await eventually(async () => assert.equal(await dialog.getByLabel('업무').isChecked(), true));
	await dialog.getByLabel('업무').uncheck();
	await article.getByText('보드 1곳에 저장됨').waitFor();
	await page.keyboard.press('Escape'); // closes the dialog only
	await dialog.waitFor({ state: 'hidden' });
	assert.equal(await article.count(), 1);
	assert.equal(await count('블로그'), '1');

	await nav().getByRole('link', { name: '읽을거리' }).click();
	await list().getByRole('heading', { name: '읽을거리' }).waitFor();
	assert.equal(await list().getByRole('listitem').count(), 1);
	assert.equal(await list().getByRole('button', { name: '모두 읽음' }).count(), 0);
	await nav().getByRole('link', { name: '업무' }).click();
	await list().getByText('글이 없습니다').waitFor();

	await nav().getByRole('link', { name: '구독 추가' }).click();
	await page.getByLabel('새 보드 이름').fill('업무');
	await page.getByRole('button', { name: '보드 추가' }).click();
	await page.getByRole('alert').getByText('같은 이름의 보드가').waitFor();
	page.once('dialog', (confirm) => confirm.accept());
	await page.getByRole('button', { name: '업무 보드 삭제' }).click();
	await nav().getByRole('link', { name: '업무' }).waitFor({ state: 'detached' });
	await page.getByLabel('보드 이름', { exact: true }).fill('모음');
	await page.getByLabel('보드 이름', { exact: true }).press('Enter');
	await nav().getByRole('link', { name: '모음' }).waitFor();
});

test('untitled posts, author handles, load more, mark all read', async () => {
	await nav().getByRole('link', { name: '앨리스' }).click();
	await list().getByRole('heading', { name: '앨리스' }).waitFor();
	const first = list().getByRole('listitem').first();
	assert.match(await first.innerText(), /@alice@social\.example[^]*노트 0/);
	assert.equal(await list().getByRole('listitem').count(), 50);
	await list().getByRole('link', { name: '더 보기' }).click();
	await eventually(async () => assert.equal(await list().getByRole('listitem').count(), 60));

	await list().getByRole('button', { name: '모두 읽음' }).click();
	await list().getByText('안 읽은 글이 없습니다').waitFor();
	assert.equal(await count('모든 글'), '1'); // the other feed is untouched
});

test('managing folders and feeds', async () => {
	await nav().getByRole('link', { name: '구독 추가' }).click();
	await page.getByLabel('새 폴더 이름').fill('친구');
	await page.getByRole('button', { name: '폴더 추가' }).click();
	await nav().getByRole('link', { name: '친구' }).waitFor();
	await page.getByLabel('새 폴더 이름').fill('친구');
	await page.getByRole('button', { name: '폴더 추가' }).click();
	await page.getByRole('alert').getByText('이미 있습니다').waitFor();

	const row = page.locator('.feed', { hasText: 'social.example' });
	await row.getByLabel('피드 이름').fill('앨리스 노트');
	await row.getByRole('combobox').selectOption({ label: '친구' });
	await row.getByRole('button', { name: '저장' }).click();
	await nav().locator('.group', { hasText: '친구' }).getByRole('link', { name: '앨리스 노트' }).waitFor();

	page.once('dialog', (dialog) => dialog.dismiss());
	await page.getByRole('button', { name: '앨리스 노트 구독 해지' }).click();
	assert.equal(await nav().getByRole('link', { name: '앨리스 노트' }).count(), 1);
	page.once('dialog', (dialog) => dialog.accept());
	await page.getByRole('button', { name: '앨리스 노트 구독 해지' }).click();
	await nav().getByRole('link', { name: '앨리스 노트' }).waitFor({ state: 'detached' });
});

test('OPML: export, import, broken file', async () => {
	const download = page.waitForEvent('download');
	await page.getByRole('link', { name: 'OPML 내보내기' }).click();
	const exported = await readFile(await (await download).path(), 'utf8');
	assert.match(exported, /<outline text="기술"[^]*xmlUrl="https:\/\/blog\.example\/rss"/);

	const upload = async (content: string) => {
		const file = { name: 'feeds.opml', mimeType: 'text/xml', buffer: Buffer.from(content) };
		await page.getByLabel('OPML 파일').setInputFiles(file);
		await page.getByRole('button', { name: 'OPML 가져오기' }).click();
	};
	// A loopback address, so that the poller never leaves this machine.
	await upload(exported.replace('</body>', '<outline text="새 피드" xmlUrl="http://127.0.0.1:9/rss"/></body>'));
	await page.getByRole('status').getByText('피드 2개 중 1개를 새로 추가').waitFor();
	await nav().getByRole('link', { name: '새 피드' }).waitFor();
	await upload('<html></html>');
	await page.getByRole('alert').getByText('OPML 파일이 아니거나').waitFor();
});

test('installable: manifest and icons load without a session', async () => {
	const response = await fetch(`${origin}/manifest.webmanifest`);
	const manifest = (await response.json()) as { start_url: string; icons: { src: string }[] };
	assert.equal(manifest.start_url, '/');
	for (const { src } of manifest.icons) {
		const icon = await fetch(`${origin}/${src}`);
		assert.equal(icon.headers.get('content-type'), 'image/png');
	}
});

test('subscribing to a private address is refused with a message', async () => {
	await page.getByLabel('주소', { exact: true }).fill(`${origin}/login`);
	await page.getByRole('button', { name: '구독', exact: true }).click();
	await page.getByRole('alert').getByText('연결하지 못했습니다').waitFor();
});

test('small screens show one pane at a time', async () => {
	await page.setViewportSize({ width: 390, height: 800 });
	await page.goto(`${origin}/?view=all`);
	await list().getByRole('link', { name: '둘째 글' }).click();
	await page.getByRole('article').getByText('텍스트').waitFor();
	assert.equal(await list().isVisible(), false);
	await page.getByRole('link', { name: '← 목록' }).click();
	await list().waitFor();
	await page.getByRole('button', { name: '메뉴' }).click();
	await nav().getByRole('link', { name: '블로그' }).click();
	await list().getByRole('heading', { name: '블로그' }).waitFor();
	assert.equal(await nav().isVisible(), false);
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});

test('logging out ends the session; no script or CSP errors occurred', async () => {
	await page.getByRole('button', { name: '메뉴' }).click();
	await page.getByRole('button', { name: '로그아웃' }).click();
	await page.getByLabel('비밀번호').waitFor();
	await eventually(async () => assert.equal(await page.evaluate(() => caches.has('data-1')), false));
	await page.goto(origin);
	assert.match(page.url(), /\/login$/);
	assert.deepEqual(problems, []);
});
