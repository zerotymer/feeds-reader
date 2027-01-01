<script lang="ts">
	import { enhance } from '$app/forms';
	import type { PageProps } from './$types';

	let { form }: PageProps = $props();
</script>

<svelte:head><title>로그인 · 피드 리더</title></svelte:head>

<main>
	<h1>피드 리더</h1>
	<form method="POST" action="?/login" {@attach enhance()}>
		<label for="password">비밀번호</label>
		<input id="password" name="password" type="password" autocomplete="current-password" required />
		{#if form?.error}<p class="error" role="alert">{form.error}</p>{/if}
		<button class="primary">로그인</button>
	</form>
</main>

<style>
	main {
		max-width: 20rem;
		margin: 20vh auto 0;
		padding: 0 1rem;
	}

	form {
		display: grid;
		gap: 0.6rem;
	}

	p {
		margin: 0;
	}
</style>
