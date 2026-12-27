// amalit-chrome-extension#26: a value the popup sends as `orgRef` / `appRef` is named that, not `activeOrgId` / `appId`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const popup = readFileSync(fileURLToPath(new URL('../popup.js', import.meta.url)), 'utf8');
// The persisted keys ('activeOrgId' in chrome.storage, `appId` in the saved draft) keep their names so a stored choice survives
// the update; everything else is the wire name.
const code = popup.replace(/'activeOrgId'/g, "'<stored-key>'").replace(/\bappId: \$\('#app'\)\.value/g, 'appId: <draft-key>').replace(/p\.appId/g, '<draft-key>');

test('the stored key keeps its name, so a choice saved before the rename survives the update', () => {
  assert.match(popup, /const ORG_STORAGE_KEY = 'activeOrgId';/);
  assert.match(popup, /getServerValue\(ORG_STORAGE_KEY\)/);
  assert.match(popup, /storeServerValue\(ORG_STORAGE_KEY, ref\)/);
});

test('the active organization is orgRef in the popup, not activeOrgId', () => {
  assert.deepEqual(code.match(/\bactiveOrgId\b|\bgetStoredOrgId\b|\bstoreOrgId\b|\bmockOrgId\b/g) ?? [], []);
  assert.match(code, /\bactiveOrgRef\b/);
});

test('the selected app is appRef in the popup, not a local appId', () => {
  assert.deepEqual(code.match(/\bconst appId\b/g) ?? [], []);
  assert.match(popup, /bg\('listAppTasks', \{ appRef \}\)/);
});
