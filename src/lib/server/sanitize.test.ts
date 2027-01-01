import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firstImage, sanitize } from './sanitize.ts';

const BASE = 'https://example.com/blog/1';

test('nothing executable survives', () => {
	const attacks = [
		'<script>alert(1)</script>',
		'<img src=x onerror=alert(1)>',
		'<a href="javascript:alert(1)">x</a>',
		'<a href=" jAvA\tscript:alert(1)">x</a>',
		'<a href="data:text/html,<script>alert(1)</script>">x</a>',
		'<svg onload=alert(1)><script>alert(1)</script></svg>',
		'<math><mtext><style><img src=x onerror=alert(1)></style></mtext></math>',
		'<iframe src="javascript:alert(1)"></iframe>',
		'<iframe srcdoc="<script>alert(1)</script>"></iframe>',
		'<form action="/login"><input name=a><button>x</button></form>',
		'<p style="position:fixed" id="x" class="y" onclick="alert(1)">x</p>',
		'<video src="javascript:alert(1)" onplay=alert(1)></video>',
		'<base href="https://evil.example/"><meta http-equiv=refresh content=0><link rel=stylesheet href=x><object data=x></object>',
	];
	for (const html of attacks) {
		assert.doesNotMatch(
			sanitize(html, BASE),
			/alert|javascript|<(script|style|svg|iframe|form|input|button|base|meta|link|object)|\s(on\w+|style|id|class|srcdoc)=/i,
			html,
		);
	}
});

test('ordinary formatting is kept and links open safely', () => {
	assert.equal(sanitize('<h2>A</h2><p>b <strong>c</strong></p>', BASE), '<h2>A</h2><p>b <strong>c</strong></p>');
	const link = sanitize('<a href="../about">x</a>', BASE);
	assert.match(link, /href="https:\/\/example\.com\/about"/);
	assert.match(link, /target="_blank"/);
	assert.match(link, /rel="noopener noreferrer"/);
});

test('images: resolved and private, tracking pixels removed', () => {
	const img = sanitize('<img src="/a.png" alt="A" srcset="x 2x">', BASE);
	assert.match(img, /src="https:\/\/example\.com\/a\.png"/);
	assert.match(img, /referrerpolicy="no-referrer"/);
	assert.doesNotMatch(img, /srcset/);
	assert.equal(sanitize('<img src="https://t.example/p.gif" width="1" height="1">', BASE), '');
	assert.equal(sanitize('<img src="/a.png">'), ''); // no base to resolve against
});

test('embeds become links', () => {
	const html = sanitize('<iframe src="https://www.youtube.com/embed/x"></iframe>', BASE);
	assert.match(html, /^<a [^>]*href="https:\/\/www\.youtube\.com\/embed\/x"[^>]*>https:\/\/www\.youtube\.com\/embed\/x<\/a>$/);
});

test('firstImage skips tracking pixels and unsafe addresses', () => {
	const html = '<img src="/p.gif" width=1><img src="javascript:x"><p><img alt="a" src="/a.png?x=1&amp;y=2"><img src="/b.png">';
	assert.equal(firstImage(html, BASE), 'https://example.com/a.png?x=1&y=2');
	assert.equal(firstImage('<p>none</p>', BASE), undefined);
});
