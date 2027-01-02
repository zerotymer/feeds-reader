# feeds-reader

This project aims to read RSS, Atom, JSON Feed, and ActivityStreams. The web app works for daily reading; see README.md for what is still planned.

## Product goals

- An RSS-reader-style app. RSS/Atom and JSON Feed must both be supported from the start, side by side.
- ActivityStreams support is the main differentiator from existing readers; do not treat it as an optional extra.
- Baseline reader features follow established apps (reference: Feedly) rather than being designed from scratch. Copy functionality only, not branding, assets, or code.
- Platform: self-hosted web app, installable as a PWA. The server fetches and parses feeds; the browser never fetches them directly (CORS).
- Stack: TypeScript, SvelteKit, SQLite, one Docker container, single user with password login. SQLite is Node's built-in `node:sqlite`.

## Development

- `pnpm test` runs the unit tests (Node's built-in runner, no build step); `pnpm test:e2e` builds the app and drives it in Chromium; `pnpm check` type-checks.
- Selected tests: `node --test --test-name-pattern="Atom" src/lib/server/feed/parse.test.ts`
- This is SvelteKit 3, which differs from 2: config lives in `vite.config.ts`, `#lib` replaces `$lib`, `{@attach enhance()}` replaces `use:enhance`, `refreshAll` replaces `invalidateAll`, and env variables are declared in `src/env.ts`. Check the docs rather than memory.
- Modules covered by unit tests must not import `$app/*` or `#lib`. Node runs the `.ts` files directly, so import with the `.ts` extension and use only erasable TypeScript syntax (no enums or parameter properties).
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
- Search matches `item.search_text`, which database triggers fill through the SQL function `searchable()` registered in `openDatabase`. Other SQLite tools can read the file but cannot write items. If `searchable()` changes, add a migration that refills the column.
- `transaction()` callbacks must be synchronous because the connection is shared.
- Tests use `:memory:` databases and pass `now` explicitly.

## Web app

- Nested layouts split the panes: `(app)` loads the sidebar, `(app)/(list)` the article list, `item/[id]` the article. The list depends only on the query string, so opening an article does not reload it.
- Read and read-later changes go through `mark()` in `src/lib/marks.svelte.ts`, which overlays them on the loaded list. That keeps an article in the unread list while it is being read.
- Board changes reload only `app:boards`. Do not use `refreshAll` while an article is open for reading: it drops read articles from the unread list.
- Never change state in a `load` function: links are preloaded on hover.
- `hooks.server.ts` requires a session for every route except `/login`.
- Only render feed HTML that went through `sanitize()`; `{@html}` is used in exactly one place.
- Keyboard shortcuts are in `(app)/(list)/+layout.svelte` and match physical keys (`event.code`), so they work with a Korean layout active.
- Pages load their data from `GET /api/*` (built in `src/lib/server/views.ts`) through `api()` in universal `load` functions. Do not add server `load` functions under `(app)`: the service worker stores API responses, not SvelteKit's internal data requests.
- `src/service-worker/index.ts` goes to the network first and falls back to stored responses. Rename its `DATA` cache when an API response changes incompatibly.
- `mark()` queues changes in localStorage until the server confirms them. Other changes need a connection.
- The PNG icons in `static/` are rendered from `icon.svg`; regenerate them when it changes.
- The UI is in Korean; code and comments are in English.

## Verification

Run `git diff --check` for tracked changes and review `git status --short` for new files. Run `pnpm test`, `pnpm test:e2e` and `pnpm check` and report any checks you could not run.

CI (`.github/workflows/ci.yml`) runs the same commands on the oldest supported Node and on the Dockerfile's version, and starts the Docker image. Keep its Node versions in step with `engines` and the `Dockerfile`.
