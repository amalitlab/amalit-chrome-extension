// amalit-chrome-extension#24: every query text AND variable set lib/api.js sends must be valid against the server's schema.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildSchema, parse, validate, Kind } from 'graphql';
import { getVariableValues } from 'graphql/execution/values.js';
import { SERVER, sent, api, calls, installStubs } from './support/capture-operations.mjs';
installStubs();

const schema = buildSchema(readFileSync(fileURLToPath(new URL('./server-schema.graphql', import.meta.url)), 'utf8'));

const notOperations = new Set(['UnauthorizedError', 'ReauthRequiredError']);

test('every exported operation is covered by this test', () => {
  const exported = Object.keys(api).filter((k) => !notOperations.has(k));
  assert.deepEqual(exported.sort(), Object.keys(calls).sort());
});

for (const [name, call] of Object.entries(calls)) {
  test(`${name}: query text and variables are valid against the server schema`, async () => {
    sent.length = 0;
    await call();
    assert.ok(sent.length > 0, `${name} sent nothing`);
    for (const { query, variables } of sent) {
      const doc = parse(query);
      assert.deepEqual(validate(schema, doc).map((e) => e.message), [], `${name}: query text`);
      const op = doc.definitions.find((d) => d.kind === Kind.OPERATION_DEFINITION);
      // graphql ignores a sent variable the operation does not declare, which would silently drop a scope:
      // every non-null variable sent must be declared by the operation.
      const declared = new Set((op.variableDefinitions ?? []).map((d) => d.variable.name.value));
      const undeclared = Object.entries(variables ?? {}).filter(([k, v]) => v !== null && v !== undefined && !declared.has(k)).map(([k]) => k);
      assert.deepEqual(undeclared, [], `${name}: variables the operation does not declare`);
      const coerced = getVariableValues(schema, op.variableDefinitions ?? [], variables ?? {});
      assert.deepEqual((coerced.errors ?? []).map((e) => e.message), [], `${name}: variables`);
    }
  });
}

test('a scope reaches the wire under the server\'s argument name', async () => {
  sent.length = 0;
  await api.listMemories(SERVER, 'org-1');
  assert.equal(sent[0].variables.orgRef, 'org-1');
  sent.length = 0;
  await api.globalSearch(SERVER, 'q', { orgRef: 'org-1' });
  assert.equal(sent[0].variables.orgRef, 'org-1');
  sent.length = 0;
  await api.listAppTasks(SERVER, 'app-1');
  assert.equal(sent[0].variables.appRef, 'app-1');
});

test('no scope sends no scope (the All organizations path)', async () => {
  sent.length = 0;
  await api.listMemories(SERVER, null);
  assert.equal(sent[0].variables.orgRef, null);
});

test('runTask refuses early without a node reference, and runs without appRef (render only)', async () => {
  await assert.rejects(() => api.runTask(SERVER, { args: {} }), /node reference/);
  sent.length = 0;
  await api.runTask(SERVER, { nodeRef: 'hrn:node:acme.com:kb:tasks:summarize' });
  assert.equal(sent[0].variables.appRef, null);
  assert.equal(sent[0].variables.nodeRef, 'hrn:node:acme.com:kb:tasks:summarize');
});

// amalit-chrome-extension#26: a list longer than one page is drained page by page, every page's variables valid against the schema.
test('pagination (lib/api.js): total > limit takes the next page at the right offset and returns every row', async () => {
  const realFetch = globalThis.fetch;
  const rows = (from, n) => Array.from({ length: n }, (_, i) => ({ id: `m${from + i}`, urn: `u${from + i}`, name: `n${from + i}` }));
  sent.length = 0;
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    sent.push(body);
    const { offset } = body.variables;
    return new Response(JSON.stringify({ data: { memories: { items: offset === 0 ? rows(0, 200) : rows(200, 50), total: 250 } } }), { status: 200 });
  };
  try {
    const all = await api.listMemories(SERVER, 'org-1');
    assert.equal(all.length, 250);
    assert.equal(new Set(all.map((m) => m.id)).size, 250);
    assert.deepEqual(sent.map((b) => [b.variables.limit, b.variables.offset]), [[200, 0], [200, 200]]);
    for (const { query, variables } of sent) {
      const doc = parse(query);
      const op = doc.definitions.find((d) => d.kind === Kind.OPERATION_DEFINITION);
      assert.deepEqual(validate(schema, doc).map((e) => e.message), []);
      assert.deepEqual((getVariableValues(schema, op.variableDefinitions ?? [], variables).errors ?? []).map((e) => e.message), []);
    }
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('pagination (lib/api.js): a server that never stops saying more stops at the page cap, not forever', async () => {
  const realFetch = globalThis.fetch;
  let served = 0;
  globalThis.fetch = async () => {
    served++;
    return new Response(JSON.stringify({ data: { memories: { items: Array.from({ length: 200 }, (_, i) => ({ id: `${served}-${i}` })), total: 1e9 } } }), { status: 200 });
  };
  try {
    const all = await api.listMemories(SERVER, null);
    assert.equal(served, 50);
    assert.equal(all.length, 50 * 200);
  } finally {
    globalThis.fetch = realFetch;
  }
});
