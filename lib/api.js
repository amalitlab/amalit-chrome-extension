// Thin GraphQL client for the Amalit server, plus the specific operations the
// extension needs. Every call names the server it is for, and attaches the token stored for that server.
//
// Operations verified against hadron-server/src/api/graphql/schema
// (uniform read surface, hadron-server#473/#475 — paginated { items, total }
// envelopes, limit default 50 / cap 200):
//   organizations   active-org switcher (OrganizationsPage envelope)
//   memories/apps   replace myMemories/myApps — paginated + orgRef scope (#463)
//   globalSearch    cross-entity search — orgRef + offset/total pagination (#465)
//   findNodes       Tasks tab (isRunnable nodes; #464 — no separate myTasks)
//   appNodes        Import app→task picker (per-app runnable nodes)
//   runTask         resolvers.mutation.session.ts / typeDefs.ts:2132
//   importNode      node writes — current-page + file import (#457,
//                   hadron-server#486 — spec cor:api:130)

import { graphqlEndpoint } from './servers.js';
import { readCredential, clearToken } from './oauth.js';

/** Thrown when the server rejects the token (401 / auth error). */
export class UnauthorizedError extends Error {
  constructor(message = 'Unauthorized') {
    super(message);
    this.name = 'UnauthorizedError';
  }
}

/** A stored token that this version cannot use (granted a narrower scope): the user signs in again. Nothing was sent. */
export class ReauthRequiredError extends UnauthorizedError {
  constructor() {
    super('Sign in again to continue.');
    this.name = 'ReauthRequiredError';
    this.reauth = true;
  }
}

/** @param {string} server the origin of the server to call, from lib/servers.js; every operation takes it first */
async function gql(server, query, variables) {
  const { token, stale } = await readCredential(server);
  if (!token) throw new UnauthorizedError('Not signed in.');
  // Not cleared: the stored token keeps the popup's sign-in-again line on screen until a new sign-in replaces it.
  if (stale) throw new ReauthRequiredError();

  const res = await fetch(graphqlEndpoint(server), {
    method: 'POST',
    redirect: 'error', // the token is for this server only
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ query, variables }),
  });

  if (res.status === 401) {
    await clearToken(server);
    throw new UnauthorizedError();
  }

  // Parse first so we can surface structured GraphQL errors even when the
  // HTTP status is non-2xx (e.g. a 400 carrying validation errors).
  const payload = await res.json().catch(() => null);
  if (payload?.errors && payload.errors.length) {
    const first = payload.errors[0];
    const code = first?.extensions?.code;
    if (code === 'UNAUTHENTICATED' || /unauthenticated/i.test(first?.message || '')) {
      await clearToken(server);
      throw new UnauthorizedError(first.message);
    }
    const err = new Error(first?.message || 'GraphQL error');
    err.code = code; // carry the server's typed-error code for callers to branch on
    throw err;
  }
  if (!res.ok || !payload) {
    throw new Error(`GraphQL HTTP ${res.status} ${res.statusText}`);
  }
  return payload.data;
}

// ── operations ───────────────────────────────────────────────────────────────

// The uniform find-many queries (#473) return a paginated { items, total }
// envelope with limit capped server-side at 200. The popup expects COMPLETE
// lists (it filters/pages client-side, and listTasks aggregates across every
// app), so drain all pages here — the old myMemories/myApps were unbounded.
const PAGE_LIMIT = 200; // server cap
const MAX_PAGES = 50; // hard stop (10k entities) — guards against a buggy total

/**
 * Drain a paginated { items, total } envelope into a plain items array.
 * @param {(limit: number, offset: number) => Promise<{items?: object[], total?: number} | null | undefined>} fetchPage
 */
async function fetchAllItems(fetchPage) {
  const all = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const envelope = await fetchPage(PAGE_LIMIT, all.length);
    const items = envelope?.items || [];
    all.push(...items);
    const total = envelope?.total;
    if (
      items.length === 0 || // empty page: nothing more (and never loop on one)
      items.length < PAGE_LIMIT || // short page: this was the last one
      (Number.isFinite(total) && all.length >= total)
    ) {
      break;
    }
  }
  return all;
}

/**
 * The user's organizations, for the active-org switcher. There is no personal
 * organization any more (the server dropped `isVisible` and the auto-personal org,
 * hrn:node:us.amalit.ai:specs:cor:acl:080:01), so the list is the caller's real
 * memberships and the switcher offers "All organizations" (no scope) beside them.
 *
 * `filter.memberOnly: true` restricts to the caller's own memberships — a no-op
 * for regular users (that's already their scope) but essential for platform
 * ADMIN/OWNER accounts, whose unscoped reach would otherwise list every org.
 */
export async function listOrganizations(server) {
  return fetchAllItems(async (limit, offset) => {
    const data = await gql(
      server,
      `query($limit: Int, $offset: Int) {
         organizations(filter: { memberOnly: true }, limit: $limit, offset: $offset) {
           items { id name urn }
           total
         }
       }`,
      { limit, offset },
    );
    return data?.organizations;
  });
}

/** @param {string|null} [orgRef] scope to a single organization (active-org switcher) */
export async function listMemories(server, orgRef) {
  return fetchAllItems(async (limit, offset) => {
    const data = await gql(
      server,
      `query($orgRef: ID, $limit: Int, $offset: Int) {
         memories(orgRef: $orgRef, limit: $limit, offset: $offset) {
           items { id urn name class shortDescription description }
           total
         }
       }`,
      { orgRef: orgRef || null, limit, offset },
    );
    return data?.memories;
  });
}

/** @param {string|null} [orgRef] scope to a single organization */
export async function listApps(server, orgRef) {
  return fetchAllItems(async (limit, offset) => {
    const data = await gql(
      server,
      `query($orgRef: ID, $limit: Int, $offset: Int) {
         apps(orgRef: $orgRef, limit: $limit, offset: $offset) {
           items { id urn name appType }
           total
         }
       }`,
      { orgRef: orgRef || null, limit, offset },
    );
    return data?.apps;
  });
}

/**
 * Runnable task nodes an app can run on an imported node, for the Import task
 * picker. `appNodes` now accepts a `NodeFilter` and includes the agent's
 * *system* memory (hadron-server #524/#525, shipped by #526), so a single
 * filtered call replaces the earlier app→agents→system+attached→findNodes
 * fan-out.
 */
export async function listAppTasks(server, appRef) {
  const data = await gql(
    server,
    `query($appRef: ID!) {
       appNodes(appRef: $appRef, filter: { isRunnable: true }, limit: 200) {
         id loc name nodeType isRunnable memoryId urn
       }
     }`,
    { appRef },
  );
  return data?.appNodes || [];
}

/**
 * Run an app task. Without `appRef` the server renders the task and returns the
 * prompt string; with `appRef` (#529) it EXECUTES the task server-side — mints a
 * MANUAL app run and returns the **run id** to poll via `getAppRun`. `runAsSelf`
 * attributes the run to the caller so it can reach their memories.
 * @param {object} p
 * @param {string} p.nodeRef      the task node's URN (hrn:node:…) or id, from listAppTasks/listTasks.
 *                                The server takes no loose task name or memory hint.
 * @param {object} [p.args]       template args (e.g. { importedNodeUrn })
 * @param {string} [p.appRef]     App PK/URN — presence switches to execute mode
 * @param {boolean} [p.runAsSelf] attribute the run to the caller
 * @returns {Promise<string|null>} rendered prompt, or the run id in execute mode
 */
export async function runTask(server, { nodeRef, args, appRef, runAsSelf }) {
  // `nodeRef: String!` — without it the server answers an opaque validation error.
  if (!nodeRef) throw new Error('runTask: a task node reference (URN or id) is required.');
  const data = await gql(
    server,
    `mutation($nodeRef: String!, $args: JSON, $appRef: ID, $runAsSelf: Boolean) {
       runTask(nodeRef: $nodeRef, args: $args, appRef: $appRef, runAsSelf: $runAsSelf)
     }`,
    {
      nodeRef,
      args: args || null,
      appRef: appRef || null,
      runAsSelf: runAsSelf ?? null,
    },
  );
  return data?.runTask;
}

/**
 * Read one app run (#528/#529 polling surface). Terminal states are
 * COMPLETED / FAILED / TIMED_OUT / CANCELLED; the run writes its output to the
 * target node, so we surface status + failure rather than an inline result.
 * @param {string} ref run id
 */
export async function getAppRun(server, ref) {
  const data = await gql(
    server,
    `query($ref: ID!) {
       appRun(ref: $ref) {
         id status curNodeUrn entryNodeUrn failure startedAt finishedAt
       }
     }`,
    { ref },
  );
  return data?.appRun || null;
}

/**
 * Cross-entity search for the Find tab — one page of ranked hits + the total.
 * We pass explicit `fields` so free-text queries match node/description/content
 * too (the server default matches only name + urn). Paginated server-side via
 * offset/limit (#465); `total` is bounded by the per-entity candidate cap.
 * @param {string} query
 * @param {{ orgRef?: string|null, limit?: number, offset?: number }} [opts]
 * @returns {Promise<{ hits: object[], total: number }>}
 */
export async function globalSearch(server, query, { orgRef = null, limit = 10, offset = 0 } = {}) {
  const data = await gql(
    server,
    `query($query: String!, $fields: [SearchField!], $orgRef: ID, $limit: Int, $offset: Int) {
       globalSearch(query: $query, fields: $fields, orgRef: $orgRef, limit: $limit, offset: $offset) {
         hits {
           entityType id urn name description matchedField score memoryId
         }
         total
       }
     }`,
    { query, fields: ['name', 'description', 'content', 'urn'], orgRef: orgRef || null, limit, offset },
  );
  return { hits: data?.globalSearch?.hits || [], total: data?.globalSearch?.total ?? 0 };
}

/**
 * Runnable task nodes for the Tasks tab. Per hadron-server#464 there is no
 * separate `myTasks` surface — a task is simply an `isRunnable` node — so this
 * uses the uniform, org-scopable `findNodes(filter: { isRunnable: true })`.
 * Drained here (Tasks filters client-side); returns plain node objects.
 * @param {string|null} [orgRef]
 */
export async function listTasks(server, orgRef) {
  return fetchAllItems(async (limit, offset) => {
    const data = await gql(
      server,
      `query($orgRef: ID, $limit: Int, $offset: Int) {
         findNodes(filter: { isRunnable: true }, orgRef: $orgRef, limit: $limit, offset: $offset) {
           hits { node { id loc name nodeType abstract memoryId urn } }
           total
         }
       }`,
      { orgRef: orgRef || null, limit, offset },
    );
    const page = data?.findNodes;
    // Adapt the { hits: [{ node }] } shape to fetchAllItems' { items, total }.
    return { items: (page?.hits || []).map((h) => h?.node).filter(Boolean), total: page?.total };
  });
}

/**
 * Import content into Amalit via the `importNode` API (hadron-server#457,
 * shipped by hadron-server#486 — spec cor:api:130). Accepts EITHER a `url`
 * (server-fetched synchronously in v1: SSRF-guarded, Readability-extracted,
 * no user credentials — authenticated pages must go through `content`) OR
 * inline `content`, plus the target node. Sync v1 always returns
 * status "STORED"; "FETCH_PENDING" + jobId are reserved for the future
 * async path. The old `taskUrn` hand-off was deferred server-side (D12) —
 * keep using runTask() separately for post-import processing.
 * @param {object} p
 * @param {string} p.memoryId
 * @param {string} p.loc
 * @param {string} [p.name]        optional — server falls back to the extracted title (and preserves an existing node's name on re-import)
 * @param {string} [p.url]         source URL (server-side fetch)
 * @param {string} [p.content]     inline content (file text or page HTML)
 * @param {string} [p.contentType] "text/html" (default) or "text/markdown"
 * @param {object} [p.properties]  merged; server records properties.url on the url path
 */
export async function importNode(server, {
  memoryId,
  loc,
  name,
  url,
  content,
  contentType,
  properties,
}) {
  // Enforce the documented contract client-side so a bad call fails with a
  // clear message instead of a server-side validation error.
  if (!!url === !!content) {
    throw new Error('importNode: provide exactly one of `url` or `content`.');
  }
  const data = await gql(
    server,
    `mutation($input: ImportNodeInput!) {
       importNode(input: $input) {
         node { id loc name nodeType memoryId urn }
         status
         jobId
       }
     }`,
    {
      input: {
        memoryRef: memoryId, // the server's name for the target memory (a PK or URN)
        loc,
        name: name || null,
        nodeType: 'info',
        url: url || null,
        content: content || null,
        contentType: contentType || null,
        properties: properties || null,
      },
    },
  );
  return data?.importNode;
}
