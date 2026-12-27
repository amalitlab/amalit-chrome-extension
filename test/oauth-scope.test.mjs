// amalit-chrome-extension#30: the extension asks for the OAuth scope the /graphql surface accepts, and a token granted a
// narrower scope (every sign-in made before this fix) is a stale token: no API call is made with it, and the popup asks the
// user to sign in again.
//
// The server rule this depends on: amalit-server src/modules/auth/middleware/auth.ts `authContextAllowsOAuthSurface` admits an
// `mcp`-only credential at the MCP surface only; `account` is accepted everywhere (spec
// hrn:node:us.amalit.ai:specs:cor:aut:010:02 rules 2, 4 and 6). Every operation lib/api.js sends is a /graphql operation.
// The refusal itself (an `mcp`-only token on /graphql) is pinned in the server, not here.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CREDENTIAL_KEYS, DEFAULT_SERVER, OAUTH_SCOPE } from '../lib/config.js';
import { graphqlEndpoint, serverKey } from '../lib/servers.js';

const SERVER = DEFAULT_SERVER.url;
const GRAPHQL_ENDPOINT = graphqlEndpoint(SERVER);
const STORAGE_KEYS = Object.fromEntries(Object.entries(CREDENTIAL_KEYS).map(([k, v]) => [k, serverKey(SERVER, v)]));

const read = (f) => readFileSync(fileURLToPath(new URL(`../${f}`, import.meta.url)), 'utf8');

// ── a chrome + fetch double, enough for lib/oauth.js and lib/api.js ──────────────────────────────────────────────
let store, fetchCalls, authUrls, tokenResponse;
beforeEach(() => {
  store = {};
  fetchCalls = [];
  authUrls = [];
  tokenResponse = (requested) => ({ access_token: 'hdr_user_new', token_type: 'Bearer', scope: requested });
  globalThis.chrome = {
    storage: { local: {
      get: async (k) => Object.fromEntries([].concat(k).map((x) => [x, store[x]])),
      set: async (o) => { Object.assign(store, o); },
      remove: async (k) => { for (const x of [].concat(k)) delete store[x]; },
    } },
    identity: {
      getRedirectURL: () => 'https://ext.chromiumapp.org/',
      launchWebAuthFlow: async ({ url }) => {
        authUrls.push(url);
        const u = new URL(url);
        return `https://ext.chromiumapp.org/?code=abc&state=${u.searchParams.get('state')}`;
      },
    },
  };
  globalThis.fetch = async (url, init) => {
    fetchCalls.push(String(url));
    const json = (o) => ({ ok: true, status: 200, json: async () => o });
    if (String(url).includes('oauth-authorization-server')) return json({ authorization_endpoint: `${SERVER}/oauth/authorize`, token_endpoint: `${SERVER}/oauth/token`, registration_endpoint: `${SERVER}/oauth/register` });
    if (String(url).includes('oauth-protected-resource')) return json({ resource: `${SERVER}/mcp` });
    if (String(url).endsWith('/oauth/register')) return json({ client_id: 'cid' });
    if (String(url).endsWith('/oauth/token')) {
      const asked = new URL(authUrls.at(-1)).searchParams.get('scope');
      return json(tokenResponse(asked));
    }
    return json({ data: { organizations: { items: [], total: 0 } } });
  };
});

test('the extension requests the scope /graphql accepts: account', () => {
  assert.equal(OAUTH_SCOPE, 'account');
});

test('the authorize request carries exactly that scope', async () => {
  const oauth = await import('../lib/oauth.js');
  await oauth.signIn(SERVER);
  assert.equal(new URL(authUrls[0]).searchParams.get('scope'), 'account');
});

test('a token the server grants the requested scope is stored together with that scope', async () => {
  const oauth = await import('../lib/oauth.js');
  await oauth.signIn(SERVER);
  assert.equal(store[STORAGE_KEYS.token], 'hdr_user_new');
  assert.equal(store[STORAGE_KEYS.tokenScope], 'account');
});

test('a server that grants a narrower scope than asked fails the sign-in and stores no token', async () => {
  const oauth = await import('../lib/oauth.js');
  tokenResponse = () => ({ access_token: 'hdr_user_narrow', scope: 'mcp' });
  await assert.rejects(oauth.signIn(SERVER), /narrower|mcp/i);
  assert.equal(store[STORAGE_KEYS.token], undefined);
});

test('a response with no scope field is treated as narrower, not as granted', async () => {
  const oauth = await import('../lib/oauth.js');
  tokenResponse = () => ({ access_token: 'hdr_user_x' });
  await assert.rejects(oauth.signIn(SERVER));
  assert.equal(store[STORAGE_KEYS.token], undefined);
});

// ── the stale-scope check ─────────────────────────────────────────────────────────────────────────────────────────
test('scopeCoversRequest: missing, empty and narrower are stale; equal or wider is not', async () => {
  const { scopeCoversRequest } = await import('../lib/scope.js');
  const cases = [
    [undefined, false], [null, false], ['', false], ['  ', false], ['mcp', false], [42, false],
    ['account', true], ['mcp account', true], ['account mcp', true], ['  account ', true],
    ['accounts', false], ['ACCOUNT', false],
  ];
  for (const [stored, ok] of cases) assert.equal(scopeCoversRequest(stored, 'account'), ok, JSON.stringify(stored));
  assert.equal(scopeCoversRequest('account', 'mcp account'), false, 'a request for two scopes needs both');
});

test('getAuthState: a token with no recorded scope (every sign-in before this fix) asks to sign in again', async () => {
  const oauth = await import('../lib/oauth.js');
  store[STORAGE_KEYS.token] = 'hdr_user_old';
  assert.deepEqual(await oauth.getAuthState(SERVER), { signedIn: false, reauth: true });
});

test('getAuthState: a token recorded as mcp asks to sign in again; one recorded as account is signed in; none is signed out', async () => {
  const oauth = await import('../lib/oauth.js');
  store[STORAGE_KEYS.token] = 'hdr_user_old'; store[STORAGE_KEYS.tokenScope] = 'mcp';
  assert.deepEqual(await oauth.getAuthState(SERVER), { signedIn: false, reauth: true });
  store[STORAGE_KEYS.tokenScope] = 'account';
  assert.deepEqual(await oauth.getAuthState(SERVER), { signedIn: true, reauth: false });
  delete store[STORAGE_KEYS.token]; delete store[STORAGE_KEYS.tokenScope];
  assert.deepEqual(await oauth.getAuthState(SERVER), { signedIn: false, reauth: false });
});

test('a stale token is used for no API call: the request is refused before anything is sent', async () => {
  const api = await import('../lib/api.js');
  store[STORAGE_KEYS.token] = 'hdr_user_old'; store[STORAGE_KEYS.tokenScope] = 'mcp';
  await assert.rejects(api.listOrganizations(SERVER), (e) => e instanceof api.UnauthorizedError && e.reauth === true);
  assert.equal(fetchCalls.filter((u) => u === GRAPHQL_ENDPOINT).length, 0, 'no /graphql call');
});

test('a current token still reaches /graphql', async () => {
  const api = await import('../lib/api.js');
  store[STORAGE_KEYS.token] = 'hdr_user_new'; store[STORAGE_KEYS.tokenScope] = 'account';
  await api.listOrganizations(SERVER);
  assert.equal(fetchCalls.filter((u) => u === GRAPHQL_ENDPOINT).length, 1);
});

test('a signed-in sign-out removes the recorded scope with the token; a stale token is not cleared by being refused', async () => {
  const oauth = await import('../lib/oauth.js');
  const api = await import('../lib/api.js');
  store[STORAGE_KEYS.token] = 'hdr_user_old'; store[STORAGE_KEYS.tokenScope] = 'mcp';
  await assert.rejects(api.listOrganizations(SERVER));
  assert.equal(store[STORAGE_KEYS.token], 'hdr_user_old', 'still there, so the sign-in line stays on the next open');
  await oauth.signOut(SERVER);
  assert.equal(store[STORAGE_KEYS.token], undefined);
  assert.equal(store[STORAGE_KEYS.tokenScope], undefined);
});

test('the sign-in again replaces a stale token with a current one', async () => {
  const oauth = await import('../lib/oauth.js');
  store[STORAGE_KEYS.token] = 'hdr_user_old'; store[STORAGE_KEYS.tokenScope] = 'mcp';
  await oauth.signIn(SERVER);
  assert.deepEqual(await oauth.getAuthState(SERVER), { signedIn: true, reauth: false });
  assert.equal(store[STORAGE_KEYS.token], 'hdr_user_new');
});

// ── the popup shows the line, and the background tells it why ────────────────────────────────────────────────────
test('popup.html carries one sign-in-again line, hidden by default, inside the signed-out view', () => {
  const html = read('popup.html');
  const view = /<section id="view-signedout"[\s\S]*?<\/section>/.exec(html)?.[0] ?? '';
  const line = /<p[^>]*id="reauth-note"[^>]*>([^<]*)<\/p>/.exec(view);
  assert.ok(line, 'a <p id="reauth-note"> inside #view-signedout');
  assert.match(line[0], /class="[^"]*\bhidden\b/);
  assert.match(line[1], /sign in again/i);
});

test('the popup reads reauth from getAuthState and the background hands it back', () => {
  assert.match(read('popup.js'), /reauth-note/);
  assert.match(read('popup.js'), /\breauth\b/);
  assert.match(read('background.js'), /getAuthState/);
  assert.match(read('background.js'), /reauth/);
});

// ── round 2 (BLIND F2/F3/F5, LOCAL F1/F2 at d3d2dbbe) ─────────────────────────────────────────────────────────────
test('sign-in writes the token and its scope in ONE storage call, so no kill between them leaves a token with no scope', async () => {
  const oauth = await import('../lib/oauth.js');
  const sets = [];
  const realSet = chrome.storage.local.set;
  chrome.storage.local.set = async (o) => { sets.push(Object.keys(o)); return realSet(o); };
  await oauth.signIn(SERVER);
  const withToken = sets.filter((k) => k.includes(STORAGE_KEYS.token));
  assert.equal(withToken.length, 1);
  assert.ok(withToken[0].includes(STORAGE_KEYS.tokenScope), `token and scope in one set: ${withToken[0]}`);
});

test('the token a call uses and the scope it was judged by come from ONE storage read', async () => {
  const api = await import('../lib/api.js');
  store[STORAGE_KEYS.token] = 'hdr_user_new'; store[STORAGE_KEYS.tokenScope] = 'account';
  let reads = 0;
  const realGet = chrome.storage.local.get;
  chrome.storage.local.get = async (k) => { reads++; return realGet(k); };
  await api.listOrganizations(SERVER);
  assert.equal(reads, 1, `storage reads for one call: ${reads}`);
});

test('a refused narrow grant leaves no scope behind either', async () => {
  const oauth = await import('../lib/oauth.js');
  tokenResponse = () => ({ access_token: 'hdr_user_narrow', scope: 'mcp' });
  await assert.rejects(oauth.signIn(SERVER));
  assert.equal(store[STORAGE_KEYS.tokenScope], undefined);
});

test('popup.js: the sign-in-again line is hidden whenever the signed-out view is left, and a refused sign-in says why', () => {
  const js = read('popup.js');
  const showView = /function showView\(name\) \{[\s\S]*?\n\}/.exec(js)?.[0] ?? '';
  assert.match(showView, /reauth-note/, 'showView owns the line, so no view change can leave it on screen');
  const onSignIn = /async function onSignIn\(\) \{[\s\S]*?\n\}/.exec(js)?.[0] ?? '';
  assert.match(onSignIn, /setStatus\('#signin-error', 'err', err\.message\)/, 'the sign-in error reaches the user');
  assert.match(read('popup.html'), /id="signin-error"/);
});
