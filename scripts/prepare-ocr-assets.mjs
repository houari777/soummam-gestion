// Copy the local OCR engine into a build output (Administration only).
//
// The engine files are large binaries (three Tesseract WebAssembly builds,
// Arabic/French trained data, PDF.js), so they are NOT committed to git.
// They come from pinned npm dependencies at build time instead:
//   npm install            (once, needs the network)
//   npm run build:admin    (copies them into dist-purchasing/ocr/)
// The packaged program then runs OCR with no network at all — see
// src/lib/ocr-engine.js, which only ever loads relative local URLs.
//
// For `npm run dev`, run `npm run ocr:assets` once; it copies the same
// files into public/ocr/ (gitignored). build-post.mjs always refreshes the
// Administration copy and always removes any copy from the Sales build, so
// a stray public/ocr can never bloat or leak into the Sales program.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const OCR_ASSET_FILES = [
  ['tesseract.js/dist/tesseract.esm.min.js', 'tesseract.esm.min.js'],
  ['tesseract.js/dist/worker.min.js', 'worker.min.js'],
  // LSTM-only cores; the worker picks relaxed-SIMD, SIMD or plain itself,
  // and a missing variant would be a hard failure on that class of CPU.
  ['tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js', 'core/tesseract-core-relaxedsimd-lstm.wasm.js'],
  ['tesseract.js-core/tesseract-core-simd-lstm.wasm.js', 'core/tesseract-core-simd-lstm.wasm.js'],
  ['tesseract.js-core/tesseract-core-lstm.wasm.js', 'core/tesseract-core-lstm.wasm.js'],
  // 4.0.0_best_int: the LSTM data Tesseract.js itself defaults to.
  ['@tesseract.js-data/ara/4.0.0_best_int/ara.traineddata.gz', 'lang/ara.traineddata.gz'],
  ['@tesseract.js-data/fra/4.0.0_best_int/fra.traineddata.gz', 'lang/fra.traineddata.gz'],
  ['pdfjs-dist/build/pdf.min.mjs', 'pdf/pdf.min.mjs'],
  ['pdfjs-dist/build/pdf.worker.min.mjs', 'pdf/pdf.worker.min.mjs'],
  ['tesseract.js/LICENSE.md', 'LICENSE-tesseract.js.md'],
  ['tesseract.js-core/LICENSE', 'LICENSE-tesseract.js-core'],
  ['pdfjs-dist/LICENSE', 'LICENSE-pdfjs'],
];
export const OCR_ASSET_DIRS = [
  ['pdfjs-dist/standard_fonts', 'pdf/standard_fonts'],
  ['pdfjs-dist/cmaps', 'pdf/cmaps'],
];

export function copyOcrAssets(destination, root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')) {
  const modules = path.join(root, 'node_modules');
  const copied = [];
  fs.rmSync(destination, { recursive: true, force: true });
  for (const [from, to] of OCR_ASSET_FILES) {
    const source = path.join(modules, from);
    if (!fs.existsSync(source)) {
      throw new Error(`OCR asset missing: ${from}. Run npm install first (the engine is a pinned dependency, not a committed binary).`);
    }
    const target = path.join(destination, to);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(source, target);
    copied.push([to, fs.statSync(target).size]);
  }
  for (const [from, to] of OCR_ASSET_DIRS) {
    const source = path.join(modules, from);
    if (!fs.existsSync(source)) throw new Error(`OCR asset directory missing: ${from}. Run npm install first.`);
    fs.cpSync(source, path.join(destination, to), { recursive: true });
    let bytes = 0;
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) walk(path.join(dir, entry.name));
        else bytes += fs.statSync(path.join(dir, entry.name)).size;
      }
    };
    walk(path.join(destination, to));
    copied.push([`${to}/`, bytes]);
  }
  const total = copied.reduce((s, [, bytes]) => s + bytes, 0);
  return { copied, total };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const destination = path.resolve(root, process.argv[2] || 'public/ocr');
  const { copied, total } = copyOcrAssets(destination, root);
  for (const [name, bytes] of copied) console.log(`${(bytes / 1024).toFixed(0).padStart(7)} KiB  ${name}`);
  console.log(`OCR assets: ${(total / 1024 / 1024).toFixed(1)} MiB in ${destination}`);
}
