// Runs every operation lib/api.js exports against a stub and returns what it would send. Shared by test/api-schema.test.mjs and
// scripts/refresh-server-schema.mjs, so the test and the fixture cut agree on which operations exist.
export const sent = [];
const stubFetch = async (_url, init) => {
  const body = JSON.parse(init.body);
  sent.push(body);
  // An empty envelope for every shape lib/api.js reads, so each operation finishes after one page.
  return new Response(JSON.stringify({ data: { organizations: { items: [], total: 0 }, memories: { items: [], total: 0 }, apps: { items: [], total: 0 },
    findNodes: { hits: [], total: 0 }, globalSearch: { hits: [], total: 0 }, appNodes: [], appRun: null, runTask: 'run1', importNode: { node: null, status: 'STORED', jobId: null } } }), { status: 200 });
};
import { STORAGE_KEYS, OAUTH_SCOPE } from '../../lib/config.js';
// A token whose recorded scope covers the one this build requests, so lib/api.js does not refuse it as stale (#30).
const stubChrome = { storage: { local: { get: async (keys) => Object.fromEntries([].concat(keys).map((key) => [key, key === STORAGE_KEYS.tokenScope ? OAUTH_SCOPE : 'tok'])), set: async () => {}, remove: async () => {} } } };

/** Put the stubs in place for a test file. A script must not do this: use captureOperations(), which restores what it replaced. */
export function installStubs() {
  globalThis.chrome = stubChrome;
  globalThis.fetch = stubFetch;
}
void 0;
export const api = await import('../../lib/api.js');

// One call per operation, with the arguments the popup passes.
export const calls = {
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

/** Every query (text and variables) the operations above send. */
export async function captureOperations() {
  const realFetch = globalThis.fetch;
  const realChrome = globalThis.chrome;
  installStubs();
  try {
    const all = [];
    for (const call of Object.values(calls)) {
      sent.length = 0;
      await call();
      all.push(...sent);
    }
    sent.length = 0;
    return all;
  } finally {
    globalThis.fetch = realFetch;
    if (realChrome === undefined) delete globalThis.chrome; else globalThis.chrome = realChrome;
  }
}
