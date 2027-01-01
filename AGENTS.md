# feeds-reader

This project aims to read RSS, Atom, JSON Feed, and ActivityStreams. Feed parsing, fetching, storage and polling exist as a library; there is no server or UI yet.

## Product goals

- An RSS-reader-style app. RSS/Atom and JSON Feed must both be supported from the start, side by side.
- ActivityStreams support is the main differentiator from existing readers; do not treat it as an optional extra.
- Baseline reader features follow established apps (reference: Feedly) rather than being designed from scratch. Copy functionality only, not branding, assets, or code.
- Platform: self-hosted web app, installable as a PWA. The server fetches and parses feeds; the browser never fetches them directly (CORS).
- Stack: TypeScript, SvelteKit, SQLite, one Docker container, single user with password login. SQLite is Node's built-in `node:sqlite`. SvelteKit is not set up yet.

## Development

- `pnpm test` runs all tests (Node's built-in runner, no build step); `pnpm check` type-checks.
- Selected tests: `node --test --test-name-pattern="Atom" src/lib/server/feed/parse.test.ts`
- Node runs the `.ts` files directly, so import with the `.ts` extension and use only erasable TypeScript syntax (no enums or parameter properties).
- Distinguish implemented feed formats from planned support in the README.
- For parser changes, use small local fixtures for each affected format. Cover valid entries, missing optional fields, and malformed input without relying on live feeds.
- Treat feed content as untrusted. If rendering HTML, sanitize it before display.

## Feed parsing

`parseFeed(source, feedUrl)` in `src/lib/server/feed/parse.ts` detects the format from the content and maps every format to one `Feed`/`FeedItem` model. It does no I/O.

- `contentHtml` is raw, untrusted HTML. `title` and `summary` are plain text and must be rendered as text.
- `FeedItem.id` is unique only within a feed.

## Feed fetching

`loadFeed(url)` in `load.ts` is the entry point: it fetches, parses, discovers feeds in web pages, and follows ActivityStreams actor -> outbox -> first page.

- Make every request to a feed-supplied URL through `fetchDocument` in `fetch.ts`. It blocks private addresses at DNS lookup and on each redirect; the global `fetch` does not.
- ActivityStreams is requested first. If the server refuses (e.g. mastodon.social wants signed requests), one retry asks for RSS/Atom/HTML instead.
- Tests use a local server and pass `allowAddress`; never relax the default.

## Storage and polling

In `src/lib/server/`: `db.ts` opens the database and holds the schema, `store.ts` holds the queries, `poll.ts` subscribes and polls.

- Schema changes: append to `MIGRATIONS` in `db.ts`; never edit an entry that has been released.
- `item.date` is set once: the published date, or the first-seen time when that is missing or in the future. Re-saving an item never changes its date, read or read-later state.
- ActivityStreams boosts arrive as bare URLs and are stored with `pending = 1` until `poll.ts` fetches the post. Author names live in `actor` and are joined in `listItems`.
- `transaction()` callbacks must be synchronous because the connection is shared.
- Tests use `:memory:` databases and pass `now` explicitly.

## Verification

Run `git diff --check` for tracked changes and review `git status --short` for new files. Run `pnpm test` and `pnpm check` and report any checks you could not run.
