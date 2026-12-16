import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { POSTS } from '../src/lib/post.js';

const root = process.cwd();
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

test('installers are independent and preserve data on uninstall', () => {
  assert.notEqual(POSTS.purchasing.appId, POSTS.sales.appId);
  assert.notEqual(POSTS.purchasing.userDataDir, POSTS.sales.userDataDir);
  assert.equal(POSTS.purchasing.artifactName, 'Soummam-Administration-Setup.${ext}');
  assert.equal(POSTS.sales.artifactName, 'Soummam-Ventes-Setup.${ext}');
  assert.equal(pkg.build.nsis.deleteAppDataOnUninstall, false);
  assert.equal(pkg.build.nsis.createDesktopShortcut, true);
  assert.equal(pkg.build.nsis.createStartMenuShortcut, true);
});

test('each program has its own non-official generic icon assets', () => {
  for (const post of Object.values(POSTS)) {
    assert.ok(fs.statSync(path.join(root, post.icon)).size > 1000);
    assert.ok(fs.statSync(path.join(root, post.iconPng)).size > 1000);
  }
  assert.notEqual(POSTS.purchasing.icon, POSTS.sales.icon);
});
