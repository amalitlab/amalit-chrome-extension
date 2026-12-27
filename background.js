// Service worker: the single owner of OAuth, network, and page capture.
// The popup is pure UI and talks to this worker over chrome.runtime messages.

import { signIn, signOut, getAuthState, checkServer } from './lib/oauth.js';
import {
  addServer,
  findServer,
  getActiveServer,
  getServers,
  migrateSingleServerStorage,
  normalizeServerUrl,
  permissionPattern,
  removeServer,
  serverHost,
  setActiveServer,
  updateServer,
} from './lib/servers.js';
import {
  listOrganizations,
  listMemories,
  listApps,
  listAppTasks,
  listTasks,
  globalSearch,
  runTask,
  getAppRun,
  importNode,
  UnauthorizedError,
} from './lib/api.js';
import { capturePage } from './lib/capture.js';

const RUN_TERMINAL = new Set(['COMPLETED', 'FAILED', 'TIMED_OUT', 'CANCELLED']);

// Poll an app run to a terminal state (or return the last known state on
// timeout — the run keeps going server-side; the user can watch it in the portal).
async function pollAppRun(server, runId, { tries = 25, intervalMs = 1500 } = {}) {
  let run = null;
  for (let i = 0; i < tries; i++) {
    run = await getAppRun(server, runId);
    if (!run || RUN_TERMINAL.has(run.status)) return run;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return run;
}

// Post-import processing: EXECUTE the selected task server-side against the just
// -imported node (#21). runTask(appRef) mints a MANUAL app run and returns its
// id; we poll to a terminal state. Best-effort — the import already succeeded,
// so a run failure (e.g. the admin-only gate, hadron-server#530) is reported in
// the result, never thrown.
async function runImportTask(server, node, { taskUrn, appRef, extraArgs } = {}) {
  if (!node || !taskUrn || !appRef) return { ran: false };
  try {
    const runId = await runTask(server, {
      nodeRef: taskUrn,
      appRef,
      runAsSelf: true,
      args: { importedNodeUrn: node.urn, nodeLoc: node.loc, ...extraArgs },
    });
    if (!runId) return { ran: false };
    const run = await pollAppRun(server, runId);
    return { ran: true, runId, status: run?.status || 'PENDING', failure: run?.failure ?? null };
  } catch (err) {
    return { ran: false, error: err?.message || String(err) };
  }
}

const hasAccess = (server) => chrome.permissions.contains({ origins: [permissionPattern(server)] });

// Messages about the list of servers itself. The page has already asked Chrome for access (that needs the user's click).
const serverHandlers = {
  async listServers() {
    const active = await getActiveServer();
    const servers = await Promise.all(
      (await getServers()).map(async (s) => ({
        ...s,
        active: s.url === active.url,
        signedIn: (await getAuthState(s.url)).signedIn,
        access: await hasAccess(s.url),
      })),
    );
    return { servers };
  },

  // Adding a server also makes it the active one, so the popup opens on its sign-in.
  async addServer({ url, name, portalUrl }) {
    await checkServer(normalizeServerUrl(url));
    const server = await addServer({ url, name, portalUrl });
    await setActiveServer(server.url);
    return { server };
  },

  async updateServer({ url, name, portalUrl }) {
    return { server: await updateServer({ url, name, portalUrl }) };
  },

  async removeServer({ url }) {
    await removeServer(url);
    // Best-effort: the server is already forgotten, and Chrome keeps the list of granted sites for the user too.
    await chrome.permissions.remove({ origins: [permissionPattern(url)] }).catch((err) => console.warn('permission not removed', err));
    return {};
  },

  async setActiveServer({ url }) {
    await setActiveServer(url);
    return {};
  },
};

// Messages for one server. Each handler gets that server's origin as its second argument and passes it to every call it makes,
// so a switch in the popup while an import is still running cannot redirect the rest of that import.
const handlers = {
  async getAuthState(_message, server) {
    return getAuthState(server);
  },

  async signIn(_message, server) {
    await signIn(server);
    return { signedIn: true };
  },

  async signOut(_message, server) {
    await signOut(server);
    return { signedIn: false };
  },

  async listOrganizations(_message, server) {
    return { organizations: await listOrganizations(server) };
  },

  async listMemories({ orgRef } = {}, server) {
    return { memories: await listMemories(server, orgRef) };
  },

  async listApps({ orgRef } = {}, server) {
    return { apps: await listApps(server, orgRef) };
  },

  async listAppTasks({ appRef }, server) {
    return { tasks: await listAppTasks(server, appRef) };
  },

  async listTasks({ orgRef } = {}, server) {
    return { tasks: await listTasks(server, orgRef) };
  },

  async search({ query, orgRef, limit, offset }, server) {
    return { ...(await globalSearch(server, query, { orgRef, limit, offset })) };
  },

  async runTask({ nodeRef, args }, server) {
    return { result: await runTask(server, { nodeRef, args }) };
  },

  // Import a local file: inline content → importNode (HTML/Markdown converted
  // server-side), then optionally EXECUTE the selected task on the new node.
  async importFile({ memoryId, loc, name, content, contentType, fileName, taskUrn, appRef }, server) {
    const result = await importNode(server, {
      memoryId,
      loc,
      name,
      content,
      contentType,
      properties: { fileName, importedAt: new Date().toISOString() },
    });
    const node = result?.node;
    const task = await runImportTask(server, node, { taskUrn, appRef });
    return { node, status: result?.status, task };
  },

  // Import the current page via importNode:
  //  - Full HTML → the captured authenticated DOM as inline content
  //    (contentType text/html; the server converts HTML → Markdown). This is
  //    the only path that works behind an auth gate — a server-side fetch has
  //    no user session.
  //  - URL → hand the URL to the server to fetch + extract (public pages).
  // Post-import task processing (if any) is a separate runTask call.
  async send({ mode, tabId, tabUrl, tabTitle, memoryId, loc, name, taskUrn, appRef }, server) {
    const properties = { url: tabUrl, sourceUrl: tabUrl, title: tabTitle, mode, capturedAt: new Date().toISOString() };
    let result;

    if (mode === 'html') {
      const page = await capturePage(tabId);
      if (!page) throw new Error('Could not read the page content.');
      properties.url = page.url || tabUrl;
      properties.sourceUrl = page.url || tabUrl;
      properties.title = page.title || tabTitle;
      result = await importNode(server, {
        memoryId,
        loc,
        name,
        content: page.html,
        contentType: 'text/html',
        properties,
      });
    } else {
      result = await importNode(server, { memoryId, loc, name, url: tabUrl, properties });
    }

    const node = result?.node;
    if (!node || !node.loc) throw new Error('Import failed.');

    const task = await runImportTask(server, node, {
      taskUrn,
      appRef,
      extraArgs: { url: properties.url },
    });

    return { node, status: result?.status, task };
  },
};

const NEEDS_NO_ACCESS = new Set(['getAuthState', 'signOut']);

/** The server a message is for: the one it names, which must be in the list, or the active one. */
async function serverFor(message) {
  const server = message.server ? await findServer(message.server) : await getActiveServer();
  if (!server) throw new Error('That server is no longer in your list.');
  if (!NEEDS_NO_ACCESS.has(message.type) && !(await hasAccess(server.url))) {
    throw new Error(`Chrome does not allow access to ${serverHost(server.url)}. Open “Manage servers” to allow it.`);
  }
  return server.url;
}

const migrated = migrateSingleServerStorage().catch((err) => console.error('storage migration failed', err));

// Route a message to a handler and reply with { ok, data } or { ok:false, error }.
async function handle(message) {
  await migrated;
  if (Object.hasOwn(serverHandlers, message.type)) return serverHandlers[message.type](message);
  return handlers[message.type](message, await serverFor(message));
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const type = message?.type;
  if (!Object.hasOwn(serverHandlers, type) && !Object.hasOwn(handlers, type)) {
    sendResponse({ ok: false, error: `Unknown message: ${type}` });
    return false;
  }
  handle(message)
    .then((data) => sendResponse({ ok: true, ...data }))
    .catch((err) => {
      sendResponse({
        ok: false,
        error: err?.message || String(err),
        unauthorized: err instanceof UnauthorizedError,
        reauth: err?.reauth === true,
      });
    });
  return true; // keep the message channel open for the async response
});
