<script lang="ts">
	import { goto, refreshAll } from '$app/navigation';
	import { page } from '$app/state';
	import { connection } from '#lib/api.svelte.ts';
	import { authorName, shortDate } from '#lib/format.ts';
	import { mark, marks, resetMarks } from '#lib/marks.svelte.ts';
	import { tick, untrack } from 'svelte';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();

	const loaded = $derived(data.items);
	$effect.pre(() => {
		void loaded;
		untrack(resetMarks);
	});

	const items = $derived(loaded.map((item) => ({ ...item, ...marks.get(item.id) })));
	const feedTitles = $derived(new Map(data.feeds.map((feed) => [feed.id, feed.title])));
	const heading = $derived(
		data.view === 'later'
			? '나중에 읽기'
			: (data.boards.find((board) => board.id === data.boardId)?.name ||
				(data.feedId && feedTitles.get(data.feedId)) ||
				data.folders.find((folder) => folder.id === data.folderId)?.name ||
				'모든 글'),
	);
	// Saved and found articles are a mix that "mark all read" would reach beyond.
	const isStream = $derived(data.view !== 'later' && !data.boardId && !data.search);
	const selected = $derived(Number(page.params.id));

	let cards = $state(localStorage.getItem('layout') === 'cards');
	function toggleCards() {
		cards = !cards;
		localStorage.setItem('layout', cards ? 'cards' : 'list');
	}

	let searchBox = $state<HTMLInputElement>();
	let help: HTMLDialogElement;
	const SHORTCUTS = [
		['j / k', '다음 / 이전 글'],
		['m', '읽음 ↔ 안 읽음'],
		['s', '나중에 읽기'],
		['b', '보드에 저장'],
		['v', '원문을 새 탭에서 열기'],
		['Esc', '목록으로 돌아가기'],
		['Shift + A', '모두 읽음'],
		['/', '검색'],
		['r', '새로고침'],
		['c', '카드 ↔ 목록 보기'],
		['?', '단축키 도움말'],
	];

	async function move(step: 1 | -1) {
		const index = items.findIndex((item) => item.id === selected);
		const next = items[index < 0 ? 0 : index + step];
		if (next) {
			await goto(`/item/${next.id}${page.url.search}`, { reset: false });
			await tick();
			document.querySelector('.list [aria-current]')?.scrollIntoView({ block: 'nearest' });
		} else if (step === 1 && data.nextLimit) {
			await goto(`${page.url.pathname}${query({ n: String(data.nextLimit) })}`, { reset: false });
		}
	}

	function onkeydown(event: KeyboardEvent) {
		const target = event.target as HTMLElement;
		if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing || help.open) return;
		if (document.querySelector(':popover-open')) return;
		if (target.closest('input, textarea, select, audio, video')) return;
		const item = items.find(({ id }) => id === selected);
		const actions: Record<string, () => unknown> = {
			KeyJ: () => move(1),
			KeyK: () => move(-1),
			KeyM: () => item && mark(item.id, { read: !item.read }),
			KeyS: () => item && mark(item.id, { readLater: !item.readLater }),
			KeyB: () => document.querySelector<HTMLElement>('[popovertarget="boards"]')?.click(),
			KeyV: () => item?.url && window.open(item.url, '_blank', 'noopener,noreferrer'),
			KeyR: () => refreshAll(),
			KeyC: toggleCards,
			Slash: () => searchBox?.focus(),
			Escape: () => page.params.id && goto(`/${page.url.search}`, { reset: false }),
		};
		// Physical keys, so that shortcuts also work while a Korean layout is active.
		let action = event.shiftKey ? undefined : actions[event.code];
		if (event.shiftKey && event.code === 'KeyA' && isStream) action = markAllRead;
		if (event.key === '?') action = () => help.showModal();
		if (!action) return;
		event.preventDefault();
		action();
	}

	function query(change: Record<string, string | null>): string {
		const params = new URLSearchParams(page.url.search);
		for (const [name, value] of Object.entries(change)) {
			if (value === null) params.delete(name);
			else params.set(name, value);
		}
		return params.size ? `?${params}` : '';
	}

	let failed = $state(false);
	async function markAllRead() {
		const response = await fetch('/api/read', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ feedId: data.feedId, folderId: data.folderId, maxId: data.maxId }),
		}).catch(() => undefined);
		failed = !response?.ok;
		if (!failed) await refreshAll();
	}
</script>

<svelte:head><title>{data.search ? `‘${data.search}’ 검색 · ` : ''}{heading} · 피드 리더</title></svelte:head>

<svelte:window {onkeydown} />

<dialog bind:this={help} aria-labelledby="shortcuts">
	<h2 id="shortcuts">단축키</h2>
	<dl>
		{#each SHORTCUTS as [key, description] (key)}
			<dt><kbd>{key}</kbd></dt>
			<dd>{description}</dd>
		{/each}
	</dl>
	<form method="dialog"><button>닫기</button></form>
</dialog>

<div class={['panes', { reading: page.params.id, cards }]}>
	<section class="list" aria-label="글 목록">
		<header>
			<h1>{heading}</h1>
			<form action="/" role="search">
				{#if data.feedId}<input type="hidden" name="feed" value={data.feedId} />{/if}
				{#if data.folderId}<input type="hidden" name="folder" value={data.folderId} />{/if}
				{#if data.boardId}<input type="hidden" name="board" value={data.boardId} />{/if}
				{#if data.view === 'later'}<input type="hidden" name="view" value="later" />{/if}
				<!-- Recreated when the list changes to another one, so that an abandoned query does not linger. -->
				{#key page.url.search}
					<input
						bind:this={searchBox}
						type="search"
						name="q"
						value={data.search ?? ''}
						maxlength="200"
						required
						placeholder="{heading}에서 검색"
						aria-label="검색"
					/>
				{/key}
				<button>검색</button>
			</form>
			<div class="tools">
				{#if data.search}
					<a class="button" href="/{query({ q: null, n: null })}">검색 지우기</a>
				{:else if isStream}
					<a class="button" href="/{query({ view: data.view === 'all' ? null : 'all', n: null })}">
						{data.view === 'all' ? '안 읽은 글만' : '읽은 글도 보기'}
					</a>
					<button onclick={markAllRead} disabled={!items.some((item) => !item.read)}>모두 읽음</button>
				{/if}
				<button onclick={() => refreshAll()}>새로고침</button>
				<button onclick={toggleCards}>{cards ? '목록으로 보기' : '카드로 보기'}</button>
				<button onclick={() => help.showModal()} aria-label="단축키 도움말">?</button>
			</div>
			{#if connection.offline}<p class="muted" role="status">오프라인 · 기기에 저장된 글을 보여줍니다.</p>{/if}
			{#if failed}<p class="error" role="alert">저장하지 못했습니다. 다시 시도하세요.</p>{/if}
		</header>

		<ul>
			{#each items as item (item.id)}
				<li>
					<a
						href="/item/{item.id}{page.url.search}"
						data-sveltekit-reset="false"
						class={{ read: item.read, selected: item.id === selected }}
						aria-current={item.id === selected ? 'true' : undefined}
					>
						{#if cards && item.image}
							<img src={item.image} alt="" loading="lazy" referrerpolicy="no-referrer" />
						{/if}
						<span class="meta">
							<span class="source">
								{#if !item.read}<span class="dot" aria-label="안 읽음" role="img"></span>{/if}
								{feedTitles.get(item.feedId)}{#if item.author && !item.title}&nbsp;· {authorName(item.author)}{/if}
							</span>
							{#if item.readLater}<span aria-label="나중에 읽기" role="img">★</span>{/if}
							<time datetime={item.date}>{shortDate(item.date)}</time>
						</span>
						<span class="title">{item.title ?? (item.excerpt || '(제목 없음)')}</span>
						{#if item.title && item.excerpt}<span class="excerpt">{item.excerpt}</span>{/if}
					</a>
				</li>
			{:else}
				<li class="empty">
					{#if !data.feeds.length}
						<p>아직 구독한 피드가 없습니다.</p>
						<a class="button" href="/feeds">구독 추가</a>
					{:else}
						<p>{data.search ? '검색 결과가 없습니다.' : isStream && data.view === 'unread' ? '안 읽은 글이 없습니다.' : '글이 없습니다.'}</p>
					{/if}
				</li>
			{/each}
		</ul>
		{#if data.nextLimit}
			<a class="button more" href="{page.url.pathname}{query({ n: String(data.nextLimit) })}" data-sveltekit-reset="false">
				더 보기
			</a>
		{/if}
	</section>
	<div class="article">{@render children()}</div>
</div>

<style>
	.panes {
		display: grid;
		grid-template-columns: minmax(18rem, 24rem) minmax(0, 1fr);
		height: 100%;
	}

	.list {
		border-right: 1px solid var(--line);
		overflow-y: auto;
	}

	.article {
		overflow-y: auto;
	}

	header {
		padding: 1rem;
		border-bottom: 1px solid var(--line);
	}

	h1 {
		margin: 0 0 0.5rem;
		font-size: 1.25rem;
		overflow-wrap: anywhere;
	}

	form[role='search'] {
		display: flex;
		gap: 0.5rem;
		margin-bottom: 0.5rem;
	}

	input[type='search'] {
		flex: 1;
		min-width: 0;
	}

	.tools {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		font-size: 0.9rem;
	}

	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	li > a:not(.button) {
		display: grid;
		gap: 0.15rem;
		padding: 0.7rem 1rem;
		border-bottom: 1px solid var(--line);
		color: var(--text);
		text-decoration: none;
	}

	li > a:not(.button):hover {
		background: var(--bg-side);
	}

	li > a.selected:not(.button) {
		background: var(--bg-active);
	}

	a:focus-visible {
		outline-offset: -2px;
	}

	.meta {
		display: flex;
		gap: 0.5rem;
		color: var(--muted);
		font-size: 0.8rem;
	}

	.source {
		flex: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	time {
		white-space: nowrap;
	}

	.dot {
		display: inline-block;
		width: 0.5rem;
		height: 0.5rem;
		margin-right: 0.2rem;
		border-radius: 50%;
		background: var(--accent);
	}

	.title,
	.excerpt {
		display: -webkit-box;
		overflow: hidden;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		overflow-wrap: anywhere;
	}

	.title {
		font-weight: 600;
	}

	.read .title {
		color: var(--muted);
		font-weight: 400;
	}

	.excerpt {
		color: var(--muted);
		font-size: 0.875rem;
	}

	.empty {
		padding: 2rem 1rem;
		text-align: center;
	}

	.more {
		display: block;
		margin: 1rem;
		text-align: center;
	}

	.cards {
		grid-template-columns: minmax(0, 1fr);
	}

	.cards ul {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr));
		gap: 1rem;
		padding: 1rem;
	}

	.cards li > a:not(.button) {
		align-content: start;
		height: 100%;
		border: 1px solid var(--line);
		border-radius: 8px;
	}

	.cards .empty {
		grid-column: 1 / -1;
	}

	.cards img {
		width: 100%;
		aspect-ratio: 16 / 9;
		margin-bottom: 0.4rem;
		border-radius: 4px;
		background: var(--bg-side);
		object-fit: cover;
	}

	.cards:not(.reading) .article,
	.cards.reading .list {
		display: none;
	}

	dialog {
		border: 1px solid var(--line);
		border-radius: 8px;
		background: var(--bg);
		color: var(--text);
	}

	dialog h2 {
		margin: 0;
		font-size: 1.1rem;
	}

	dl {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: 0.4rem 1rem;
	}

	dd {
		margin: 0;
	}

	@media (max-width: 64rem) {
		.panes {
			grid-template-columns: minmax(0, 1fr);
		}

		.panes:not(.reading) .article,
		.panes.reading .list {
			display: none;
		}
	}
</style>
