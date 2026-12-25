# Tests

`npm install && npm test` (Node 20+, dev dependency `graphql` only; nothing here ships, `scripts/package.sh` packages an explicit file list).

## `api-schema.test.mjs`

Runs every operation `lib/api.js` exports, captures the query text **and the variables** it would send, and validates both against
`server-schema.graphql`. The variables are coerced against the declared variable types, so a wrong input field such as
`ImportNodeInput.memoryId` fails even though the query text alone is valid. A new exported operation that the test does not know fails
the test until it is added, so an operation cannot escape the check.

## `server-schema.graphql` and how to refresh it

A subset of the hadron-server GraphQL schema: the operations `lib/api.js` sends plus every type they reach. Names, arguments and
nullability are the server's; descriptions are stripped. The header names the server commit it was cut from.

Refresh it whenever the server changes an operation the extension uses, **and before each store release**, from a running server's
introspection (`npx graphql-inspector`/`get-graphql-schema`) or from the server's `typeDefs.ts` modules, keeping only what the
extension reaches. A stale fixture makes this test pass on a query the server would refuse; that is how the queries it replaces went
stale. The refresh is a human step because the server's schema is composed from four modules at build time.
