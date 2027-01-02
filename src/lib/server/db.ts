import { DatabaseSync } from 'node:sqlite';
import { htmlToText } from './feed/parse.ts';

// Append only: each entry runs once, tracked by PRAGMA user_version.
// All times are ISO 8601 UTC strings, so they sort as text.
export const MIGRATIONS = [
	`
	CREATE TABLE folder (
		id INTEGER PRIMARY KEY,
		name TEXT NOT NULL UNIQUE
	) STRICT;

	CREATE TABLE feed (
		id INTEGER PRIMARY KEY,
		url TEXT NOT NULL UNIQUE,
		title TEXT,
		custom_title TEXT,
		home_url TEXT,
		folder_id INTEGER REFERENCES folder(id) ON DELETE SET NULL,
		etag TEXT,
		last_modified TEXT,
		next_fetch_at TEXT NOT NULL,
		failures INTEGER NOT NULL DEFAULT 0,
		error TEXT
	) STRICT;
	CREATE INDEX feed_folder ON feed(folder_id);
	CREATE INDEX feed_due ON feed(next_fetch_at);

	CREATE TABLE item (
		id INTEGER PRIMARY KEY,
		feed_id INTEGER NOT NULL REFERENCES feed(id) ON DELETE CASCADE,
		guid TEXT NOT NULL,
		url TEXT,
		title TEXT,
		content_html TEXT, -- untrusted
		content_text TEXT,
		summary TEXT,
		author TEXT,
		attachments TEXT NOT NULL, -- JSON
		date TEXT NOT NULL, -- published, or first seen when missing or in the future
		read INTEGER NOT NULL DEFAULT 0,
		read_later INTEGER NOT NULL DEFAULT 0,
		pending INTEGER NOT NULL DEFAULT 0, -- a boost whose post must still be fetched
		UNIQUE (feed_id, guid)
	) STRICT;
	CREATE INDEX item_date ON item(date, id);
	CREATE INDEX item_feed_date ON item(feed_id, date, id);
	CREATE INDEX item_unread ON item(feed_id) WHERE read = 0;
	CREATE INDEX item_later ON item(date, id) WHERE read_later = 1;
	CREATE INDEX item_pending ON item(feed_id) WHERE pending = 1;

	-- Names of ActivityStreams authors, which feeds identify only by URL.
	CREATE TABLE actor (
		url TEXT PRIMARY KEY,
		name TEXT -- NULL when the server refuses to tell
	) STRICT;
	`,
	`
	-- Plain text of the item, kept current by the triggers. See searchable().
	ALTER TABLE item ADD COLUMN search_text TEXT NOT NULL DEFAULT '';
	UPDATE item SET search_text = searchable(title, summary, content_text, content_html);
	CREATE TRIGGER item_search_insert AFTER INSERT ON item BEGIN
		UPDATE item SET search_text = searchable(new.title, new.summary, new.content_text, new.content_html) WHERE id = new.id;
	END;
	CREATE TRIGGER item_search_update AFTER UPDATE OF title, summary, content_text, content_html ON item BEGIN
		UPDATE item SET search_text = searchable(new.title, new.summary, new.content_text, new.content_html) WHERE id = new.id;
	END;
	`,
	`
	CREATE TABLE board (
		id INTEGER PRIMARY KEY,
		name TEXT NOT NULL UNIQUE
	) STRICT;

	CREATE TABLE board_item (
		board_id INTEGER NOT NULL REFERENCES board(id) ON DELETE CASCADE,
		item_id INTEGER NOT NULL REFERENCES item(id) ON DELETE CASCADE,
		PRIMARY KEY (board_id, item_id)
	) STRICT, WITHOUT ROWID;
	CREATE INDEX board_item_item ON board_item(item_id);
	`,
];

/** Makes text comparable: ignores case, full-width forms and how Hangul is composed. */
export const foldText = (text: string) => text.normalize('NFKC').toLowerCase();

function searchable(title: unknown, summary: unknown, text: unknown, html: unknown): string {
	const body = htmlToText((html as string | null) ?? undefined);
	return foldText([title, summary, text, body].filter(Boolean).join('\n'));
}

export function openDatabase(path: string): DatabaseSync {
	const db = new DatabaseSync(path);
	db.function('searchable', { deterministic: true }, searchable);
	db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
	const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
	if (version > MIGRATIONS.length) throw new Error('Database was created by a newer version of this app');
	MIGRATIONS.slice(version).forEach((sql, i) => {
		transaction(db, () => db.exec(`${sql}; PRAGMA user_version = ${version + i + 1};`));
	});
	return db;
}

/** The callback must be synchronous: the connection is shared. */
export function transaction<T>(db: DatabaseSync, run: () => T): T {
	db.exec('BEGIN IMMEDIATE');
	try {
		const result = run();
		db.exec('COMMIT');
		return result;
	} catch (error) {
		db.exec('ROLLBACK');
		throw error;
	}
}
