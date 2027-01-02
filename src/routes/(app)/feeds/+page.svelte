<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	let subscribing = $state(false);

	const subscribe: SubmitFunction = () => {
		subscribing = true;
		return async ({ update }) => {
			await update({ reset: false });
			subscribing = false;
		};
	};
	const keepValues: SubmitFunction =
		() =>
		({ update }) =>
			update({ reset: false });
	const confirmed =
		(message: string): SubmitFunction =>
		({ cancel }) => {
			if (!confirm(message)) cancel();
		};
</script>

<svelte:head><title>구독 관리 · 피드 리더</title></svelte:head>

{#snippet folderOptions()}
	<option value="">폴더 없음</option>
	{#each data.folders as folder (folder.id)}<option value={String(folder.id)}>{folder.name}</option>{/each}
{/snippet}

{#snippet names(label: string, kind: string, rows: { id: number; name: string }[], note: string, error?: string)}
	<section>
		<h2>{label}</h2>
		{#each rows as { id, name } (id)}
			<div class="row">
				<form class="row grow" method="POST" action="?/save{kind}" {@attach enhance(keepValues)}>
					<input type="hidden" name="id" value={id} />
					<input class="grow" name="name" value={name} aria-label="{label} 이름" required />
					<button>저장</button>
				</form>
				<form
					method="POST"
					action="?/delete{kind}"
					{@attach enhance(confirmed(`'${name}' ${label}를 삭제할까요? ${note}`))}
				>
					<input type="hidden" name="id" value={id} />
					<button class="danger" aria-label="{name} {label} 삭제">삭제</button>
				</form>
			</div>
		{/each}
		<form class="row" method="POST" action="?/save{kind}" {@attach enhance()}>
			<input class="grow" name="name" placeholder="새 {label} 이름" aria-label="새 {label} 이름" required />
			<button>{label} 추가</button>
		</form>
		{#if error}<p class="error" role="alert">{error}</p>{/if}
	</section>
{/snippet}

<main>
	<h1>구독 관리</h1>

	<section>
		<h2>구독 추가</h2>
		<form class="row" method="POST" action="?/subscribe" {@attach enhance(subscribe)}>
			<input
				class="grow"
				name="url"
				value={form?.url ?? ''}
				placeholder="사이트, 피드 또는 프로필 주소"
				aria-label="주소"
				inputmode="url"
				autocapitalize="off"
				required
			/>
			<select name="folder" aria-label="폴더">{@render folderOptions()}</select>
			<button class="primary" disabled={subscribing}>{subscribing ? '찾는 중…' : '구독'}</button>
		</form>
		{#if form?.error}<p class="error" role="alert">{form.error}</p>{/if}
		<p class="muted">RSS, Atom, JSON Feed, ActivityStreams(Mastodon 프로필 등)를 지원합니다.</p>
	</section>

	{@render names('폴더', 'Folder', data.folders, '안에 있는 피드는 유지됩니다.', form?.folderError)}
	{@render names('보드', 'Board', data.boards, '저장한 글 자체는 삭제되지 않습니다.', form?.boardError)}

	<section>
		<h2>가져오기 · 내보내기</h2>
		<form class="row" method="POST" action="?/importOpml" enctype="multipart/form-data" {@attach enhance()}>
			<input class="grow" type="file" name="file" accept=".opml,.xml,text/xml,text/x-opml" aria-label="OPML 파일" required />
			<button>OPML 가져오기</button>
			<a class="button" href="/feeds/opml" download data-sveltekit-reload data-sveltekit-preload-data="false">OPML 내보내기</a>
		</form>
		{#if form?.importError}<p class="error" role="alert">{form.importError}</p>{/if}
		{#if form?.found !== undefined}
			<p role="status">
				피드 {form.found}개 중 {form.imported}개를 새로 추가했습니다.
				{#if form.imported}글은 1~2분 안에 들어옵니다.{/if}
			</p>
		{/if}
	</section>

	<section>
		<h2>피드 {data.feeds.length}개</h2>
		{#each data.feeds as feed (feed.id)}
			<div class="feed">
				<div class="row">
					<form class="row grow" method="POST" action="?/updateFeed" {@attach enhance(keepValues)}>
						<input type="hidden" name="id" value={feed.id} />
						<input class="grow" name="title" value={feed.title} aria-label="피드 이름" title="비우면 원래 이름으로 돌아갑니다" />
						<select name="folder" value={String(feed.folderId ?? '')} aria-label="{feed.title} 폴더">
							{@render folderOptions()}
						</select>
						<button>저장</button>
					</form>
					<form
						method="POST"
						action="?/deleteFeed"
						{@attach enhance(confirmed(`'${feed.title}' 구독을 해지할까요? 나중에 읽기나 보드에 저장한 글을 포함해 이 피드의 글이 모두 삭제됩니다.`))}
					>
						<input type="hidden" name="id" value={feed.id} />
						<button class="danger" aria-label="{feed.title} 구독 해지">해지</button>
					</form>
				</div>
				<p class="muted">{feed.url}</p>
				{#if feed.error}<p class="error">최근 수집 실패: {feed.error}</p>{/if}
			</div>
		{/each}
	</section>
</main>

<style>
	main {
		max-width: 50rem;
		margin: 0 auto;
		padding: 1rem 1.25rem 4rem;
	}

	section {
		margin-top: 2rem;
	}

	h1 {
		margin: 0;
		font-size: 1.5rem;
	}

	h2 {
		font-size: 1.1rem;
	}

	.row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin-bottom: 0.5rem;
	}

	.grow {
		flex: 1 1 10rem;
		min-width: 0;
	}

	.row .row {
		margin-bottom: 0;
	}

	.feed {
		padding: 0.75rem 0;
		border-top: 1px solid var(--line);
	}

	p {
		margin: 0;
		font-size: 0.9rem;
		overflow-wrap: anywhere;
	}
</style>
