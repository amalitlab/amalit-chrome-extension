# Amalit Chrome Extension

A tabbed [Amalit](https://api-us.amalit.ai) client in your browser toolbar — **Find**,
**Import**, **Tasks**, and **Memories**. Search your knowledge graph, clip web pages (even ones
behind a login), browse memories and runnable tasks, and copy URNs / portal links — all from a
popup.

It authenticates with the same OAuth 2.1 + PKCE + Dynamic Client Registration flow as the
Amalit CLI and macOS app, and captures content by reading the DOM you're already viewing, so
pages behind a login you're signed into (a Reddit thread, a private doc) are clipped without a
second authentication.

## Install

**From the Chrome Web Store (recommended):**

> **[Amalit Chrome Extension on the Chrome Web Store](https://chromewebstore.google.com/detail/enmjdbkfbgakhgkbaihkjjdajdbpbood)**
> — store ID `enmjdbkfbgakhgkbaihkjjdajdbpbood`

Add it, pin the icon, click it, and **Sign in to Amalit**.

## Features

- **Find** — cross-entity search (nodes, memories, apps, …) with server-side pagination.
- **Import** — clip the current page (**URL** or **Full HTML**, captured from your
  authenticated tab) or a **local file** (MD/HTML/text; PDF coming), stored via `importNode`.
  Optional **App → task** to process the import.
- **Tasks** — browse and run runnable task nodes.
- **Memories** — browse your memories.
- **Active-organization switcher** — scope every tab to one org, or to **All organizations** (the default; the server no longer has a personal organization, `hrn:node:us.amalit.ai:specs:cor:acl:080:01`).
- **URN chips** everywhere — copy a node/memory URN or a shareable portal link in one click.
- **Several servers** — start with Amalit US, add others by address, and switch between them. Each has its own account,
  sign-in and saved choices; the popup shows one at a time.
- **OAuth login** against the chosen server via `chrome.identity.launchWebAuthFlow`.

## Servers

Choose **Manage servers…** in the popup's server list (it is also the extension's options page). Enter the server's **API** address,
such as `api-us.amalit.ai`, not its website. Chrome asks for access to that one site, and the extension then checks that an
Amalit server answers there before adding it. The portal address is optional; without it, portal links are hidden.

- A server is its https origin. Tokens, client registrations and saved choices are stored under `server|<origin>|…`
  (`lib/servers.js`), every request names its server, and a token is only ever sent to the server that issued it.
- All of a server's OAuth endpoints must be on its own origin, or it is refused.
- Updating from 0.2.x keeps saved choices under Amalit US, and asks for one new sign-in.
- Removing a server deletes its sign-in, saved choices and import profiles from this browser, and gives up Chrome's access to it.

## Server compatibility

The queries use the server's current names: `orgRef` (memories, apps, search, tasks), `appRef` (an App's tasks), `nodeRef` (running a
task: its URN or id), `memoryRef` (importing into a memory). A server that still takes `orgId`/`appId` refuses them, and a build older
than this one refuses a current server. Checked against hadron-server main `7423006b59` (server 0.134.0 to 0.137.0). `npm test`
validates every operation against `test/server-schema.graphql`; see `test/README.md` for when to refresh it.

## Develop (load unpacked)

1. Open `chrome://extensions`.
2. Enable **Developer mode** (top-right).
3. Click **Load unpacked** and select this directory.
4. Pin the "Amalit Chrome Extension" icon and click it.

The unpacked build pins its ID via the `key` in `manifest.json`, so the OAuth redirect URI is
stable for local testing (this key is **stripped** from the store build — the store assigns the
published ID above, and DCR re-registers whichever redirect applies):

```
Dev (unpacked) ID: ccigdjebbcfljhappibfcfgkcmomiccb
Dev redirect:      https://ccigdjebbcfljhappibfcfgkcmomiccb.chromiumapp.org/
```

The extension registers itself with the server (Dynamic Client Registration) the first time you
sign in and caches the resulting `client_id`.

## Usage

1. Click the toolbar icon → **Sign in to Amalit** (a browser window handles the OAuth consent).
2. Choose **Page URL** or **Full HTML content**.
3. Pick a **target memory**, adjust the **node name** and **LOC / URN**.
4. (Optional) Choose an **App**, then a **task** to process the clip.
5. **Send to Amalit**.

## Packaging & distribution

Build a Chrome Web Store-ready zip:

```
scripts/package.sh              # store build → dist/amalit-chrome-extension-<version>.zip
scripts/package.sh --keep-key   # keep the pinned dev ID (for sideloading/testing)
```

The store build strips the manifest `key`; the Web Store assigns the extension ID on first
upload. OAuth still works with any assigned ID because the extension self-registers its
redirect URI (`https://<id>.chromiumapp.org/`) via Dynamic Client Registration.

To publish: create a [Chrome Web Store developer account](https://chrome.google.com/webstore/devconsole)
(one-time $5 fee), upload the zip, complete the listing (description, screenshots, a privacy
policy URL, and permission justifications for `identity`/`scripting`/`activeTab` + the
`api-us.amalit.ai` host and the optional hosts), then submit for review. After it's live, users install with one
click. (Sideloading unpacked/.crx is blocked on stable Chrome, so the store — or an enterprise
force-install policy — is the path for reaching others.)

## Architecture

```
manifest.json     MV3 manifest (permissions, pinned key, popup, service worker)
background.js     Service worker — owns OAuth, GraphQL, and page capture
popup.html/.css/.js   Toolbar popup UI
servers.html/.js  "Manage servers" page (options page, opens in a tab)
lib/config.js     The built-in server, OAuth scope, portal links
lib/servers.js    The list of servers, the active one, per-server storage keys, migration from 0.2.x
lib/bridge.js     Messages from the pages to the service worker
lib/oauth.js      PKCE, discovery, DCR, launchWebAuthFlow, token exchange/storage
lib/api.js        GraphQL client + operations (memories, apps, appNodes, createNode/updateNode, runTask)
lib/capture.js    chrome.scripting page-context capture (url / title / outerHTML)
icons/            Toolbar/action icons
```

Tokens and the cached client registration live in `chrome.storage.local`. The popup never
handles the token directly — it messages the service worker for every privileged action.

## Notes / limitations

- **Background processing:** node creation currently uses `createNode` (with an `updateNode`
  fallback on a loc collision, so a re-clip replaces the previous capture) and the App-task step
  calls the `runTask` mutation, which renders synchronously. A dedicated server-side
  `importNode` API (accepting either a URL for later server-side fetch or inline content, plus
  the target node) is planned — migrating to it is a contained change in `lib/api.js`.
- **Full HTML** is sent as the rendered DOM with scripts, stylesheets, comments,
  and large inline data-URIs stripped (no readability extraction). This keeps
  clips under the server body limit and gives the processing task cleaner input.
  The server accepts bodies up to 25mb (`express.json({ limit: '25mb' })`).
- Chrome 116+ (MV3, `chrome.scripting`, service-worker modules).
