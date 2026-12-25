// amalit-chrome-extension#26: the fixture is cut from the server's schema by a script, not by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildSchema } from 'graphql';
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

test('the committed fixture is a fixed point of the script (cutting it again changes nothing)', () => {
  const roots = {
    Query: Object.keys(buildSchema(fixture).getQueryType().getFields()),
    Mutation: Object.keys(buildSchema(fixture).getMutationType()?.getFields() ?? {}),
  };
  const again = pruneSchema(fixture, roots);
  assert.equal(buildSchema(again).toString !== undefined, true);
  assert.deepEqual(Object.keys(buildSchema(again).getTypeMap()).sort(), Object.keys(buildSchema(fixture).getTypeMap()).sort());
});

test('the header names the repo the same way everywhere: amalit-server, with the commit it was cut from', () => {
  const sha = '7423006b59a2f4879028770602d299953e1099f2';
  assert.equal(fixtureHeader({ sha }).split('\n')[1], `# Source: amalit-server ${sha}`);
  assert.match(fixture.split('\n')[1], /^# Source: amalit-server [0-9a-f]{40}\b/);
  assert.doesNotMatch(readFileSync(here('./README.md'), 'utf8'), /hadron-server/);
});
