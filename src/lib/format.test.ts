import assert from 'node:assert/strict';
import { test } from 'node:test';
import { authorName, shortDate } from './format.ts';

test('authorName turns profile URLs into handles and leaves names alone', () => {
	assert.equal(authorName('https://social.example/users/alice'), '@alice@social.example');
	assert.equal(authorName('https://social.example/@alice'), '@alice@social.example');
	assert.equal(authorName('https://blog.example/?author=0'), 'blog.example');
	assert.equal(authorName('Alice: B'), 'Alice: B');
});

test('shortDate is relative for a week', () => {
	const now = Date.parse('2024-06-10T00:00:00Z');
	assert.equal(shortDate('2024-06-10T00:00:00Z', now), '방금');
	assert.match(shortDate('2024-06-09T23:55:00Z', now), /5분 전/);
	assert.match(shortDate('2024-06-09T21:00:00Z', now), /3시간 전/);
	assert.match(shortDate('2024-06-05T00:00:00Z', now), /5일 전/);
	assert.match(shortDate('2024-05-01T12:00:00Z', now), /2024/);
});
