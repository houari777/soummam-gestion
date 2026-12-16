import fs from 'node:fs';
import path from 'node:path';
import { POSTS } from '../src/lib/post.js';
const root = process.cwd();
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const errors = [];
if (POSTS.purchasing.appId === POSTS.sales.appId) errors.push('appIds must differ');
if (POSTS.purchasing.userDataDir === POSTS.sales.userDataDir) errors.push('userData dirs must differ');
for (const post of Object.values(POSTS)) {
  for (const file of [post.icon, post.iconPng]) if (!fs.existsSync(path.join(root, file))) errors.push(`missing ${file}`);
  if (!post.artifactName.endsWith('-Setup.${ext}')) errors.push(`bad artifact ${post.artifactName}`);
}
if (pkg.build.nsis.deleteAppDataOnUninstall !== false) errors.push('uninstall must preserve app data');
if (!pkg.build.nsis.createDesktopShortcut || !pkg.build.nsis.createStartMenuShortcut) errors.push('shortcuts disabled');
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
console.log('Packaging configuration verified: separate appIds, userData, icons, shortcuts, data preserved on uninstall.');
