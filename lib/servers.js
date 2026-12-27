// The Amalit servers this extension is connected to.
//
// Amalit servers are run by different operators and accounts are separate per server, so everything that belongs to one server
// (its token, its OAuth client registration, the choices saved for it) is stored under a key that contains that server's origin.
// A server IS its origin: changing the address makes a different server, so a stored token can only ever be read for the origin
// that issued it.

import { DEFAULT_SERVER } from './config.js';

const SERVERS_KEY = 'servers'; // the servers the user added: [{ url, name, portalUrl }]
const ACTIVE_KEY = 'activeServer'; // the origin of the one the popup shows

/** Storage key of one server's value. `|` cannot occur in an origin, so one server's keys never prefix another's. */
export function serverKey(server, name) {
  if (!server) throw new Error('serverKey: a server is required.');
  return `server|${server}|${name}`;
}

export const graphqlEndpoint = (server) => `${server}/graphql`;

/** The Chrome match pattern that covers exactly this server. */
export const permissionPattern = (server) => `${server}/*`;

/**
 * What a person typed or pasted, as an https origin. Throws with a message for them.
 * The host may hold only the characters real hosts have. The URL parser lets `*` through (Chrome's as `%2A`, Node's as is), and
 * the origin becomes the permission Chrome is asked for, where `*` stands for every site.
 */
export function normalizeServerUrl(input, what = 'server address') {
  const text = String(input ?? '').trim();
  if (!text) throw new Error(`Enter the ${what}.`);
  const invalid = new Error(`“${text}” is not a valid ${what}.`);
  let url;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    throw invalid;
  }
  if (url.protocol !== 'https:') throw new Error(`The ${what} must start with https://.`);
  if (!/^([a-z0-9.-]+|\[[0-9a-f:.]+\])$/.test(url.hostname) || url.username || url.password) throw invalid;
  return url.origin;
}

export const serverHost = (server) => new URL(server).host;

async function storedServers() {
  const out = await chrome.storage.local.get(SERVERS_KEY);
  return Array.isArray(out[SERVERS_KEY]) ? out[SERVERS_KEY] : [];
}

/** Every known server, the built-in one first. */
export async function getServers() {
  return [{ ...DEFAULT_SERVER, builtIn: true }, ...(await storedServers()).map((s) => ({ ...s, builtIn: false }))];
}

export async function findServer(url) {
  return (await getServers()).find((s) => s.url === url) || null;
}

/** The server the popup shows. A stored choice that is no longer known falls back to the built-in server. */
export async function getActiveServer() {
  const servers = await getServers();
  const out = await chrome.storage.local.get(ACTIVE_KEY);
  return servers.find((s) => s.url === out[ACTIVE_KEY]) || servers[0];
}

export async function setActiveServer(url) {
  if (!(await findServer(url))) throw new Error('That server is no longer in your list.');
  await chrome.storage.local.set({ [ACTIVE_KEY]: url });
}

function details({ url, name, portalUrl }) {
  return {
    url,
    name: String(name ?? '').trim() || serverHost(url),
    portalUrl: String(portalUrl ?? '').trim() ? normalizeServerUrl(portalUrl, 'portal address') : null,
  };
}

export async function addServer(input) {
  const server = details({ ...input, url: normalizeServerUrl(input.url) });
  if (await findServer(server.url)) throw new Error(`${serverHost(server.url)} is already in your list.`);
  await chrome.storage.local.set({ [SERVERS_KEY]: [...(await storedServers()), server] });
  return server;
}

/** Change the name or portal address. The server address itself never changes: that would be another server. */
export async function updateServer(input) {
  const list = await storedServers();
  if (!list.some((s) => s.url === input.url)) throw new Error('That server is no longer in your list.');
  const server = details(input);
  await chrome.storage.local.set({ [SERVERS_KEY]: list.map((s) => (s.url === server.url ? server : s)) });
  return server;
}

/** Forget an added server and everything stored for it: sign-in, registration, saved choices and import profiles. */
export async function removeServer(url) {
  if (url === DEFAULT_SERVER.url) throw new Error('The built-in server cannot be removed.');
  await chrome.storage.local.set({ [SERVERS_KEY]: (await storedServers()).filter((s) => s.url !== url) });
  const all = await chrome.storage.local.get(null);
  const keys = Object.keys(all).filter((k) => k.startsWith(serverKey(url, '')));
  if (all[ACTIVE_KEY] === url) keys.push(ACTIVE_KEY);
  if (keys.length) await chrome.storage.local.remove(keys);
}

// ── storage written by versions that knew one server ─────────────────────────

const LEGACY_CHOICES = ['activeOrgId', 'importMemoryId', 'importAppId', 'importTaskValue', 'importProfiles', 'importActiveProfileId'];
// Dropped, not moved: nothing recorded which server issued them (0.2.x was built for two different ones), and a token must never
// be sent to a server other than its own. The user signs in once more.
const LEGACY_CREDENTIALS = ['hadronToken', 'hadronTokenScope', 'hadronClientRegistration'];

/** Move the saved choices to the built-in server and drop the old credentials. Does nothing once done. */
export async function migrateSingleServerStorage() {
  const old = await chrome.storage.local.get([...LEGACY_CHOICES, ...LEGACY_CREDENTIALS]);
  const present = Object.keys(old).filter((k) => old[k] !== undefined);
  if (!present.length) return;
  const moved = Object.fromEntries(
    present.filter((k) => LEGACY_CHOICES.includes(k)).map((k) => [serverKey(DEFAULT_SERVER.url, k), old[k]]),
  );
  if (Object.keys(moved).length) await chrome.storage.local.set(moved);
  await chrome.storage.local.remove(present);
}
