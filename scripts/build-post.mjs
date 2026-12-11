// Build one split program: node scripts/build-post.mjs purchasing|sales
// Output: dist-purchasing/ or dist-sales/ with VITE_SOUMMAM_POST baked in.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const post = process.argv[2];
if (!['purchasing', 'sales'].includes(post)) {
  console.error('Usage: node scripts/build-post.mjs purchasing|sales');
  process.exit(1);
}
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const viteBin = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
const result = spawnSync(process.execPath, [
  viteBin, 'build', '--base=./', '--outDir', `dist-${post}`, '--emptyOutDir',
], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, VITE_SOUMMAM_POST: post },
});
process.exit(result.status ?? 1);
