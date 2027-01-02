import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [
		sveltekit({
			adapter: adapter(),
			// The service worker serves one HTML page at every address, so its links must be absolute.
			paths: { relative: false },
			// Second line of defence behind sanitize.ts: feed content can never run scripts.
			csp: {
				directives: {
					'default-src': ['self'],
					'script-src': ['self'],
					'style-src': ['self'],
					// SvelteKit hides its route announcer with a style attribute; sanitize.ts removes those of feeds.
					'style-src-attr': ['unsafe-inline'],
					'img-src': ['self', 'data:', 'https:', 'http:'],
					'media-src': ['https:', 'http:'],
					'object-src': ['none'],
					'base-uri': ['none'],
					'form-action': ['self'],
					'frame-ancestors': ['none'],
				},
			},
		}),
	],
});
