<script lang="ts">
	import { invalidate } from '$app/navigation';
	import { page } from '$app/state';
	import { authorName } from '#lib/format.ts';
	import { mark, marks } from '#lib/marks.svelte.ts';
	import { untrack } from 'svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const item = $derived(data.item);
	const current = $derived({ read: item.read, readLater: item.readLater, ...marks.get(item.id) });
	const feed = $derived(data.feeds.find((f) => f.id === item.feedId));

	// Runs when another article opens, not when the user changes its state.
	const id = $derived(item.id);
	$effect(() => {
		void id;
		untrack(() => {
			boardError = false;
			if (!item.read) void mark(id, { read: true });
		});
	});

	let boardError = $state(false);
	let newBoard = $state('');
	async function save(board: { id: number; saved: boolean } | { name: string }): Promise<boolean> {
		const response = await fetch(`/api/items/${id}`, {
			method: 'PATCH',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ board }),
		}).catch(() => undefined);
		boardError = !response?.ok;
		if (!boardError) await invalidate('app:boards');
		return !boardError;
	}
	async function toggleBoard(event: Event & { currentTarget: HTMLInputElement }, boardId: number) {
		const box = event.currentTarget;
		const saved = box.checked;
		if (!(await save({ id: boardId, saved }))) box.checked = !saved;
	}
	async function addBoard(event: SubmitEvent) {
		event.preventDefault();
		const name = newBoard.trim();
		if (name && (await save({ name }))) newBoard = '';
	}

	// Feeds often repeat images and links that are already part of the content.
	const attachments = $derived(item.attachments.filter((a) => !item.html?.includes(a.url)));
	const images = $derived(attachments.filter((a) => a.type?.startsWith('image/')));
	const files = $derived(attachments.filter((a) => !a.type?.startsWith('image/')));
</script>

<article>
	<div class="tools">
		<a class="button back" href="/{page.url.search}">← 목록</a>
		<button onclick={() => mark(item.id, { readLater: !current.readLater })} aria-pressed={current.readLater}>
			{current.readLater ? '★ 나중에 읽기' : '☆ 나중에 읽기'}
		</button>
		<button popovertarget="boards">{data.boardIds.length ? `보드 ${data.boardIds.length}곳에 저장됨` : '보드에 저장'}</button>
		<button onclick={() => mark(item.id, { read: !current.read })}>
			{current.read ? '안 읽음으로 표시' : '읽음으로 표시'}
		</button>
		{#if item.url}
			<a class="button" href={item.url} target="_blank" rel="noopener noreferrer">원문 보기</a>
		{/if}
	</div>

	<div id="boards" popover role="dialog" aria-labelledby="boards-title">
		<h2 id="boards-title">보드에 저장</h2>
		{#each data.boards as board (board.id)}
			<label>
				<input type="checkbox" checked={data.boardIds.includes(board.id)} onchange={(event) => toggleBoard(event, board.id)} />
				{board.name}
			</label>
		{/each}
		<form onsubmit={addBoard}>
			<input bind:value={newBoard} placeholder="새 보드 이름" aria-label="새 보드 이름" required />
			<button>만들어 저장</button>
		</form>
		{#if boardError}<p class="error" role="alert">저장하지 못했습니다. 다시 시도하세요.</p>{/if}
		<button popovertarget="boards" popovertargetaction="hide">닫기</button>
	</div>

	{#if item.title}<h1>{item.title}</h1>{/if}
	<p class="muted">
		{feed?.title}{#if item.author}&nbsp;· {authorName(item.author)}{/if} ·
		<time datetime={item.date}>{new Date(item.date).toLocaleString('ko', { dateStyle: 'long', timeStyle: 'short' })}</time>
	</p>

	{#if item.html}
		<div class="body">
			<!-- Sanitized on the server by sanitize.ts. -->
			{@html item.html}
		</div>
	{:else if item.contentText ?? item.summary}
		<div class="body plain">{item.contentText ?? item.summary}</div>
	{:else}
		<p class="muted">이 피드는 본문을 제공하지 않습니다. 원문에서 읽어 주세요.</p>
	{/if}

	{#each images as image (image.url)}
		<img src={image.url} alt="첨부 이미지" loading="lazy" referrerpolicy="no-referrer" />
	{/each}
	{#each files as file (file.url)}
		{#if file.type?.startsWith('audio/')}
			<audio src={file.url} controls preload="none"></audio>
		{:else if file.type?.startsWith('video/')}
			<!-- svelte-ignore a11y_media_has_caption -->
			<video src={file.url} controls preload="none"></video>
		{:else}
			<p><a href={file.url} target="_blank" rel="noopener noreferrer">첨부: {file.url}</a></p>
		{/if}
	{/each}
</article>

<style>
	article {
		max-width: 46rem;
		margin: 0 auto;
		padding: 1rem 1.25rem 4rem;
	}

	.tools {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		font-size: 0.9rem;
	}

	[popover] {
		width: min(24rem, calc(100vw - 2rem));
		max-height: 80dvh;
		padding: 1rem;
		border: 1px solid var(--line);
		border-radius: 8px;
		background: var(--bg);
		color: var(--text);
		overflow-y: auto;
	}

	[popover]::backdrop {
		background: rgb(0 0 0 / 0.3);
	}

	[popover] h2 {
		margin: 0 0 0.5rem;
		font-size: 1.1rem;
	}

	[popover] label {
		display: block;
		padding: 0.3rem 0;
		overflow-wrap: anywhere;
	}

	[popover] form {
		display: flex;
		gap: 0.5rem;
		margin: 0.5rem 0 1rem;
	}

	[popover] form input {
		flex: 1;
		min-width: 0;
	}

	.back {
		display: none;
	}

	h1 {
		margin: 1.25rem 0 0.25rem;
		font-size: 1.6rem;
		line-height: 1.3;
		overflow-wrap: anywhere;
	}

	.body {
		font-size: 1.05rem;
		line-height: 1.75;
		overflow-wrap: anywhere;
	}

	.plain {
		white-space: pre-wrap;
	}

	img,
	video,
	.body :global(:is(img, video)) {
		max-width: 100%;
		height: auto;
	}

	audio {
		width: 100%;
	}

	.body :global(:is(pre, table)) {
		display: block;
		max-width: 100%;
		overflow-x: auto;
	}

	.body :global(pre) {
		padding: 0.75rem;
		border-radius: 6px;
		background: var(--bg-side);
	}

	.body :global(blockquote) {
		margin-inline: 0;
		padding-left: 1rem;
		border-left: 3px solid var(--line);
		color: var(--muted);
	}

	@media (max-width: 64rem) {
		.back {
			display: inline-block;
		}
	}

	:global(.cards) .back {
		display: inline-block;
	}
</style>
