<script lang="ts">
	import { afterNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import { sendMarks } from '#lib/marks.svelte.ts';
	import { onMount } from 'svelte';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();
	let open = $state(false);
	afterNavigate(() => (open = false));

	// Sends what was read offline, then has the service worker store articles for the next time.
	// There is no service worker on plain http, except on localhost.
	async function sync() {
		await sendMarks();
		(await navigator.serviceWorker?.ready)?.active?.postMessage('sync');
	}
	onMount(() => {
		void sync();
		const timer = setInterval(sync, 30 * 60_000);
		return () => clearInterval(timer);
	});

	const total = $derived(data.feeds.reduce((sum, feed) => sum + feed.unread, 0));
	const groups = $derived([
		...data.folders.map((folder) => ({ folder, feeds: data.feeds.filter((f) => f.folderId === folder.id) })),
		{ folder: null, feeds: data.feeds.filter((f) => f.folderId === null) },
	]);
	const inList = $derived(!page.url.pathname.startsWith('/feeds'));
	const param = (name: string) => (inList ? page.url.searchParams.get(name) : null);
	const isHome = $derived(inList && !param('feed') && !param('folder') && !param('board') && param('view') !== 'later');
</script>

{#snippet entry(href: string, label: string, active: boolean, unread = 0, error: string | null = null)}
	<a {href} class={{ active }} aria-current={active ? 'page' : undefined}>
		<span class="label">{label}</span>
		{#if error}<span class="error" title={error} aria-label="수집 오류: {error}">!</span>{/if}
		{#if unread}<span class="count">{unread}</span>{/if}
	</a>
{/snippet}

<svelte:window ononline={sync} />

<div class="app">
	<button class="menu" aria-expanded={open} aria-controls="sidebar" onclick={() => (open = !open)}>메뉴</button>
	<nav id="sidebar" class={{ open }} aria-label="피드">
		{@render entry('/', '모든 글', isHome, total)}
		{@render entry('/?view=later', '나중에 읽기', param('view') === 'later')}
		{#if data.boards.length}
			<div class="group" role="group" aria-labelledby="boards-heading">
				<span id="boards-heading" class="heading">보드</span>
				{#each data.boards as board (board.id)}
					{@render entry(`/?board=${board.id}`, board.name, param('board') === String(board.id))}
				{/each}
			</div>
		{/if}
		{#each groups as { folder, feeds } (folder?.id)}
			<div class="group">
				{#if folder}
					{@render entry(
						`/?folder=${folder.id}`,
						folder.name,
						param('folder') === String(folder.id),
						feeds.reduce((sum, feed) => sum + feed.unread, 0),
					)}
				{/if}
				<div class={{ nested: folder }}>
					{#each feeds as feed (feed.id)}
						{@render entry(`/?feed=${feed.id}`, feed.title, param('feed') === String(feed.id), feed.unread, feed.error)}
					{/each}
				</div>
			</div>
		{/each}
		<div class="bottom">
			{@render entry('/feeds', '구독 추가 · 관리', !inList)}
			<form method="POST" action="/login?/logout"><button>로그아웃</button></form>
		</div>
	</nav>
	<div class="content">{@render children()}</div>
</div>

<style>
	.app {
		display: grid;
		grid-template-columns: 16rem minmax(0, 1fr);
		height: 100dvh;
	}

	nav {
		display: flex;
		flex-direction: column;
		padding: 0.75rem 0.5rem;
		border-right: 1px solid var(--line);
		background: var(--bg-side);
		overflow-y: auto;
	}

	nav a {
		display: flex;
		gap: 0.4rem;
		padding: 0.3rem 0.6rem;
		border-radius: 6px;
		color: var(--text);
		text-decoration: none;
	}

	nav a:hover {
		background: var(--line);
	}

	nav a.active {
		background: var(--bg-active);
		font-weight: 600;
	}

	.label {
		flex: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.count {
		color: var(--muted);
		font-size: 0.85rem;
		font-variant-numeric: tabular-nums;
	}

	.group {
		margin-top: 0.75rem;
	}

	.heading {
		padding: 0 0.6rem;
		color: var(--muted);
		font-size: 0.8rem;
	}

	.nested {
		padding-left: 0.75rem;
	}

	.bottom {
		margin-top: auto;
		padding-top: 1rem;
	}

	.bottom form {
		padding: 0.5rem 0.6rem 0;
	}

	.content {
		min-height: 0;
		overflow-y: auto;
	}

	.menu {
		display: none;
	}

	@media (max-width: 50rem) {
		.app {
			grid-template: auto minmax(0, 1fr) / minmax(0, 1fr);
		}

		.menu {
			display: block;
			margin: 0.5rem;
			justify-self: start;
		}

		nav {
			display: none;
			grid-row: 2;
			grid-column: 1;
			z-index: 1;
			border-right: 0;
		}

		nav.open {
			display: flex;
		}

		.content {
			grid-row: 2;
			grid-column: 1;
		}
	}
</style>
