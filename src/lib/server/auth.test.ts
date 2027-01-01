import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAuth, SESSION_SECONDS } from './auth.ts';

test('sessions: valid until they expire, tamper-proof, bound to the password', () => {
	const auth = createAuth('secret');
	const session = auth.createSession(0);
	assert.equal(auth.isValidSession(session, 1), true);
	assert.equal(auth.isValidSession(session, SESSION_SECONDS * 1000), false);
	assert.equal(auth.isValidSession(session.replace(/^\d+/, '9999999999999'), 1), false);
	assert.equal(createAuth('other').isValidSession(session, 1), false);
	for (const bad of [undefined, '', '.', 'x', '9999999999999.']) assert.equal(auth.isValidSession(bad, 1), false);
});

test('login: ten failures lock an address for a while, others are unaffected', async () => {
	const auth = createAuth('secret');
	const guesses = await Promise.all(Array.from({ length: 12 }, () => auth.login('guess', 'a', 0)));
	assert.equal(guesses.filter((r) => r === 'wrong').length, 10);
	assert.equal(await auth.login('secret', 'a', 1), 'limited');
	assert.equal(await auth.login('secret', 'b', 1), 'ok');
	assert.equal(await auth.login('secret', 'a', 15 * 60_000), 'ok');
});
