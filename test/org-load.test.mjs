// amalit-chrome-extension#26: when listOrganizations fails the switcher is hidden and the choice falls back to all organizations; say so.
// The stored choice itself is left in storage (nothing here writes it), so the next good fetch restores it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as orgsLib from '../lib/orgs.js';

const orgs = [{ id: 'o1', name: 'Acme' }, { id: 'o2', name: 'Globex' }];

test('a successful fetch picks the stored organization and gives no hint', async () => {
  const r = await orgsLib.loadOrgChoice({ fetchOrgs: async () => orgs, stored: 'o2' });
  assert.deepEqual(r, { orgs, active: 'o2', hint: null, unauthorized: false });
});

test('a failed fetch falls back to all organizations and says so, instead of hiding the switcher silently', async () => {
  const r = await orgsLib.loadOrgChoice({ fetchOrgs: async () => { throw new Error('boom'); }, stored: 'o2' });
  assert.equal(r.active, null);
  assert.deepEqual(r.orgs, []);
  assert.equal(r.unauthorized, false);
  assert.match(r.hint, /organizations/i);
  assert.match(r.hint, /all organizations/i);
});

test('a failed fetch is not the same as no memberships: an empty list gives no hint', async () => {
  const r = await orgsLib.loadOrgChoice({ fetchOrgs: async () => [], stored: 'o2' });
  assert.equal(r.hint, null);
  assert.equal(r.active, null);
});

test('an unauthorized failure is handed back to the caller, not turned into a hint', async () => {
  const err = Object.assign(new Error('401'), { unauthorized: true });
  const r = await orgsLib.loadOrgChoice({ fetchOrgs: async () => { throw err; }, stored: null });
  assert.equal(r.unauthorized, true);
  assert.equal(r.hint, null);
});

let el_;
const hintEl = () => { el_ = { textContent: '', hidden: new Set(['hidden']), classList: { toggle(c, on) { on ? el_.hidden.add(c) : el_.hidden.delete(c); } } }; return el_; };

test('showOrgHint un-hides the hint with its text, and a later success clears and hides it again', () => {
  const e = hintEl();
  orgsLib.showOrgHint(e, orgsLib.ORG_FETCH_HINT);
  assert.equal(e.textContent, orgsLib.ORG_FETCH_HINT);
  assert.equal(e.hidden.has('hidden'), false);
  orgsLib.showOrgHint(e, null);
  assert.equal(e.textContent, '');
  assert.equal(e.hidden.has('hidden'), true);
});

test('a failed fetch writes nothing to storage: the stored choice is still there for the next good fetch', async () => {
  const writes = [];
  globalThis.chrome = { storage: { local: { set: async (v) => writes.push(['set', v]), remove: async (k) => writes.push(['remove', k]), get: async () => ({}) } } };
  await orgsLib.loadOrgChoice({ fetchOrgs: async () => { throw new Error('boom'); }, stored: 'o2' });
  assert.deepEqual(writes, []);
});

test('initOrgs clears the hint before it can return on an unauthorized answer', () => {
  const popup = readFileSync(fileURLToPath(new URL('../popup.js', import.meta.url)), 'utf8');
  const init = popup.slice(popup.indexOf('async function initOrgs()'), popup.indexOf('async function onOrgChange()'));
  assert.ok(init.includes('showOrgHint('), 'initOrgs sets the hint through showOrgHint');
  assert.ok(init.indexOf('showOrgHint(') < init.indexOf('if (choice.unauthorized)'), 'the hint is set from the choice before the unauthorized return');
});

const read = (f) => readFileSync(fileURLToPath(new URL(`../${f}`, import.meta.url)), 'utf8');

test('the popup shows the hint where the switcher would be, and uses loadOrgChoice', () => {
  const html = read('popup.html');
  const popup = read('popup.js');
  assert.match(html, /id="org-hint"/);
  assert.match(popup, /loadOrgChoice\(/);
  assert.match(popup, /#org-hint/);
  // The two inputs the choice depends on are wired: the stored choice goes in, and an unauthorized answer still signs out.
  assert.match(popup, /loadOrgChoice\(\{[^}]*stored: await getStoredOrgRef\(\)/);
  assert.match(popup, /if \(choice\.unauthorized\) return handleUnauthorized\(\)/);
});
