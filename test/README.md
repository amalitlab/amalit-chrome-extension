# Tests

`npm install && npm test` (Node 20+, dev dependency `graphql` only; nothing here ships, `scripts/package.sh` packages an explicit file list).

## `api-schema.test.mjs`

Runs every operation `lib/api.js` exports, captures the query text **and the variables** it would send, and validates both against
`server-schema.graphql`. The variables are coerced against the declared variable types, so a wrong input field such as
`ImportNodeInput.memoryId` fails even though the query text alone is valid. A new exported operation that the test does not know fails
the test until it is added, so an operation cannot escape the check.

## `server-schema.graphql` and how to refresh it

A subset of the amalit-server GraphQL schema: the operations `lib/api.js` sends plus every type they reach. Names, arguments and
nullability are the server's; descriptions are stripped. The second line of the file names the amalit-server commit it was cut from.

Refresh it whenever the server changes an operation the extension uses, **and before each store release**:

```
node scripts/refresh-server-schema.mjs --sha <40-char amalit-server commit> --url https://<server>/graphql --token-env AMALIT_TOKEN
node scripts/refresh-server-schema.mjs --sha <40-char amalit-server commit> --sdl <the server's schema as SDL>
```

The script runs every operation `lib/api.js` exports against a stub (the same harness as `api-schema.test.mjs`), keeps exactly the
root fields they select and every type those reach, and rewrites the fixture and its header. Add `--check` to compare without writing
(exit 1 when the fixture differs). `refresh-schema.test.mjs` pins the cut itself: it keeps what is named, drops the rest, fails on a
root field the server lacks, and leaves the committed fixture unchanged when run on it. A stale fixture makes `api-schema.test.mjs`
pass on a query the server would refuse; that is how the queries it replaces went stale.

## `org-load.test.mjs`, `naming.test.mjs`

The organization switcher's fetch-failure hint, and the `orgRef`/`appRef` names the popup uses for what it sends to the server.

## `servers.test.mjs`

Several servers: address checks, the list, tokens and stored choices staying with their own server, the worker using the server a
message names, the move from single-server storage, and that every file the pages load is packaged.
