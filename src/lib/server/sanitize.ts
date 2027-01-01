import sanitizeHtml from 'sanitize-html';
import { decodeEntities } from './feed/parse.ts';

/** Address of the first real image in the HTML, for previews. */
export function firstImage(html: string, base?: string | null): string | undefined {
	for (const [tag] of html.matchAll(/<img\b[^<>]*>/gi)) {
		// Sanitizing the tag resolves its address and drops tracking pixels.
		const src = / src="([^"]+)"/.exec(sanitize(tag, base))?.[1];
		if (src) return decodeEntities(src);
	}
	return undefined;
}

const MEDIA = ['img', 'video', 'audio', 'source'];

/** Makes untrusted feed HTML safe to display. Relative URLs are resolved against `base`. */
export function sanitize(html: string, base?: string | null): string {
	const absolute = (value: string | undefined): string | undefined => {
		const url = value ? URL.parse(value, base ?? undefined) : null;
		return url && ['http:', 'https:', 'mailto:'].includes(url.protocol) ? url.href : undefined;
	};
	const link = (href: string | undefined): sanitizeHtml.Attributes => {
		const url = absolute(href);
		return url ? { href: url, target: '_blank', rel: 'noopener noreferrer' } : {};
	};
	const media = (tagName: string, { src, ...attribs }: sanitizeHtml.Attributes): sanitizeHtml.Tag => {
		const url = absolute(src);
		return { tagName, attribs: { ...attribs, ...(url && { src: url }) } };
	};

	return sanitizeHtml(html, {
		allowedTags: [...sanitizeHtml.defaults.allowedTags, ...MEDIA, 'del', 'ins', 'details', 'summary'],
		allowedAttributes: {
			'*': ['lang', 'dir', 'title'],
			a: ['href', 'target', 'rel'],
			img: ['src', 'alt', 'width', 'height', 'loading', 'referrerpolicy'],
			video: ['src', 'controls', 'preload'],
			audio: ['src', 'controls', 'preload'],
			source: ['src', 'type'],
			ol: ['start'],
			td: ['colspan', 'rowspan'],
			th: ['colspan', 'rowspan'],
		},
		allowedSchemes: ['http', 'https', 'mailto'],
		nestingLimit: 100,
		transformTags: {
			a: (tagName, attribs) => ({ tagName, attribs: { title: attribs.title ?? '', ...link(attribs.href) } }),
			// Embeds such as videos become plain links.
			iframe: (_, { src }) => ({ tagName: 'a', attribs: link(src), text: absolute(src) ?? '' }),
			img: (tagName, attribs) => media(tagName, { ...attribs, loading: 'lazy', referrerpolicy: 'no-referrer' }),
			video: (tagName, attribs) => media(tagName, { ...attribs, controls: 'controls', preload: 'none' }),
			audio: (tagName, attribs) => media(tagName, { ...attribs, controls: 'controls', preload: 'none' }),
			source: media,
		},
		// Images without a usable address, and tracking pixels.
		exclusiveFilter: ({ tag, attribs }) =>
			tag === 'img' && (!attribs.src || attribs.width === '1' || attribs.height === '1'),
	});
}
