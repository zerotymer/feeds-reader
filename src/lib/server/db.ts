import { DatabaseSync } from 'node:sqlite';

// Append only: each entry runs once, tracked by PRAGMA user_version.
// All times are ISO 8601 UTC strings, so they sort as text.
const MIGRATIONS = [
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
];

export function openDatabase(path: string): DatabaseSync {
	const db = new DatabaseSync(path);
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
