# feeds-reader
Reader - RSS/Atom, JSON Feed, ActivityStreams 

A self-hosted web app (PWA) in progress. Feed parsing, fetching and discovery work as a library; there is no server or UI yet.

## Status

| Format | Parsing |
|---|---|
| RSS 2.0, RSS 1.0 (RDF) | Implemented |
| Atom 1.0 | Implemented |
| JSON Feed 1.0, 1.1 | Implemented |
| ActivityStreams 2.0 (actors, collections) | Implemented, read-only |

Fetching follows redirects, detects the charset, finds feeds advertised by web pages, and refuses private network addresses.
Signed ActivityPub requests are not supported; for servers that require them, the RSS feed is used if there is one.

Planned: storage (SQLite), web UI (SvelteKit), folders, read state, read later, OPML, PWA.

## Development

Requires Node.js 22.18 or later and pnpm.

```sh
pnpm install
pnpm test    # all tests
pnpm check   # type check
node --test --test-name-pattern="Atom" src/lib/server/feed/parse.test.ts   # selected tests
```
