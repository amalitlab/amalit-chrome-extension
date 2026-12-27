// OAuth 2.1 + PKCE + Dynamic Client Registration for the Amalit Chrome extension.
//
// This mirrors the flow used by the Amalit CLI (hadron-cli/internal/auth) and the
// macOS app (hadron-macapp OAuthService.swift), adapted to the extension runtime:
//   - The browser leg runs through chrome.identity.launchWebAuthFlow, whose forced
//     redirect target is https://<extension-id>.chromiumapp.org/.
//   - The client_id is obtained once via Dynamic Client Registration and cached.
//   - The resulting `hdr_user_…` bearer token is stored in chrome.storage.local, under the server that issued it.
//
// All network + identity calls happen in the service worker; the popup never sees
// the token directly, it only asks the worker to sign in / out.

import { scopeCoversRequest } from './scope.js';
import { findServer, graphqlEndpoint, serverHost, serverKey } from './servers.js';
import { OAUTH_SCOPE, CLIENT_NAME, CREDENTIAL_KEYS } from './config.js';

// ── storage helpers ─────────────────────────────────────────────────────────

export async function clearToken(server) {
  await chrome.storage.local.remove([serverKey(server, CREDENTIAL_KEYS.token), serverKey(server, CREDENTIAL_KEYS.tokenScope)]);
}

/**
 * The token stored for a server and whether this build can use it, from ONE storage read, so the scope a token is judged by and
 * the token a call then sends cannot differ. `stale`: a token whose recorded scope does not cover OAUTH_SCOPE.
 */
export async function readCredential(server) {
  const tokenKey = serverKey(server, CREDENTIAL_KEYS.token);
  const scopeKey = serverKey(server, CREDENTIAL_KEYS.tokenScope);
  const out = await chrome.storage.local.get([tokenKey, scopeKey]);
  const token = out[tokenKey] || null;
  return { token, stale: Boolean(token) && !scopeCoversRequest(out[scopeKey], OAUTH_SCOPE) };
}

/** What the popup needs on open: signed in, or `reauth` when a token is stored that this version cannot use. */
export async function getAuthState(server) {
  const { token, stale } = await readCredential(server);
  return { signedIn: Boolean(token) && !stale, reauth: stale };
}

// ── PKCE (S256) ──────────────────────────────────────────────────────────────

function base64UrlEncode(bytes) {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function randomBase64Url(byteLength) {
  const buf = new Uint8Array(byteLength);
  crypto.getRandomValues(buf);
  return base64UrlEncode(buf);
}

async function makePkce() {
  const verifier = randomBase64Url(32); // 43-char verifier
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(verifier),
  );
  const challenge = base64UrlEncode(new Uint8Array(digest));
  return { verifier, challenge };
}

// ── discovery ────────────────────────────────────────────────────────────────

async function fetchJson(url, init) {
  const res = await fetch(url, { redirect: 'error', ...init });
  if (!res.ok) {
    let detail = '';
    try {
      detail = JSON.stringify(await res.json());
    } catch {
      detail = await res.text().catch(() => '');
    }
    throw new Error(`${url} → ${res.status} ${res.statusText} ${detail}`.trim());
  }
  return res.json();
}

function originOf(url) {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/**
 * Read a server's OAuth metadata. Every endpoint must be on the server's own origin: that is the address the user agreed to and
 * the only one Chrome lets the extension reach, and metadata naming another host would send the sign-in there.
 */
async function discover(server) {
  const [as, prm] = await Promise.all([
    fetchJson(`${server}/.well-known/oauth-authorization-server`),
    fetchJson(`${server}/.well-known/oauth-protected-resource`),
  ]);
  if (!as.authorization_endpoint || !as.token_endpoint) {
    throw new Error('Authorization-server metadata is missing endpoints.');
  }
  const named = [as.issuer, as.authorization_endpoint, as.token_endpoint, as.registration_endpoint, prm.resource].filter(Boolean);
  const elsewhere = named.find((u) => originOf(u) !== server);
  if (elsewhere) throw new Error(`${serverHost(server)} names a different server for its sign-in: ${elsewhere}`);
  return {
    authorizationEndpoint: as.authorization_endpoint,
    tokenEndpoint: as.token_endpoint,
    registrationEndpoint: as.registration_endpoint,
    resource: prm.resource,
  };
}

/** Whether an address the user entered is an Amalit server this extension can sign in to. Throws with a message for them. */
export async function checkServer(server) {
  let meta;
  try {
    meta = await discover(server);
  } catch (err) {
    if (/names a different server/.test(err.message)) throw err;
    console.warn('server check failed', err);
    throw new Error(`No Amalit server answered at ${serverHost(server)}. Enter the server (API) address, not the address of its website.`);
  }
  // Other products publish the same OAuth metadata, so ask the API itself. No account is needed for this query.
  const answer = await fetchJson(graphqlEndpoint(server), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: '{ __typename }' }),
  }).catch(() => null);
  if (!answer?.data?.__typename) throw new Error(`${serverHost(server)} answered, but it is not an Amalit server.`);
  if (!meta.registrationEndpoint) throw new Error(`${serverHost(server)} does not let this extension register itself for sign-in.`);
}

// ── dynamic client registration (cached) ─────────────────────────────────────

function redirectUri() {
  // e.g. https://<extension-id>.chromiumapp.org/
  return chrome.identity.getRedirectURL();
}

async function ensureClientId(server, registrationEndpoint) {
  const redirect = redirectUri();
  const key = serverKey(server, CREDENTIAL_KEYS.clientRegistration);
  const cached = (await chrome.storage.local.get(key))[key];
  if (cached && cached.redirectUri === redirect && cached.clientId) {
    return cached.clientId;
  }
  if (!registrationEndpoint) {
    throw new Error('Server does not advertise a registration endpoint (DCR).');
  }
  const reg = await fetchJson(registrationEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: CLIENT_NAME,
      redirect_uris: [redirect],
      grant_types: ['authorization_code'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    }),
  });
  if (!reg.client_id) throw new Error('Registration response missing client_id.');
  await chrome.storage.local.set({ [key]: { clientId: reg.client_id, redirectUri: redirect } });
  return reg.client_id;
}

// ── authorize + token exchange ───────────────────────────────────────────────

async function launchAuthorize({ authorizationEndpoint, clientId, resource }) {
  const redirect = redirectUri();
  const state = randomBase64Url(16);
  const pkce = await makePkce();

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirect,
    scope: OAUTH_SCOPE,
    code_challenge: pkce.challenge,
    code_challenge_method: 'S256',
    state,
  });
  if (resource) params.set('resource', resource);

  const authUrl = `${authorizationEndpoint}?${params.toString()}`;
  const redirectResponse = await chrome.identity.launchWebAuthFlow({
    url: authUrl,
    interactive: true,
  });
  if (!redirectResponse) throw new Error('Authorization was cancelled.');

  const returned = new URL(redirectResponse);
  const err = returned.searchParams.get('error');
  if (err) {
    const desc = returned.searchParams.get('error_description') || '';
    throw new Error(`Authorization failed: ${err} ${desc}`.trim());
  }
  const code = returned.searchParams.get('code');
  const returnedState = returned.searchParams.get('state');
  if (!code) throw new Error('No authorization code returned.');
  if (returnedState !== state) throw new Error('State mismatch — aborting for safety.');

  return { code, verifier: pkce.verifier, redirect };
}

async function exchangeToken({ tokenEndpoint, clientId, code, verifier, redirect, resource }) {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirect,
    client_id: clientId,
    code_verifier: verifier,
  });
  if (resource) body.set('resource', resource);

  const token = await fetchJson(tokenEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!token.access_token) throw new Error('Token response missing access_token.');
  return { accessToken: token.access_token, scope: token.scope };
}

// ── public entry point ───────────────────────────────────────────────────────

/**
 * Runs the full interactive sign-in flow for one server and stores the resulting token under it.
 * Returns the access token on success; throws on failure/cancellation.
 */
export async function signIn(server) {
  const meta = await discover(server);
  const clientId = await ensureClientId(server, meta.registrationEndpoint);
  const { code, verifier, redirect } = await launchAuthorize({
    authorizationEndpoint: meta.authorizationEndpoint,
    clientId,
    resource: meta.resource,
  });
  const { accessToken, scope } = await exchangeToken({
    tokenEndpoint: meta.tokenEndpoint,
    clientId,
    code,
    verifier,
    redirect,
    resource: meta.resource,
  });
  // The server states the granted scope on every token response (amalit-server src/modules/auth/auth/oauth.ts, `scope:
  // oauthScopes.join(' ')`), though RFC 6749 §5.1 lets a server omit it when it equals the request. This server does not omit it,
  // so an absent field is read as narrower (fail closed) rather than assumed equal to what was asked.
  // The server grants exactly what the user consented to. A narrower grant (or none stated) is refused here, rather than stored
  // and found out on the first call, or looped on forever by the stale-token check.
  if (!scopeCoversRequest(scope, OAUTH_SCOPE)) {
    throw new Error(`Sign-in granted "${scope || 'no scope'}", which is narrower than the "${OAUTH_SCOPE}" access this extension needs.`);
  }
  // The sign-in window can stay open for minutes: a server removed meanwhile must not get a token stored for it.
  if (!(await findServer(server))) throw new Error('That server was removed while you were signing in.');
  // One write: a kill between two would leave a token with no scope, which reads as stale.
  await chrome.storage.local.set({
    [serverKey(server, CREDENTIAL_KEYS.token)]: accessToken,
    [serverKey(server, CREDENTIAL_KEYS.tokenScope)]: scope,
  });
  return accessToken;
}

export async function signOut(server) {
  await clearToken(server);
}
