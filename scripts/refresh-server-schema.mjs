#!/usr/bin/env node
// amalit-chrome-extension#26: refresh test/server-schema.graphql from the server, instead of by hand.
//
//   node scripts/refresh-server-schema.mjs --sha <40-char amalit-server commit> --sdl <schema.graphql>
//   node scripts/refresh-server-schema.mjs --sha <40-char amalit-server commit> --url <https://server/graphql> [--token-env NAME]
//
// The operations to keep are the ones lib/api.js actually sends (every exported call is run against a stub, as
// test/api-schema.test.mjs does), so a new operation is kept without editing a list. Add --check to compare instead of
// writing: it exits 1 when the committed fixture differs from what the server's schema would give.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildClientSchema, getIntrospectionQuery, parse, printSchema, Kind } from 'graphql';
import { pruneSchema, fixtureHeader } from './lib/prune-schema.mjs';
import { captureOperations } from '../test/support/capture-operations.mjs';

const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const fixturePath = fileURLToPath(new URL('../test/server-schema.graphql', import.meta.url));

const sha = flag('sha');
if (!/^[0-9a-f]{40}$/.test(sha ?? '')) {
  console.error('--sha must be the full 40-character commit of amalit-server the schema was read from');
  process.exit(2);
}

let fullSdl;
if (flag('sdl')) {
  fullSdl = readFileSync(flag('sdl'), 'utf8');
} else if (flag('url')) {
  const token = flag('token-env') ? process.env[flag('token-env')] : undefined;
  const res = await fetch(flag('url'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ query: getIntrospectionQuery() }),
  });
  if (!res.ok) { console.error(`introspection failed: HTTP ${res.status}`); process.exit(1); }
  fullSdl = printSchema(buildClientSchema((await res.json()).data));
} else {
  console.error('give --sdl <file> or --url <graphql endpoint>');
  process.exit(2);
}

// Root fields used: the first selection of every captured operation.
const roots = { Query: new Set(), Mutation: new Set() };
for (const { query } of await captureOperations()) {
  const op = parse(query).definitions.find((d) => d.kind === Kind.OPERATION_DEFINITION);
  const root = op.operation === 'mutation' ? 'Mutation' : 'Query';
  for (const sel of op.selectionSet.selections) if (sel.kind === Kind.FIELD) roots[root].add(sel.name.value);
}
const out = fixtureHeader({ sha }) + '\n' + pruneSchema(fullSdl, { Query: [...roots.Query].sort(), Mutation: [...roots.Mutation].sort() }) + '\n';

if (args.includes('--check')) {
  const same = readFileSync(fixturePath, 'utf8') === out;
  console.log(same ? 'fixture is current' : 'fixture differs from the server schema');
  process.exit(same ? 0 : 1);
}
writeFileSync(fixturePath, out);
console.log(`wrote ${fixturePath} from amalit-server ${sha}`);
