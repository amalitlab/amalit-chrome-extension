// Several servers: accounts are separate per server and servers are run by different operators, so nothing stored for one may be
// read, sent to or removed with another.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CREDENTIAL_KEYS, DEFAULT_SERVER, portalUrlForNode, portalUrlForUrn } from '../lib/config.js';
import * as servers from '../lib/servers.js';
import * as oauth from '../lib/oauth.js';
import * as api from '../lib/api.js';

const path = (f) => fileURLToPath(new URL(`../${f}`, import.meta.url));
const read = (f) => readFileSync(path(f), 'utf8');
const A = 'https://a.example.com';
const B = 'https://b.example.com';
const US = DEFAULT_SERVER.url;

let store, granted, requests, metadata, onMessage;
const respond = (body, status = 200) => ({ ok: status < 400, status, statusText: '', json: async () => { if (typeof body === 'string') throw new SyntaxError('not JSON'); return body; }, text: async () => String(body) });
beforeEach(() => {
  store = {};
  granted = new Set([`${US}/*`]);
  requests = [];
  metadata = (o) => ({ issuer: o, authorization_endpoint: `${o}/oauth/authorize`, token_endpoint: `${o}/oauth/token`, registration_endpoint: `${o}/oauth/register` });
  globalThis.chrome = {
    runtime: { onMessage: { addListener: (f) => { onMessage = f; } } },
    storage: { local: {
      get: async (k) => (k === null ? { ...store } : Object.fromEntries([].concat(k).filter((x) => x in store).map((x) => [x, store[x]]))),
      set: async (o) => { Object.assign(store, o); },
      remove: async (k) => { for (const x of [].concat(k)) delete store[x]; },
    } },
    permissions: {
      contains: async ({ origins }) => origins.every((o) => granted.has(o)),
      remove: async ({ origins }) => { origins.forEach((o) => granted.delete(o)); return true; },
    },
    identity: {
      getRedirectURL: () => 'https://ext.chromiumapp.org/',
      launchWebAuthFlow: async ({ url }) => `https://ext.chromiumapp.org/?code=abc&state=${new URL(url).searchParams.get('state')}`,
    },
  };
  globalThis.fetch = async (url, init = {}) => {
    const { origin, pathname } = new URL(url);
    requests.push({ origin, pathname, auth: init.headers?.Authorization, redirect: init.redirect });
    if (pathname.endsWith('oauth-authorization-server')) return respond(metadata(origin));
    if (pathname.endsWith('oauth-protected-resource')) return respond({ resource: `${origin}/mcp` });
    if (pathname === '/oauth/register') return respond({ client_id: `client-${origin}` });
    if (pathname === '/oauth/token') return respond({ access_token: `token-${origin}`, scope: 'account' });
    if (JSON.parse(init.body).query === '{ __typename }') return respond({ data: { __typename: 'Query' } });
    return respond({ data: { organizations: { items: [{ id: origin, name: origin }], total: 1 }, appRun: { status: 'COMPLETED' } } });
  };
});

// ── addresses ────────────────────────────────────────────────────────────────

test('an address is reduced to its https origin, with or without a scheme, path or port', () => {
  for (const [typed, origin] of [
    ['api.example.com', 'https://api.example.com'], ['  https://API.example.com/  ', 'https://api.example.com'],
    ['https://api.example.com/graphql?x=1', 'https://api.example.com'], ['api.example.com:8443', 'https://api.example.com:8443'],
    ['api.example.com:443', 'https://api.example.com'], ['bücher.example', 'https://xn--bcher-kva.example'], ['[::1]:8443', 'https://[::1]:8443'],
  ]) assert.equal(servers.normalizeServerUrl(typed), origin, typed);
});

test('an address that is empty, not https, carries a login or a wildcard is refused', () => {
  // `*` matters most: the URL parser takes it as a host, and Chrome would then be asked for access to every site.
  for (const typed of ['', '   ', 'http://api.example.com', 'ftp://x', 'https://', 'a b', '*', 'https://*', '*.example.com', '%2A', '%2A.example.com', 'https://me:pw@example.com', 'https://a.com@evil.com']) {
    assert.throws(() => servers.normalizeServerUrl(typed), Error, typed);
  }
});

// ── the list ─────────────────────────────────────────────────────────────────

test('the built-in server is always there, first and active by default, and cannot be removed', async () => {
  assert.deepEqual((await servers.getServers()).map((s) => s.url), [US]);
  assert.equal((await servers.getActiveServer()).url, US);
  await assert.rejects(servers.removeServer(US));
});

test('adding: the name defaults to the host, a missing portal is null, and the same server is not added twice', async () => {
  await servers.addServer({ url: 'a.example.com' });
  assert.deepEqual((await servers.getServers())[1], { url: A, name: 'a.example.com', portalUrl: null, builtIn: false });
  await assert.rejects(servers.addServer({ url: `${A}/graphql` }), /already/);
  await assert.rejects(servers.addServer({ url: US }), /already/);
  await assert.rejects(servers.addServer({ url: B, portalUrl: 'http://b' }), /https/);
  assert.equal((await servers.getServers()).length, 2);
});

test('editing changes the name and portal, never the address', async () => {
  await servers.addServer({ url: A });
  await servers.updateServer({ url: A, name: 'Acme', portalUrl: 'app.example.com' });
  assert.deepEqual((await servers.getServers())[1], { url: A, name: 'Acme', portalUrl: 'https://app.example.com', builtIn: false });
  await assert.rejects(servers.updateServer({ url: B, name: 'x' }), /no longer/);
});

test('only a known server can be made active, and an active one that is gone falls back to the built-in', async () => {
  await assert.rejects(servers.setActiveServer(A), /no longer/);
  await servers.addServer({ url: A });
  await servers.setActiveServer(A);
  assert.equal((await servers.getActiveServer()).url, A);
  await servers.removeServer(A);
  assert.equal((await servers.getActiveServer()).url, US);
});

test('removing a server removes everything stored for it and nothing of any other, even one that differs only in port', async () => {
  const other = `${A}:8443`;
  for (const url of [A, other]) await servers.addServer({ url });
  for (const url of [US, A, other]) {
    store[servers.serverKey(url, 'token')] = url;
    store[servers.serverKey(url, 'importProfiles')] = [url];
  }
  await servers.removeServer(A);
  assert.equal(Object.keys(store).filter((k) => k.startsWith(`server|${A}|`)).length, 0);
  for (const url of [US, other]) assert.equal(store[servers.serverKey(url, 'token')], url);
});

// ── tokens stay with their server ────────────────────────────────────────────

test('each server gets its own registration and token, and a call carries only the token of the server it goes to', async () => {
  for (const url of [A, B]) { await servers.addServer({ url }); await oauth.signIn(url); }
  assert.equal(store[servers.serverKey(A, CREDENTIAL_KEYS.clientRegistration)].clientId, `client-${A}`);
  requests = [];
  for (const url of [A, B]) assert.equal((await api.listOrganizations(url))[0].id, url);
  assert.deepEqual(requests.map((r) => [r.origin, r.auth, r.redirect]), [[A, `Bearer token-${A}`, 'error'], [B, `Bearer token-${B}`, 'error']]);
});

test('signing out of one server leaves the other signed in', async () => {
  for (const url of [A, B]) { await servers.addServer({ url }); await oauth.signIn(url); }
  await oauth.signOut(A);
  assert.equal((await oauth.getAuthState(A)).signedIn, false);
  assert.equal((await oauth.getAuthState(B)).signedIn, true);
});

test('a call with no server is refused, not sent to a default', async () => {
  await assert.rejects(api.listOrganizations(), /server is required/);
  assert.equal(requests.length, 0);
});

test('a server removed while its sign-in window is open gets no token stored', async () => {
  await servers.addServer({ url: A });
  const launch = chrome.identity.launchWebAuthFlow;
  chrome.identity.launchWebAuthFlow = async (o) => { await servers.removeServer(A); return launch(o); };
  await assert.rejects(oauth.signIn(A), /removed/);
  assert.equal(store[servers.serverKey(A, CREDENTIAL_KEYS.token)], undefined);
});

// ── checking an address before it is added ───────────────────────────────────

test('checkServer accepts an Amalit server and sends it no token', async () => {
  await oauth.checkServer(A);
  assert.ok(requests.length >= 3);
  assert.ok(requests.every((r) => r.origin === A && !r.auth));
});

test('checkServer refuses metadata that sends any part of the sign-in to another host', async () => {
  const good = metadata;
  for (const field of ['issuer', 'authorization_endpoint', 'token_endpoint', 'registration_endpoint']) {
    metadata = (o) => ({ ...good(o), [field]: `${B}/oauth` });
    await assert.rejects(oauth.checkServer(A), /different server/, field);
  }
});

test('checkServer says what is wrong with a website, another product, and a server without registration', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async () => respond('<!doctype html>');
  await assert.rejects(oauth.checkServer(A), /No Amalit server answered at a\.example\.com/);
  globalThis.fetch = async (url, init) => (String(url).endsWith('/graphql') ? respond('nope', 404) : real(url, init));
  await assert.rejects(oauth.checkServer(A), /not an Amalit server/);
  globalThis.fetch = real;
  const good = metadata;
  metadata = (o) => ({ ...good(o), registration_endpoint: undefined });
  await assert.rejects(oauth.checkServer(A), /register/);
});

// ── the worker's dispatch ────────────────────────────────────────────────────

let loads = 0;
async function worker() {
  await import(`../background.js?${loads++}`);
  return (message) => new Promise((resolve) => { onMessage(message, null, resolve); });
}

test('the worker calls the server a message names, not the active one', async () => {
  for (const url of [A, B]) { await servers.addServer({ url }); granted.add(`${url}/*`); await oauth.signIn(url); }
  await servers.setActiveServer(A);
  const send = await worker();
  assert.equal((await send({ type: 'listOrganizations', server: B })).organizations[0].id, B);
  assert.equal((await send({ type: 'listOrganizations' })).organizations[0].id, A);
});

test('the worker refuses a server that is not in the list or that Chrome has no access to, before sending anything', async () => {
  const send = await worker();
  assert.match((await send({ type: 'listOrganizations', server: B })).error, /no longer in your list/);
  await servers.addServer({ url: A });
  assert.match((await send({ type: 'signIn', server: A })).error, /does not allow access to a\.example\.com/);
  assert.equal(requests.length, 0);
  assert.equal((await send({ type: 'getAuthState', server: A })).ok, true, 'reading the stored state needs no access');
});

test('adding through the worker checks first, then makes the server active; a failed check adds nothing', async () => {
  const send = await worker();
  granted.add(`${A}/*`);
  const real = globalThis.fetch;
  globalThis.fetch = async () => respond('nope', 404);
  assert.equal((await send({ type: 'addServer', url: A })).ok, false);
  assert.equal((await servers.getServers()).length, 1);
  globalThis.fetch = real;
  assert.equal((await send({ type: 'addServer', url: A, name: 'Acme' })).ok, true);
  const listed = (await send({ type: 'listServers' })).servers;
  assert.deepEqual(listed.map((s) => [s.name, s.active, s.signedIn, s.access]), [['Amalit US', false, false, true], ['Acme', true, false, true]]);
  await send({ type: 'removeServer', url: A });
  assert.equal(granted.has(`${A}/*`), false, 'Chrome access goes with the server');
});

test('a message type inherited from Object is unknown, not called', async () => {
  const send = await worker();
  for (const type of ['constructor', 'toString', undefined]) assert.match((await send({ type })).error, /Unknown message/);
});

// ── storage from versions with one server ────────────────────────────────────

test('the update keeps saved choices under the built-in server and drops credentials whose server is unknown', async () => {
  Object.assign(store, { hadronToken: 't', hadronTokenScope: 'account', hadronClientRegistration: { clientId: 'c' }, importProfiles: [{ id: 'p' }], activeOrgId: 'o', importAddDate: true, lastTab: 'import' });
  await servers.migrateSingleServerStorage();
  assert.deepEqual(store, { [servers.serverKey(US, 'importProfiles')]: [{ id: 'p' }], [servers.serverKey(US, 'activeOrgId')]: 'o', importAddDate: true, lastTab: 'import' });
  store[servers.serverKey(US, 'activeOrgId')] = 'changed';
  await servers.migrateSingleServerStorage();
  assert.equal(store[servers.serverKey(US, 'activeOrgId')], 'changed', 'a second run changes nothing');
});

// ── links, manifest, package ─────────────────────────────────────────────────

test('links go to the given portal, and there are none without one', () => {
  assert.equal(portalUrlForUrn('https://app.example.com', 'hrn:mem:x:y'), 'https://app.example.com/app/u/hrn:mem:x:y');
  assert.equal(portalUrlForUrn(null, 'hrn:mem:x:y'), null);
  assert.equal(portalUrlForNode(null, 'm', 'n'), null);
});

test('the manifest requires access to the built-in server only; every other server is optional and asked for one at a time', () => {
  const m = JSON.parse(read('manifest.json'));
  assert.deepEqual(m.host_permissions, [servers.permissionPattern(US)]);
  assert.deepEqual(m.optional_host_permissions, ['https://*/*']);
  for (const src of [read('servers.js'), read('popup.js')]) assert.doesNotMatch(src, /https:\/\/\*\/\*/, 'no page asks for every site');
});

test('every file the manifest and the pages load is in the store package', () => {
  const m = JSON.parse(read('manifest.json'));
  const packaged = /FILES=\(([\s\S]*?)\)/.exec(read('scripts/package.sh'))[1].split(/\s+/).filter(Boolean);
  const pages = [m.action.default_popup, m.options_ui.page];
  const used = [m.background.service_worker, ...pages, ...pages.flatMap((p) => [...read(p).matchAll(/(?:src|href)="([^"#]+)"/g)].map((x) => x[1]))];
  for (const f of used) {
    assert.ok(existsSync(path(f)), `${f} exists`);
    assert.ok(packaged.includes(f.split('/')[0]), `${f} is packaged`);
  }
});
