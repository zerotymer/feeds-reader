# feeds-reader
Reader - RSS/Atom, JSON Feed, ActivityStreams 

A self-hosted web app (PWA) in progress. Only the feed parser exists so far; there is no server or UI yet.

## Status

| Format | Parsing |
|---|---|
| RSS 2.0, RSS 1.0 (RDF) | Implemented |
| Atom 1.0 | Implemented |
| JSON Feed 1.0, 1.1 | Implemented |
| ActivityStreams 2.0 (actors, collections) | Implemented, read-only |

Planned: fetching, storage (SQLite), web UI (SvelteKit), folders, read state, read later, OPML, PWA.

## Development

Requires Node.js 22.18 or later and pnpm.

```sh
pnpm install
pnpm test    # all tests
pnpm check   # type check
node --test --test-name-pattern="Atom" src/lib/server/feed/parse.test.ts   # selected tests
```
