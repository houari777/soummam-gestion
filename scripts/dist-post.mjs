// Build one Windows installer: node scripts/dist-post.mjs purchasing|sales
// Writes electron/post-config.json (gitignored) so the packaged main
// process knows which program it is, builds the renderer for that post,
// then packages with that post's appId/productName/artifact name.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import builder from 'electron-builder';
import { POSTS } from '../src/lib/post.js';

const post = process.argv[2];
if (!['purchasing', 'sales'].includes(post)) {
  console.error('Usage: node scripts/dist-post.mjs purchasing|sales');
  process.exit(1);
}
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const config = POSTS[post];
fs.writeFileSync(
  path.join(root, 'electron', 'post-config.json'),
  `${JSON.stringify({ post }, null, 2)}\n`,
);
const build = spawnSync(process.execPath, [path.join(root, 'scripts', 'build-post.mjs'), post], {
  cwd: root, stdio: 'inherit',
});
if (build.status !== 0) process.exit(build.status ?? 1);

const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
await builder.build({
  targets: builder.Platform.WINDOWS.createTarget('nsis', builder.Arch.x64),
  config: {
    ...pkg.build,
    appId: config.appId,
    productName: config.productName,
    files: [
      `dist-${post}/**/*`,
      'electron/**/*',
      'package.json',
      'src/lib/phase4.js',
      'src/lib/access.js',
      'src/lib/phase5.js',
      'src/lib/post.js',
      'node_modules/better-sqlite3/**/*',
      'node_modules/bindings/**/*',
      'node_modules/file-uri-to-path/**/*',
    ],
    asarUnpack: ['node_modules/better-sqlite3/**/*'],
    win: { ...pkg.build.win, artifactName: config.artifactName, icon: config.icon },
    nsis: { ...pkg.build.nsis, shortcutName: config.productName, installerIcon: config.icon, uninstallerIcon: config.icon, installerHeaderIcon: config.icon, deleteAppDataOnUninstall: false },
  },
});
console.log(`Installer built for ${config.productName} in release/`);
