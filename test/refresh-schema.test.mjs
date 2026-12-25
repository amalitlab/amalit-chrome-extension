// amalit-chrome-extension#26: the fixture is cut from the server's schema by a script, not by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildSchema, graphql, getIntrospectionQuery, lexicographicSortSchema, printSchema } from 'graphql';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { captureOperations } from './support/capture-operations.mjs';
import { pruneSchema, fixtureHeader } from '../scripts/lib/prune-schema.mjs';

const here = (f) => fileURLToPath(new URL(f, import.meta.url));
const fixture = readFileSync(here('./server-schema.graphql'), 'utf8');

const FULL = `
  """A thing."""
  type Query {
    "orgs"
    organizations(limit: Int): OrganizationsPage!
    unused(x: Int): Unused
    other: Other
  }
  type Mutation { runTask(ref: ID!): String  dropEverything: Boolean }
  type OrganizationsPage { items: [Organization!]! total: Int! }
  type Organization { id: ID! name: String! kind: OrgKind }
  enum OrgKind { TEAM SOLO }
  type Unused { id: ID! }
  type Other { id: ID! }
`;

test('prune keeps the named root fields and the types they reach, and drops the rest', () => {
  const sdl = pruneSchema(FULL, { Query: ['organizations'], Mutation: ['runTask'] });
  const s = buildSchema(sdl);
  assert.deepEqual(Object.keys(s.getQueryType().getFields()), ['organizations']);
  assert.deepEqual(Object.keys(s.getMutationType().getFields()), ['runTask']);
  for (const kept of ['OrganizationsPage', 'Organization', 'OrgKind']) assert.ok(s.getType(kept), kept);
  for (const dropped of ['Unused', 'Other']) assert.equal(s.getType(dropped), undefined, dropped);
});

test('prune strips descriptions', () => {
  assert.doesNotMatch(pruneSchema(FULL, { Query: ['organizations'] }), /"""|"orgs"/);
});

test('a root field the extension sends that the server does not have is an error, not a silent drop', () => {
  assert.throws(() => pruneSchema(FULL, { Query: ['organizations', 'gone'] }), /gone/);
});

const canonical = (sdl) => printSchema(lexicographicSortSchema(buildSchema(sdl)));
const rootsOf = async () => {
  // The roots the script would keep: the first selection of every operation lib/api.js sends.
  const { parse, Kind } = await import('graphql');
  const roots = { Query: new Set(), Mutation: new Set() };
  for (const { query } of await captureOperations()) {
    const op = parse(query).definitions.find((d) => d.kind === Kind.OPERATION_DEFINITION);
    for (const sel of op.selectionSet.selections) roots[op.operation === 'mutation' ? 'Mutation' : 'Query'].add(sel.name.value);
  }
  return { Query: [...roots.Query], Mutation: [...roots.Mutation] };
};

test('cutting the committed fixture with the roots lib/api.js uses gives the same schema back', async () => {
  const again = pruneSchema(fixture, await rootsOf());
  assert.equal(canonical(again), canonical(fixture));
});

test('definition order does not matter: the same schema in another order is the same cut', async () => {
  const reversed = fixture.split(/\n(?=(?:type|input|enum|union|interface|scalar) )/).reverse().join('\n');
  assert.equal(canonical(pruneSchema(reversed, await rootsOf())), canonical(fixture));
});

const run = (args) => new Promise((resolve) => execFile(process.execPath, [here('../scripts/refresh-server-schema.mjs'), ...args], { env: { ...process.env, ...(args.env ?? {}) } }, (err, stdout, stderr) => resolve({ code: err?.code ?? 0, stdout, stderr })));
const SHA = '7423006b59a2f4879028770602d299953e1099f2';

test('--check passes on the committed fixture and fails when the schema lost a field the extension uses, whatever the order', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'schema-'));
  const sdl = join(dir, 'full.graphql');
  writeFileSync(sdl, fixture.split(/\n(?=(?:type|input|enum|union|interface|scalar) )/).reverse().join('\n'));
  assert.equal((await run(['--sdl', sdl, '--check'])).code, 0);
  writeFileSync(sdl, fixture.replace(/\n  total: Int!/, ''));
  assert.equal((await run(['--sdl', sdl, '--check'])).code, 1);
});

test('--url introspects the server it was given (the capture stub must not replace the real fetch), sending the token', async () => {
  const seen = [];
  const schema = buildSchema(fixture);
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', async () => {
      seen.push({ auth: req.headers.authorization, query: JSON.parse(body).query });
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(await graphql({ schema, source: getIntrospectionQuery() })));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const url = `http://127.0.0.1:${server.address().port}/graphql`;
    const dir = mkdtempSync(join(tmpdir(), 'schema-'));
    const out = join(dir, 'out.graphql');
    const r = await new Promise((resolve) => execFile(process.execPath, [here('../scripts/refresh-server-schema.mjs'), '--sha', SHA, '--url', url, '--token-env', 'REFRESH_TEST_TOKEN', '--out', out],
      { env: { ...process.env, REFRESH_TEST_TOKEN: 'secret-token' } }, (err, stdout, stderr) => resolve({ code: err?.code ?? 0, stdout, stderr })));
    assert.equal(r.code, 0, r.stderr);
    assert.equal(seen.length, 1);
    assert.equal(seen[0].auth, 'Bearer secret-token');
    assert.equal(canonical(readFileSync(out, 'utf8')), canonical(fixture));
  } finally {
    server.close();
  }
});

test('--token-env naming a variable that is not set is an error, not an unauthenticated request', async () => {
  const r = await run(['--sha', SHA, '--url', 'http://127.0.0.1:9/graphql', '--token-env', 'NOT_SET_ANYWHERE_26']);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /NOT_SET_ANYWHERE_26/);
});

test('a server answering errors instead of a schema is reported as that', async () => {
  const server = createServer((_req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ errors: [{ message: 'not allowed' }] })); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const r = await run(['--sha', SHA, '--url', `http://127.0.0.1:${server.address().port}/graphql`]);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /not allowed/);
  } finally {
    server.close();
  }
});

const RICH = `
  schema { query: Root mutation: Change }
  directive @keep on FIELD_DEFINITION
  interface Node { id: ID! }
  type Root { thing(filter: ThingFilter): Thing  anything: Node  feed: Feed  skipped: Skipped }
  type Change { make(input: MakeInput!): Thing }
  input ThingFilter { kind: Kind  inner: Inner }
  input Inner { n: Int }
  input MakeInput { name: String! }
  enum Kind { A B }
  type Thing implements Node { id: ID! name: String @keep }
  type Other implements Node { id: ID! }
  union Feed = Thing | Post
  type Post { id: ID! }
  type Skipped { id: ID! }
`;

test('roots are the schema\'s own names (schema { query: Root }), not a hard-coded Query', () => {
  const s = buildSchema(pruneSchema(RICH, { Query: ['thing', 'anything', 'feed'], Mutation: ['make'] }));
  assert.deepEqual(Object.keys(s.getQueryType().getFields()), ['thing', 'anything', 'feed']);
  assert.equal(s.getQueryType().name, 'Root');
  assert.equal(s.getMutationType().name, 'Change');
});

test('interfaces bring their implementers, unions their members, inputs their nested inputs and enums, and directives stay', () => {
  const s = buildSchema(pruneSchema(RICH, { Query: ['thing', 'anything', 'feed'], Mutation: ['make'] }));
  for (const name of ['Node', 'Thing', 'Other', 'Feed', 'Post', 'ThingFilter', 'Inner', 'Kind', 'MakeInput']) assert.ok(s.getType(name), name);
  assert.equal(s.getType('Skipped'), undefined);
  assert.ok(s.getDirective('keep'));
});

test('an SDL with extensions is refused with a reason instead of a wrong cut', () => {
  assert.throws(() => pruneSchema(`${RICH}\nextend type Thing { more: Int }`, { Query: ['thing'] }), /extend/i);
});
test('the header names the repo the same way everywhere: amalit-server, with the commit it was cut from', () => {
  const sha = '7423006b59a2f4879028770602d299953e1099f2';
  assert.equal(fixtureHeader({ sha }).split('\n')[1], `# Source: amalit-server ${sha}`);
  assert.match(fixture.split('\n')[1], /^# Source: amalit-server [0-9a-f]{40}\b/);
  assert.doesNotMatch(readFileSync(here('./README.md'), 'utf8'), /hadron-server/);
});
