// Static configuration for the Amalit Chrome extension.
//
// Everything about a server except its address (the OAuth endpoints, the `resource` URI) is discovered at runtime from its
// well-known metadata documents. The servers a user adds are in lib/servers.js.

import { buildResolverUrl } from './urn.js';

/**
 * The server every install starts with. The API address matches the CLI and macOS app (hadron-macapp AmalitConfig.swift);
 * the portal (web UI) is what the extension links to.
 */
export const DEFAULT_SERVER = {
  url: 'https://api-us.amalit.ai',
  name: 'Amalit US',
  portalUrl: 'https://us.amalit.ai',
};

/**
 * Portal deep-link for any entity that has a URN, via that server's portal and its URN
 * resolver (e.g. https://us.amalit.ai/app/u/hrn:node:org::mem::loc).
 * The URN is appended raw (not percent-encoded), matching the portal.
 * Returns null when no URN is available, or the server has no known portal.
 */
export function portalUrlForUrn(portalUrl, urn) {
  if (!portalUrl || !urn) return null;
  return buildResolverUrl(portalUrl, urn);
}

/** Portal deep-link fallback from ids when a URN isn't available. */
export function portalUrlForNode(portalUrl, memoryId, nodeId) {
  if (!portalUrl) return null;
  if (memoryId && nodeId) return `${portalUrl}/app/memories/${memoryId}/nodes/${nodeId}`;
  if (memoryId) return `${portalUrl}/app/memories/${memoryId}`;
  return null;
}

// OAuth scope requested. Every call this extension makes is a /graphql operation, and the server accepts an `mcp`-only token at
// the MCP surface only (spec hrn:node:us.amalit.ai:specs:cor:aut:010:02 rule 4), so it asks for `account`, which is accepted
// everywhere. The user decides on the consent page. Changing it makes every stored token stale (lib/scope.js).
export const OAUTH_SCOPE = 'account';

export const CLIENT_NAME = 'Amalit Chrome Extension';

// What is stored per server for the sign-in; lib/servers.js `serverKey` adds the server.
export const CREDENTIAL_KEYS = {
  token: 'token',
  // The scope the server granted that token, from the token response; lib/scope.js compares it to OAUTH_SCOPE.
  tokenScope: 'tokenScope',
  // DCR client registration, cached keyed by redirect URI.
  clientRegistration: 'clientRegistration',
};
