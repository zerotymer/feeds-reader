import { getAuth, SESSION_COOKIE } from '#lib/server/app.ts';
import { SESSION_SECONDS } from '#lib/server/auth.ts';
import { fail, redirect } from '@sveltejs/kit';
import type { Actions } from './$types';

export const actions: Actions = {
	login: async ({ request, cookies, url, getClientAddress }) => {
		const password = String((await request.formData()).get('password') ?? '');
		const result = await getAuth().login(password, getClientAddress());
		if (result === 'limited') return fail(429, { error: '시도가 너무 많습니다. 15분 뒤에 다시 시도하세요.' });
		if (result === 'wrong') return fail(400, { error: '비밀번호가 맞지 않습니다.' });
		cookies.set(SESSION_COOKIE, getAuth().createSession(), {
			httpOnly: true,
			sameSite: 'lax',
			// Plain http is normal on a home network, and browsers would drop a secure cookie there.
			secure: url.protocol === 'https:',
			maxAge: SESSION_SECONDS,
		});
		redirect(303, '/');
	},
	logout: ({ cookies }) => {
		cookies.delete(SESSION_COOKIE);
		redirect(303, '/login');
	},
};
