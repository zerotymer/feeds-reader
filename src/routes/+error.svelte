<script lang="ts">
	import { page } from '$app/state';
</script>

<main>
	<h1>{page.status === 404 ? '찾을 수 없습니다' : page.status === 503 ? '볼 수 없습니다' : '문제가 발생했습니다'}</h1>
	<p class="muted">{page.status} {page.error?.message}</p>
	<a href="/">처음으로</a>
</main>

<style>
	main {
		padding: 2rem;
	}
</style>
