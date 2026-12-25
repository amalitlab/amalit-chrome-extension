// amalit-chrome-extension#26: cut test/server-schema.graphql from the server's full schema.
//
// Keeps the named root fields and every type they reach (arguments, field types, union members, interfaces and their
// implementations); strips descriptions. Pure: SDL in, SDL out, so the test can run it without a server.
import { parse, print, visit, Kind } from 'graphql';

const ROOTS = ['Query', 'Mutation', 'Subscription'];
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
  const defs = new Map();
  const implementers = new Map(); // interface name -> object types implementing it
  for (const d of doc.definitions) {
    if (!d.name) continue;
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

  for (const root of ROOTS) {
    const want = roots[root] ?? [];
    if (want.length === 0) continue;
    const def = defs.get(root);
    if (!def) throw new Error(`the schema has no ${root} type`);
    const have = new Map((def.fields ?? []).map((f) => [f.name.value, f]));
    for (const f of want) if (!have.has(f)) throw new Error(`${root}.${f} is not in the server's schema`);
    kept.set(root, { ...def, fields: (def.fields ?? []).filter((f) => want.includes(f.name.value)) }); // the server's order, so a refresh diffs small
    queue.push(root);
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

  // The server's order of definitions, not the order they were reached in, so a refresh changes only what the server changed.
  const out = { ...doc, definitions: doc.definitions.filter((d) => d.name && kept.has(d.name.value)).map((d) => kept.get(d.name.value)) };
  const bare = visit(out, { enter(node) { if (node.description) return { ...node, description: undefined }; } });
  return print(bare);
}
