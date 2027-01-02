# feeds-reader
Reader - RSS/Atom, JSON Feed, ActivityStreams 

A self-hosted web app for one user. Subscribe to sites, feeds and Mastodon-style profiles, sort them into folders, and read them in one place.

## Status

| Format | Parsing |
|---|---|
| RSS 2.0, RSS 1.0 (RDF) | Implemented |
| Atom 1.0 | Implemented |
| JSON Feed 1.0, 1.1 | Implemented |
| ActivityStreams 2.0 (actors, collections) | Implemented, read-only |

Fetching follows redirects, detects the charset, finds feeds advertised by web pages, and refuses private network addresses.
Signed ActivityPub requests are not supported; for servers that require them, the RSS feed is used if there is one.

Subscriptions, folders, read state and read later are stored in SQLite. Feeds are polled every 30 minutes, less often while they fail.
Items are kept until their feed is deleted.

Feed HTML is sanitized before display, and a Content Security Policy blocks scripts in it. Images load directly from their own servers.

Search covers the titles and text of all stored items, read ones included, or only those of the open feed or folder.

Articles can be collected on named boards, next to the single read-later list.

The newest 50 unread and 50 read-later articles are stored on the device whenever the app is open, and can be read while the server is unreachable. Read and read-later changes are sent once it is back. Images are not stored. Logging out removes the stored articles.

Also included: keyboard shortcuts (press `?`), a card view, OPML import and export, and installation as an app (PWA).

Planned: push notifications.

## Development

Requires Node.js 22.18 or later and pnpm. SQLite is the one built into Node.js, which prints an `ExperimentalWarning` on version 22.

```sh
cp .env.example .env   # then set APP_PASSWORD
pnpm install
pnpm dev        # development server
pnpm test       # unit tests
pnpm test:e2e   # builds the app and tests it in Chromium (once: pnpm exec playwright install chromium)
pnpm check      # type check
node --test --test-name-pattern="Atom" src/lib/server/feed/parse.test.ts   # selected tests
```

## Running

With Docker:

```sh
cp .env.example .env     # then set APP_PASSWORD and ORIGIN
docker compose up -d --build
```

Without Docker:

```sh
pnpm build
pnpm start      # reads .env; listens on port 3000
```

- Set `ORIGIN` to the exact address you open in the browser (e.g. `http://192.168.0.10:3000` or `https://feeds.example.com`). Otherwise logging in fails with "Cross-site POST form submissions are forbidden".
- Use HTTPS through a reverse proxy when the app is reachable from outside your network. Behind a proxy, set `ADDRESS_HEADER` (e.g. `X-Forwarded-For`) so that login throttling sees the real client address.
- Installing as an app and offline reading need HTTPS, except on `localhost`.
- All data is in the SQLite file at `DATABASE_PATH`, or in the `data` volume with Docker. Stop the app before copying the file. Changing `APP_PASSWORD` logs out every device.
