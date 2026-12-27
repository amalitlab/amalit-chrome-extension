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
import { CREDENTIAL_KEYS, DEFAULT_SERVER, OAUTH_SCOPE } from '../../lib/config.js';
import { serverKey } from '../../lib/servers.js';
export const SERVER = DEFAULT_SERVER.url;
// A token whose recorded scope covers the one this build requests, so lib/api.js does not refuse it as stale (#30).
const stubChrome = { storage: { local: { get: async (keys) => Object.fromEntries([].concat(keys).map((key) => [key, key === serverKey(SERVER, CREDENTIAL_KEYS.tokenScope) ? OAUTH_SCOPE : 'tok'])), set: async () => {}, remove: async () => {} } } };

/** Put the stubs in place for a test file. A script must not do this: use captureOperations(), which restores what it replaced. */
export function installStubs() {
  globalThis.chrome = stubChrome;
  globalThis.fetch = stubFetch;
}
void 0;
export const api = await import('../../lib/api.js');

// One call per operation, with the arguments the popup passes.
export const calls = {
  listOrganizations: () => api.listOrganizations(SERVER),
  listMemories: () => api.listMemories(SERVER, 'org-1'),
  listApps: () => api.listApps(SERVER, 'org-1'),
  listAppTasks: () => api.listAppTasks(SERVER, 'app-1'),
  runTask: () => api.runTask(SERVER, { nodeRef: 'hrn:node:acme.com:kb:tasks:summarize', args: { a: 1 }, appRef: 'app-1', runAsSelf: true }),
  getAppRun: () => api.getAppRun(SERVER, 'run-1'),
  globalSearch: () => api.globalSearch(SERVER, 'q', { orgRef: 'org-1' }),
  listTasks: () => api.listTasks(SERVER, 'org-1'),
  importNode: () => api.importNode(SERVER, { memoryId: 'm1', loc: 'web:clip', name: 'n', url: 'https://example.com', properties: { a: 1 } }),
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
