// amalit-chrome-extension#24: the switcher has no personal organization; "All organizations" sends no scope.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ALL_ORGANIZATIONS, pickActiveOrg, orgSelectOptions, showOrgSelect } from '../lib/orgs.js';

const orgs = [{ id: 'o1', name: 'Acme' }, { id: 'o2', name: 'Globex' }];

test('a stored organization the caller still belongs to is kept', () => {
  assert.equal(pickActiveOrg(orgs, 'o2'), 'o2');
});

test('nothing stored picks no organization, not the first one', () => {
  assert.equal(pickActiveOrg(orgs, null), null);
});

test('a stored organization the caller no longer belongs to falls back to all', () => {
  assert.equal(pickActiveOrg(orgs, 'gone'), null);
});

test('with no organizations nothing is picked', () => {
  assert.equal(pickActiveOrg([], 'o1'), null);
});

test('an organization is never chosen by a field the server no longer has', () => {
  // Without isVisible every organization reads as undefined; the old rule (isVisible == null) picked the first one.
  assert.equal(pickActiveOrg([{ id: 'o1', name: 'Acme' }], null), null);
});

test('the switcher lists All organizations first, then each organization, selecting the active one', () => {
  assert.deepEqual(orgSelectOptions(orgs, 'o2'), [
    { value: '', label: ALL_ORGANIZATIONS, selected: false },
    { value: 'o1', label: 'Acme', selected: false },
    { value: 'o2', label: 'Globex', selected: true },
  ]);
  assert.equal(orgSelectOptions(orgs, null)[0].selected, true);
  assert.equal(orgSelectOptions(orgs, null).filter((o) => o.selected).length, 1);
});

test('the All organizations entry carries an empty value, which the popup sends as no orgRef', () => {
  assert.equal(orgSelectOptions(orgs, null)[0].value, '');
});

test('the switcher is shown from one organization up, and hidden with none', () => {
  assert.equal(showOrgSelect([]), false);
  assert.equal(showOrgSelect([orgs[0]]), true);
  assert.equal(showOrgSelect(orgs), true);
});

test('an empty-string selection (the All entry\'s own value) still selects All organizations', () => {
  const opts = orgSelectOptions(orgs, '');
  assert.equal(opts[0].selected, true);
  assert.equal(opts.filter((o) => o.selected).length, 1);
});
