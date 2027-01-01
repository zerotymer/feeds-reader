import { DOMParser, type Element } from '@xmldom/xmldom';
import { FeedParseError } from './feed/parse.ts';

export interface OpmlEntry {
	url: string;
	title?: string | undefined;
	folder?: string | undefined;
}

/** Reads feeds from an OPML file. Nested folders are flattened to the innermost one. */
export function parseOpml(source: string): OpmlEntry[] {
	let root: Element | null;
	try {
		root = new DOMParser({ onError: () => {} }).parseFromString(source.trim(), 'text/xml').documentElement;
	} catch (cause) {
		throw new FeedParseError('Malformed OPML', { cause });
	}
	if (root?.localName !== 'opml') throw new FeedParseError('Not an OPML document');

	const label = (el: Element) => (el.getAttribute('title') || el.getAttribute('text') || '').trim() || undefined;
	return Array.from(root.getElementsByTagName('outline')).flatMap((outline) => {
		const url = URL.parse(outline.getAttribute('xmlUrl')?.trim() ?? '');
		if (url?.protocol !== 'http:' && url?.protocol !== 'https:') return [];
		const parent = outline.parentNode as Element;
		const folder = parent.localName === 'outline' ? label(parent) : undefined;
		return [{ url: url.href, title: label(outline), folder }];
	});
}

const escape = (value: string) =>
	value
		// Control characters are not allowed in XML, not even escaped.
		.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
		.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export function buildOpml(entries: OpmlEntry[]): string {
	const line = ({ url, title = url }: OpmlEntry) =>
		`<outline type="rss" text="${escape(title)}" title="${escape(title)}" xmlUrl="${escape(url)}"/>`;
	const folders = Map.groupBy(entries, (entry) => entry.folder);
	const body = [...folders].map(([folder, feeds]) => {
		const lines = feeds.map(line).join('\n');
		return folder ? `<outline text="${escape(folder)}" title="${escape(folder)}">\n${lines}\n</outline>` : lines;
	});
	return `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
<head><title>feeds-reader</title></head>
<body>
${body.join('\n')}
</body>
</opml>
`;
}
