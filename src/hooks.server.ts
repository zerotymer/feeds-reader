import { building } from '$app/env';
import { getAuth, getDb, SESSION_COOKIE } from '#lib/server/app.ts';
import { startPolling } from '#lib/server/poll.ts';
import { redirect } from '@sveltejs/kit';
import type { Handle, ServerInit } from '@sveltejs/kit/hooks';

export const init: ServerInit = () => {
	if (!building) startPolling(getDb());
};

export const handle: Handle = async ({ event, resolve }) => {
	// Everything needs a login except the login page itself.
	if (event.route.id !== '/login' && !getAuth().isValidSession(event.cookies.get(SESSION_COOKIE))) {
		if (event.url.pathname.startsWith('/api/')) return new Response('Unauthorized', { status: 401 });
		redirect(303, '/login');
	}
	const response = await resolve(event);
	if (event.url.pathname.startsWith('/api/')) response.headers.set('cache-control', 'no-store');
	response.headers.set('x-content-type-options', 'nosniff');
	response.headers.set('referrer-policy', 'same-origin');
	return response;
};
