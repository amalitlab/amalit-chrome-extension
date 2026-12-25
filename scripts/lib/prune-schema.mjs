// amalit-chrome-extension#26: cut test/server-schema.graphql from the server's full schema.
//
// Keeps the named root fields and every type they reach (arguments, field types, union members, interfaces and their
// implementations); strips descriptions. Pure: SDL in, SDL out, so the test can run it without a server.
import { parse, print, visit, Kind } from 'graphql';

const OPERATIONS = ['query', 'mutation', 'subscription'];
const typeName = (t) => (t.kind === Kind.NAMED_TYPE ? t.name.value : typeName(t.type));

/** The first lines of the fixture. The repo is always named `amalit-server`, and the commit is the whole 40-character sha. */
export function fixtureHeader({ sha }) {
  return [
    '# Subset of the amalit-server GraphQL schema: only the operations lib/api.js sends, with every type they reach.',
    `# Source: amalit-server ${sha}`,
    '# Refresh: node scripts/refresh-server-schema.mjs (see test/README.md). Descriptions are stripped; names, arguments and nullability are the server\'s.',
    '',
  ].join('\n');
}

/**
 * @param {string} fullSdl the server's whole schema
 * @param {Record<string, string[]>} roots root type name -> the root fields to keep
 * @returns {string} SDL without a header
 */
export function pruneSchema(fullSdl, roots) {
  const doc = parse(fullSdl);
  const extensions = doc.definitions.filter((d) => d.kind.endsWith('Extension'));
  if (extensions.length) throw new Error(`the schema has ${extensions.length} extend definition(s) (e.g. ${extensions[0].name?.value ?? 'schema'}); merge them first, or read the schema with --url`);
  const defs = new Map();
  const implementers = new Map(); // interface name -> object types implementing it
  const rootNames = { query: 'Query', mutation: 'Mutation', subscription: 'Subscription' }; // the defaults, unless `schema { ... }` renames them
  for (const d of doc.definitions) {
    if (d.kind === Kind.SCHEMA_DEFINITION) for (const op of d.operationTypes) rootNames[op.operation] = op.type.name.value;
    if (!d.name || d.kind === Kind.DIRECTIVE_DEFINITION) continue;
    defs.set(d.name.value, d);
    for (const i of d.interfaces ?? []) implementers.set(i.name.value, [...(implementers.get(i.name.value) ?? []), d.name.value]);
  }
  const kept = new Map(); // name -> definition (root types already narrowed)
  const queue = [];
  const keep = (name) => {
    if (kept.has(name) || !defs.has(name)) return; // built-in scalars have no definition here
    kept.set(name, defs.get(name));
    queue.push(name);
  };

  // `roots` is keyed by the conventional names (Query, Mutation, Subscription); the schema's own name for each is used.
  for (const op of OPERATIONS) {
    const conventional = rootNames[op] && op[0].toUpperCase() + op.slice(1);
    const want = roots[conventional] ?? [];
    if (want.length === 0) continue;
    const rootName = rootNames[op];
    const def = defs.get(rootName);
    if (!def) throw new Error(`the schema has no ${op} root type (${rootName})`);
    const have = new Set((def.fields ?? []).map((f) => f.name.value));
    for (const f of want) if (!have.has(f)) throw new Error(`${rootName}.${f} is not in the server's schema`);
    kept.set(rootName, { ...def, fields: (def.fields ?? []).filter((f) => want.includes(f.name.value)) }); // the server's order
    queue.push(rootName);
  }
  while (queue.length) {
    const def = kept.get(queue.shift());
    for (const f of def.fields ?? []) {
      keep(typeName(f.type));
      for (const a of f.arguments ?? []) keep(typeName(a.type));
    }
    for (const t of def.types ?? []) keep(t.name.value); // union members
    for (const i of def.interfaces ?? []) keep(i.name.value);
    for (const impl of implementers.get(def.name.value) ?? []) keep(impl);
  }

  // The server's order of definitions, not the order they were reached in. Directive definitions stay: a kept field may use them.
  const wanted = (d) => d.kind === Kind.DIRECTIVE_DEFINITION || (d.name && kept.has(d.name.value));
  const schemaDef = doc.definitions.find((d) => d.kind === Kind.SCHEMA_DEFINITION);
  const out = {
    ...doc,
    definitions: [
      ...(schemaDef ? [{ ...schemaDef, operationTypes: schemaDef.operationTypes.filter((o) => kept.has(o.type.name.value)) }] : []),
      ...doc.definitions.filter((d) => d.kind !== Kind.SCHEMA_DEFINITION && wanted(d)).map((d) => (d.name && kept.has(d.name.value) ? kept.get(d.name.value) : d)),
    ],
  };
  const bare = visit(out, { enter(node) { if (node.description) return { ...node, description: undefined }; } });
  return print(bare);
}
