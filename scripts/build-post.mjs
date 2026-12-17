// Build one split program: node scripts/build-post.mjs purchasing|sales
// Output: dist-purchasing/ or dist-sales/ with VITE_SOUMMAM_POST baked in.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { copyOcrAssets } from './prepare-ocr-assets.mjs';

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
if ((result.status ?? 1) !== 0) process.exit(result.status ?? 1);

// Invoice OCR belongs to Administration only. Its engine (Tesseract.js,
// Arabic/French data, PDF.js) is copied from the pinned npm dependencies
// into dist-purchasing/ocr/ so the packaged program needs no network; the
// Sales build never carries it, even if a developer left public/ocr around
// for `npm run dev`.
const ocrDir = path.join(root, `dist-${post}`, 'ocr');
if (post === 'purchasing') {
  const { total } = copyOcrAssets(ocrDir, root);
  console.log(`OCR engine copied locally: ${(total / 1024 / 1024).toFixed(1)} MiB in dist-purchasing/ocr/`);
} else {
  fs.rmSync(ocrDir, { recursive: true, force: true });
}
process.exit(0);
