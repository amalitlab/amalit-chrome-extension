// amalit-chrome-extension#24: the popup -> background message keys must be the keys the handlers read. A renamed key that one side
// missed fails silently (the handler destructures undefined), and no operation test sees it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (f) => readFileSync(fileURLToPath(new URL(`../${f}`, import.meta.url)), 'utf8');
const keysOf = (body) => body.split(',').map((k) => k.trim().split(/[:=\s]/)[0]).filter(Boolean);

// Handlers: `async name({ a, b } = {}) {` and `async name({ a, b }) {` inside `const handlers = {`.
const background = read('background.js');
const handlers = new Map();
for (const m of background.matchAll(/^\s{2}async (\w+)\(\{([^}]*)\}/gm)) handlers.set(m[1], new Set(keysOf(m[2])));
// Handlers that read nothing from the message: `async name()` and `async name(_message, server)`.
for (const m of background.matchAll(/^\s{2}async (\w+)\((?:_message, server)?\) \{/gm)) handlers.set(m[1], new Set());

// Calls: bg('name', { a, b: x, ... }) in the popup.
const popup = read('popup.js');
const callsIn = (src) => [...src.matchAll(/\bbg\('(\w+)',\s*\{([^}]*)\}/g)].map((m) => ({ type: m[1], keys: keysOf(m[2]) }));
const serversPage = read('servers.js');
const calls = [...callsIn(popup), ...callsIn(serversPage)];

test('the scan sees handlers and calls (a scan that finds nothing proves nothing)', () => {
  assert.ok(handlers.size >= 8, `handlers found: ${handlers.size}`);
  assert.ok(calls.length >= 8, `bg calls found: ${calls.length}`);
});

// Sent by the popup and read by no handler, since before #24 (the memory URN is shown, not used by the server call). Listed so
// a NEW unread key still fails; remove an entry when the popup stops sending it.
const KNOWN_UNREAD = { importFile: new Set(['memoryUrn']), send: new Set(['memoryUrn']) };

test('every message a page sends has a handler, with or without keys', () => {
  for (const src of [popup, serversPage]) {
    for (const [, type] of src.matchAll(/\bbg\('(\w+)'/g)) assert.ok(handlers.has(type), `no handler for ${type}`);
  }
});

test('every key a page sends to a handler is a key that handler reads', () => {
  for (const { type, keys } of calls) {
    assert.ok(handlers.has(type), `no handler for ${type}`);
    // `server` is read by the dispatcher (serverFor), for every message.
    for (const k of keys.filter((k) => k !== 'server')) assert.ok(handlers.get(type).has(k) || KNOWN_UNREAD[type]?.has(k), `popup sends ${type}.${k}, the handler reads ${[...handlers.get(type)].join(', ')}`);
  }
});

test('the old names are gone from the popup and the worker', () => {
  for (const [file, src] of [['popup.js', popup], ['background.js', background]]) {
    assert.doesNotMatch(src, /\borgId\b/, `${file}: orgId`);
    assert.doesNotMatch(src, /\bisVisible\b/, `${file}: isVisible`);
    assert.doesNotMatch(src, /\btaskName\b/, `${file}: taskName`);
  }
});

test('a page that is newer than the running worker says to reload the extension', async () => {
  const answer = (resp) => { globalThis.chrome = { runtime: { id: 'x', sendMessage: (_m, cb) => cb(resp) } }; };
  const { sendToWorker } = await import('../lib/bridge.js');
  answer({ ok: false, error: 'Unknown message: listServers' });
  await assert.rejects(sendToWorker('listServers'), /Reload it in chrome:\/\/extensions/);
  answer({ ok: false, error: 'boom', unauthorized: true });
  await assert.rejects(sendToWorker('listTasks'), (e) => e.message === 'boom' && e.unauthorized === true);
});

test('a popup that fails to start shows why, instead of only looking signed out', () => {
  const init = popup.slice(popup.indexOf('async function init()'));
  assert.match(init, /catch \(err\) \{[^}]*showView\('signedout'\);\s*setStatus\('#signin-error', 'err', err\.message\)/);
});
