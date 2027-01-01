const relative = new Intl.RelativeTimeFormat('ko', { numeric: 'auto', style: 'narrow' });

/** "3시간 전" within a week, a date after that. */
export function shortDate(iso: string, now = Date.now()): string {
	const minutes = Math.round((Date.parse(iso) - now) / 60_000);
	if (minutes >= 0) return '방금';
	if (minutes > -60) return relative.format(minutes, 'minute');
	if (minutes > -24 * 60) return relative.format(Math.round(minutes / 60), 'hour');
	if (minutes > -7 * 24 * 60) return relative.format(Math.round(minutes / (24 * 60)), 'day');
	return new Date(iso).toLocaleDateString('ko', { dateStyle: 'medium' });
}

/** ActivityStreams authors may be known only by profile URL; show those as a handle. */
export function authorName(author: string): string {
	const url = URL.parse(author);
	if (!url || !/^https?:$/.test(url.protocol)) return author;
	const name = url.pathname.split('/').filter(Boolean).at(-1)?.replace(/^@/, '');
	return name ? `@${name}@${url.host}` : url.host;
}
