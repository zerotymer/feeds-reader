# feeds-reader

This project aims to read RSS, Atom, JSON Feed, and ActivityStreams. Only the feed parser exists so far; there is no server or UI yet.

## Product goals

- An RSS-reader-style app. RSS/Atom and JSON Feed must both be supported from the start, side by side.
- ActivityStreams support is the main differentiator from existing readers; do not treat it as an optional extra.
- Baseline reader features follow established apps (reference: Feedly) rather than being designed from scratch. Copy functionality only, not branding, assets, or code.
- Platform: self-hosted web app, installable as a PWA. The server fetches and parses feeds; the browser never fetches them directly (CORS).
- Stack: TypeScript, SvelteKit, SQLite, one Docker container, single user with password login. SvelteKit and SQLite are not set up yet.

## Development

- `pnpm test` runs all tests (Node's built-in runner, no build step); `pnpm check` type-checks.
- Selected tests: `node --test --test-name-pattern="Atom" src/lib/server/feed/parse.test.ts`
- Node runs the `.ts` files directly, so import with the `.ts` extension and use only erasable TypeScript syntax (no enums or parameter properties).
- Distinguish implemented feed formats from planned support in the README.
- For parser changes, use small local fixtures for each affected format. Cover valid entries, missing optional fields, and malformed input without relying on live feeds.
- Treat feed content as untrusted. If rendering HTML, sanitize it before display.

## Feed parsing

`parseFeed(source, feedUrl)` in `src/lib/server/feed/parse.ts` detects the format from the content and maps every format to one `Feed`/`FeedItem` model. It does no I/O.

- The future fetcher must follow `nextUrl`: an ActivityStreams actor points to its outbox, which points to its first page, so items may only appear on the third document.
- `contentHtml` is raw, untrusted HTML. `title` and `summary` are plain text and must be rendered as text.
- `FeedItem.id` is unique only within a feed.

## Verification

Run `git diff --check` for tracked changes and review `git status --short` for new files. Run `pnpm test` and `pnpm check` and report any checks you could not run.
