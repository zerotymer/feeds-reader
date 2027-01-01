<script lang="ts">
	import { refreshAll } from '$app/navigation';
	import { page } from '$app/state';
	import { authorName, shortDate } from '#lib/format.ts';
	import { marks } from '#lib/marks.svelte.ts';
	import { untrack } from 'svelte';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();

	// A freshly loaded list already contains earlier changes.
	const loaded = $derived(data.items);
	$effect.pre(() => {
		void loaded;
		untrack(() => marks.clear());
	});

	const items = $derived(loaded.map((item) => ({ ...item, ...marks.get(item.id) })));
	const feedTitles = $derived(new Map(data.feeds.map((feed) => [feed.id, feed.title])));
	const heading = $derived(
		data.view === 'later'
			? '나중에 읽기'
			: ((data.feedId && feedTitles.get(data.feedId)) ||
				data.folders.find((folder) => folder.id === data.folderId)?.name ||
				'모든 글'),
	);
	const selected = $derived(Number(page.params.id));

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

<svelte:head><title>{heading} · 피드 리더</title></svelte:head>

<div class={["panes", { reading: page.params.id }]}>
	<section class="list" aria-label="글 목록">
		<header>
			<h1>{heading}</h1>
			{#if data.view !== 'later'}
				<div class="tools">
					<a class="button" href="/{query({ view: data.view === 'all' ? null : 'all', n: null })}">
						{data.view === 'all' ? '안 읽은 글만' : '읽은 글도 보기'}
					</a>
					<button onclick={markAllRead} disabled={!items.some((item) => !item.read)}>모두 읽음</button>
				</div>
			{/if}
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
						<p>{data.view === 'unread' ? '안 읽은 글이 없습니다.' : '글이 없습니다.'}</p>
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
