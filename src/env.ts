import { building } from '$app/env';
import { defineEnvVars } from '@sveltejs/kit/env';

export const variables = defineEnvVars({
	APP_PASSWORD: {
		description: 'Password for logging in',
		schema: (value) => {
			if (!value && !building) throw new Error('set APP_PASSWORD to the password you want to log in with');
			return value ?? '';
		},
	},
	DATABASE_PATH: {
		description: 'Path of the SQLite database file',
		schema: (value) => value || 'data/feeds.db',
	},
});
