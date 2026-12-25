// amalit-chrome-extension#26: when listOrganizations fails the switcher is hidden and the stored choice is dropped; say so.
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
