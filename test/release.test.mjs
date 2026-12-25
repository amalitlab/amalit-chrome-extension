// amalit-chrome-extension#28: the version the Web Store serves is recorded in the repo, and the manifest is ahead of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (f) => readFileSync(fileURLToPath(new URL(`../${f}`, import.meta.url)), 'utf8');
const parse = (v) => v.split('.').map(Number);
const newer = (a, b) => { const [x, y] = [parse(a), parse(b)]; for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };

const listing = read('store/LISTING.md');
const published = /^- \*\*Published version:\*\* `(\d+\.\d+\.\d+)`/m.exec(listing)?.[1];

test('store/LISTING.md records the version the Web Store serves', () => {
  assert.ok(published, 'a line "- **Published version:** `x.y.z`" is missing from store/LISTING.md');
});

test('the manifest version is ahead of the published one, so a package built from it can be uploaded', () => {
  const { version } = JSON.parse(read('manifest.json'));
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.ok(published && newer(version, published), `manifest ${version} is not ahead of the published ${published}`);
});
