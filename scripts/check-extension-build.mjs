import assert from 'node:assert/strict';
import console from 'node:console';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';

const directory = process.argv[2] ?? 'apps/extension/.output/chrome-mv3';
const manifest = JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8'));
assert.equal(manifest.manifest_version, 3);
assert.equal(manifest.name, 'Shadow Mind');
assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
assert.equal(manifest.incognito, 'not_allowed');
assert.deepEqual([...manifest.permissions].sort(), [
  'activeTab',
  'contextMenus',
  'offscreen',
  'scripting',
  'storage',
  'tabCapture',
]);
assert.equal(manifest.host_permissions.length, 1);
assert.match(manifest.host_permissions[0], /^(?:http:\/\/127\.0\.0\.1|https:\/\/[^/*]+)\/\*$/);
assert.ok(!manifest.externally_connectable);
assert.ok(!manifest.content_scripts?.length);
assert.ok(!manifest.web_accessible_resources?.length);
assert.ok(Object.keys(manifest.commands).length > 0);
const files = await readdir(directory, { recursive: true, withFileTypes: true });
for (const file of files.filter((entry) => entry.isFile())) {
  assert.doesNotMatch(file.name, /^\.env(?:\.|$)|\.(?:map|key|pem|p12|pfx)$/i);
  if (!/\.js$/.test(file.name)) continue;
  const script = await readFile(join(file.parentPath, file.name), 'utf8');
  assert.doesNotMatch(script, /shadow-mind-audio\.test|vite\/client|sourceMappingURL\s*=/);
}
const required = [
  manifest.background.service_worker,
  manifest.action.default_popup,
  manifest.options_ui.page,
  ...Object.values(manifest.icons),
];
for (const entry of required) assert.ok((await readFile(join(directory, entry))).length > 0);
console.log(
  'Verified the Chrome MV3 release directory, permissions, assets, and fixture exclusions.',
);
