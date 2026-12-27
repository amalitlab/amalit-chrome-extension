// The "Manage servers" page (the extension's options page): add, edit, remove and sign in to Amalit servers.
// It is a tab, not part of the popup, because Chrome's permission prompt closes the popup.

import { IN_EXTENSION, sendToWorker } from './lib/bridge.js';
import { normalizeServerUrl, permissionPattern, serverHost } from './lib/servers.js';

const $ = (sel) => document.querySelector(sel);

let servers = [];
let editing = null; // the address of the server being edited, or null when adding

// ── service-worker bridge (with a mock for the dev preview) ──────────────────

const mockServers = [
  { url: 'https://api-us.amalit.ai', name: 'Amalit US', portalUrl: 'https://us.amalit.ai', builtIn: true, active: true, signedIn: true, access: true },
  { url: 'https://api.example.com', name: 'Example Co', portalUrl: null, builtIn: false, active: false, signedIn: false, access: true },
  { url: 'https://api.example.org', name: 'Example Org', portalUrl: null, builtIn: false, active: false, signedIn: false, access: false },
];

function bg(type, extra) {
  if (IN_EXTENSION) return sendToWorker(type, extra);
  return Promise.resolve({ ok: true, servers: mockServers });
}

/** Ask Chrome for access to one server. Must be called straight from a click, before any await. */
function requestAccess(server) {
  if (!IN_EXTENSION) return Promise.resolve(true);
  return chrome.permissions.request({ origins: [permissionPattern(server)] });
}

// ── rendering ────────────────────────────────────────────────────────────────

function setStatus(sel, kind, message = '') {
  const el = $(sel);
  el.textContent = message;
  el.className = kind ? `status ${kind}` : 'status hidden';
}

function button(label, server, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'linkbtn';
  b.textContent = label;
  b.setAttribute('aria-label', `${label}: ${server.name}`);
  b.addEventListener('click', () => onClick(b));
  return b;
}

function badge(text) {
  const el = document.createElement('span');
  el.className = 'badge';
  el.textContent = text;
  return el;
}

/** Run an action for the list, showing its error, and redraw the list from what is stored either way. */
async function act(btn, action) {
  btn.disabled = true;
  setStatus('#list-status', null);
  try {
    await action();
  } catch (err) {
    setStatus('#list-status', 'err', err.message);
  }
  await load();
}

function serverRow(s) {
  const li = document.createElement('li');
  li.className = 'server-row';

  const title = document.createElement('div');
  title.className = 'row-title';
  title.append(s.name);
  if (s.active) title.append(badge('shown in popup'));
  const sub = document.createElement('div');
  sub.className = 'row-sub';
  const state = !s.access ? 'Chrome access not allowed' : s.signedIn ? 'Signed in' : 'Signed out';
  sub.textContent = `${serverHost(s.url)}  ·  ${state}`;

  const actions = document.createElement('div');
  actions.className = 'server-actions';
  if (!s.access) {
    actions.append(button('Allow access', s, (b) => {
      const asked = requestAccess(s.url);
      act(b, async () => { if (!(await asked)) throw new Error(`Chrome access to ${serverHost(s.url)} was not allowed.`); });
    }));
  } else if (s.signedIn) {
    actions.append(button('Sign out', s, (b) => act(b, () => bg('signOut', { server: s.url }))));
  } else {
    actions.append(button('Sign in', s, (b) => act(b, () => bg('signIn', { server: s.url }))));
  }
  if (!s.active) actions.append(button('Show in popup', s, (b) => act(b, () => bg('setActiveServer', { url: s.url }))));
  if (!s.builtIn) {
    actions.append(button('Edit', s, () => startEdit(s)));
    actions.append(button('Remove', s, (b) => confirmRemove(b, s)));
  }

  li.append(title, sub, actions);
  return li;
}

/** The first click asks, the second removes: this deletes the import profiles saved for the server. */
function confirmRemove(btn, s) {
  if (btn.dataset.confirm) {
    if (editing === s.url) resetForm();
    return act(btn, () => bg('removeServer', { url: s.url }));
  }
  btn.dataset.confirm = '1';
  btn.classList.add('danger');
  btn.textContent = 'Remove server and its import profiles?';
  btn.setAttribute('aria-label', `Confirm: remove ${s.name} and its import profiles`);
}

async function load() {
  try {
    ({ servers } = await bg('listServers'));
    $('#server-list').replaceChildren(...servers.map(serverRow));
  } catch (err) {
    setStatus('#list-status', 'err', err.message);
  }
}

// ── add / edit form ──────────────────────────────────────────────────────────

function resetForm() {
  editing = null;
  $('#server-form').reset();
  $('#server-url').disabled = false;
  $('#form-title').textContent = 'Add a server';
  $('#form-submit').textContent = 'Add server';
  $('#form-cancel').classList.add('hidden');
  setStatus('#form-status', null);
}

function startEdit(s) {
  resetForm();
  editing = s.url;
  $('#server-url').value = serverHost(s.url);
  $('#server-url').disabled = true; // another address is another server
  $('#server-name').value = s.name;
  $('#server-portal').value = s.portalUrl || '';
  $('#form-title').textContent = `Edit ${s.name}`;
  $('#form-submit').textContent = 'Save';
  $('#form-cancel').classList.remove('hidden');
  $('#server-name').focus();
}

async function add(input) {
  const url = normalizeServerUrl(input.url);
  if (servers.some((s) => s.url === url)) throw new Error(`${serverHost(url)} is already in your list.`);
  if (input.portalUrl.trim()) normalizeServerUrl(input.portalUrl, 'portal address'); // before Chrome asks for anything
  // Nothing is awaited before this: Chrome only shows its prompt in direct answer to the click.
  if (!(await requestAccess(url))) throw new Error(`${serverHost(url)} was not added, because Chrome access to it was not allowed.`);
  $('#form-submit').textContent = 'Checking…';
  try {
    const { server } = await bg('addServer', { url, name: input.name, portalUrl: input.portalUrl });
    return `Added ${server?.name || serverHost(url)}. Sign in to it above.`;
  } catch (err) {
    if (IN_EXTENSION) await chrome.permissions.remove({ origins: [permissionPattern(url)] }).catch(() => {});
    throw err;
  }
}

async function onSubmit(e) {
  e.preventDefault();
  const input = { url: $('#server-url').value, name: $('#server-name').value, portalUrl: $('#server-portal').value };
  const submit = $('#form-submit');
  submit.disabled = true;
  setStatus('#form-status', null);
  setStatus('#list-status', null);
  try {
    let done;
    if (editing) {
      await bg('updateServer', { url: editing, name: input.name, portalUrl: input.portalUrl });
      done = 'Saved.';
    } else {
      done = await add(input);
    }
    resetForm();
    await load();
    setStatus('#list-status', 'ok', done);
  } catch (err) {
    setStatus('#form-status', 'err', err.message);
  } finally {
    submit.disabled = false;
    submit.textContent = editing ? 'Save' : 'Add server';
  }
}

$('#server-form').addEventListener('submit', onSubmit);
$('#form-cancel').addEventListener('click', resetForm);
load();
