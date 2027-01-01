import { createHmac, scrypt, scryptSync, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

export const SESSION_SECONDS = 90 * 24 * 60 * 60;
const MAX_FAILURES = 10;
const WINDOW_MS = 15 * 60_000;
const SALT = 'feeds-reader session';

const derive = promisify<string, string, number, Buffer>(scrypt);

/**
 * Single-user login. A session is a signed expiry time whose key comes from the
 * password, so nothing is stored and changing the password ends every session.
 */
export function createAuth(password: string) {
	const key = scryptSync(password, SALT, 32);
	const sign = (expires: string) => createHmac('sha256', key).update(expires).digest('hex');
	// ponytail: per-address counter in memory; behind a proxy without ADDRESS_HEADER everyone shares one.
	const failures = new Map<string, { count: number; until: number }>();

	return {
		async login(input: string, address: string, now = Date.now()): Promise<'ok' | 'wrong' | 'limited'> {
			for (const [ip, entry] of failures) if (entry.until <= now) failures.delete(ip);
			const entry = failures.get(address) ?? { count: 0, until: now + WINDOW_MS };
			if (entry.count >= MAX_FAILURES) return 'limited';
			// Counted before the slow comparison, so parallel guesses cannot slip through.
			entry.count++;
			failures.set(address, entry);
			if (!timingSafeEqual(await derive(input, SALT, 32), key)) return 'wrong';
			failures.delete(address);
			return 'ok';
		},
		createSession(now = Date.now()): string {
			const expires = String(now + SESSION_SECONDS * 1000);
			return `${expires}.${sign(expires)}`;
		},
		isValidSession(session: string | undefined, now = Date.now()): boolean {
			const [expires = '', signature = ''] = (session ?? '').split('.');
			const expected = Buffer.from(sign(expires));
			const actual = Buffer.from(signature);
			return actual.length === expected.length && timingSafeEqual(actual, expected) && Number(expires) > now;
		},
	};
}
