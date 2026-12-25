// amalit-chrome-extension#24: every query text AND variable set lib/api.js sends must be valid against the server's schema.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildSchema, parse, validate, Kind } from 'graphql';
import { getVariableValues } from 'graphql/execution/values.js';

const schema = buildSchema(readFileSync(fileURLToPath(new URL('./server-schema.graphql', import.meta.url)), 'utf8'));

// lib/api.js reads a token from chrome.storage and posts with fetch; capture what it would send.
const sent = [];
globalThis.chrome = { storage: { local: { get: async (key) => ({ [key]: 'tok' }), set: async () => {}, remove: async () => {} } } };
globalThis.fetch = async (_url, init) => {
  const body = JSON.parse(init.body);
  sent.push(body);
  // An empty envelope for every shape lib/api.js reads, so each operation finishes after one page.
  return new Response(JSON.stringify({ data: { organizations: { items: [], total: 0 }, memories: { items: [], total: 0 }, apps: { items: [], total: 0 },
    findNodes: { hits: [], total: 0 }, globalSearch: { hits: [], total: 0 }, appNodes: [], appRun: null, runTask: 'run1', importNode: { node: null, status: 'STORED', jobId: null } } }), { status: 200 });
};
const api = await import('../lib/api.js');

// One call per operation, with the arguments the popup passes.
const calls = {
  listOrganizations: () => api.listOrganizations(),
  listMemories: () => api.listMemories('org-1'),
  listApps: () => api.listApps('org-1'),
  listAppTasks: () => api.listAppTasks('app-1'),
  runTask: () => api.runTask({ nodeRef: 'hrn:node:acme.com:kb:tasks:summarize', args: { a: 1 }, appRef: 'app-1', runAsSelf: true }),
  getAppRun: () => api.getAppRun('run-1'),
  globalSearch: () => api.globalSearch('q', { orgRef: 'org-1' }),
  listTasks: () => api.listTasks('org-1'),
  importNode: () => api.importNode({ memoryId: 'm1', loc: 'web:clip', name: 'n', url: 'https://example.com', properties: { a: 1 } }),
};
const notOperations = new Set(['UnauthorizedError']);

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
  await api.listMemories('org-1');
  assert.equal(sent[0].variables.orgRef, 'org-1');
  sent.length = 0;
  await api.globalSearch('q', { orgRef: 'org-1' });
  assert.equal(sent[0].variables.orgRef, 'org-1');
  sent.length = 0;
  await api.listAppTasks('app-1');
  assert.equal(sent[0].variables.appRef, 'app-1');
});

test('no scope sends no scope (the All organizations path)', async () => {
  sent.length = 0;
  await api.listMemories(null);
  assert.equal(sent[0].variables.orgRef, null);
});

test('runTask refuses early without a node reference, and runs without appRef (render only)', async () => {
  await assert.rejects(() => api.runTask({ args: {} }), /node reference/);
  sent.length = 0;
  await api.runTask({ nodeRef: 'hrn:node:acme.com:kb:tasks:summarize' });
  assert.equal(sent[0].variables.appRef, null);
  assert.equal(sent[0].variables.nodeRef, 'hrn:node:acme.com:kb:tasks:summarize');
});
