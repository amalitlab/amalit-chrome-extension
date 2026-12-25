#!/usr/bin/env node
// amalit-chrome-extension#26: refresh test/server-schema.graphql from the server, instead of by hand.
//
//   node scripts/refresh-server-schema.mjs --sha <40-char amalit-server commit> --sdl <schema.graphql>
//   node scripts/refresh-server-schema.mjs --sha <40-char amalit-server commit> --url <https://server/graphql> [--token-env NAME]
//
// The operations to keep are the ones lib/api.js actually sends (every exported call is run against a stub, as
// test/api-schema.test.mjs does), so a new operation is kept without editing a list. Add --check to compare instead of
// writing (no --sha needed): it exits 1 when the committed fixture is a different schema from the one the server gives, in any order.
// --out <file> writes somewhere else (the tests do).
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildClientSchema, buildSchema, getIntrospectionQuery, lexicographicSortSchema, parse, printSchema, Kind } from 'graphql';
import { pruneSchema, fixtureHeader } from './lib/prune-schema.mjs';
import { captureOperations } from '../test/support/capture-operations.mjs';

const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const fail = (code, msg) => { console.error(msg); process.exit(code); };
const fixturePath = flag('out') ?? fileURLToPath(new URL('../test/server-schema.graphql', import.meta.url));
const check = args.includes('--check');

// --check compares what the schema SAYS, not how it is laid out: the same schema in another definition order is current.
const canonical = (sdl) => printSchema(lexicographicSortSchema(buildSchema(sdl)));

const sha = flag('sha');
if (!check && !/^[0-9a-f]{40}$/.test(sha ?? '')) fail(2, '--sha must be the full 40-character commit of amalit-server the schema was read from');

let fullSdl;
if (flag('sdl')) {
  fullSdl = readFileSync(flag('sdl'), 'utf8');
} else if (flag('url')) {
  let token;
  if (flag('token-env')) {
    token = process.env[flag('token-env')];
    if (!token) fail(2, `--token-env ${flag('token-env')}: that environment variable is not set (an unauthenticated request would be sent otherwise)`);
  }
  let res;
  try {
    res = await fetch(flag('url'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ query: getIntrospectionQuery() }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e) {
    fail(1, `introspection failed: ${e.message}`);
  }
  if (!res.ok) fail(1, `introspection failed: HTTP ${res.status}`);
  const payload = await res.json();
  if (payload.errors?.length || !payload.data) fail(1, `introspection failed: ${(payload.errors ?? []).map((e) => e.message).join('; ') || 'no data in the answer'}`);
  fullSdl = printSchema(buildClientSchema(payload.data));
} else {
  fail(2, 'give --sdl <file> or --url <graphql endpoint>');
}

// Root fields used: the first selections of every captured operation (fragments followed, __typename ignored).
const roots = { Query: new Set(), Mutation: new Set() };
const collect = (set, selections) => {
  for (const sel of selections) {
    if (sel.kind === Kind.FIELD && !sel.name.value.startsWith('__')) set.add(sel.name.value);
    else if (sel.kind === Kind.INLINE_FRAGMENT) collect(set, sel.selectionSet.selections);
  }
};
for (const { query } of await captureOperations()) {
  const op = parse(query).definitions.find((d) => d.kind === Kind.OPERATION_DEFINITION);
  collect(roots[op.operation === 'mutation' ? 'Mutation' : 'Query'], op.selectionSet.selections);
}
let pruned;
try {
  pruned = pruneSchema(fullSdl, { Query: [...roots.Query].sort(), Mutation: [...roots.Mutation].sort() });
} catch (e) {
  fail(1, e.message);
}

if (check) {
  const same = canonical(readFileSync(fixturePath, 'utf8')) === canonical(pruned);
  console.log(same ? 'fixture is current' : 'fixture differs from the server schema');
  process.exit(same ? 0 : 1);
}
writeFileSync(fixturePath, fixtureHeader({ sha }) + '\n' + pruned + '\n');
console.log(`wrote ${fixturePath} from amalit-server ${sha}`);
