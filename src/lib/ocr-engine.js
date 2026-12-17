// Local OCR engine loader (browser/Electron only).
//
// Nothing here touches the network. The engine files live next to the built
// index.html in ocr/ (scripts/prepare-ocr-assets.mjs copies them from the
// pinned npm dependencies during the Administration build), and every URL
// below is resolved relative to the document. That is what makes the same
// build work from a dev server, from --base=./ static files, and from
// file:// inside the packaged Electron program, where fetch and direct
// workers on local files are allowed but a CDN would be a hard failure on a
// depot computer with no internet.
//
// The scan never leaves the device: decoding, PDF rendering, OCR and the
// stored JPEG all happen in this renderer and its local workers.

import { MAX_STORED_SCAN_BYTES, MAX_STORED_SCAN_DIMENSION } from './invoice-ocr.js';

export function ocrAssetBase() {
  return new URL('ocr/', document.baseURI).href;
}

async function importLocal(url) {
  try {
    return await import(/* @vite-ignore */ url);
  } catch (error) {
    const wrapped = new Error(`OCR engine file could not be loaded: ${url}`);
    wrapped.code = 'engine-unavailable';
    wrapped.cause = error;
    throw wrapped;
  }
}

export async function sha256Bytes(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function makeCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

/**
 * Decode a JPG/PNG into a canvas sized for OCR. Small phone photos are
 * upscaled (Tesseract reads ~300 dpi text far better than screen-sized
 * text) and very large scans are capped so recognition stays in seconds.
 * No binarisation of our own: Tesseract's is better tuned than a threshold
 * picked here, and it keeps faint print a hard threshold would erase.
 */
export async function decodeInvoiceImage(bytes, mime) {
  const blob = new Blob([bytes], { type: mime });
  let bitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch {
    const error = new Error('Image could not be decoded');
    error.code = 'unreadable-image';
    throw error;
  }
  const longest = Math.max(bitmap.width, bitmap.height);
  const scale = longest < 1800 ? Math.min(2.2, 2200 / longest)
    : longest > 3600 ? 3600 / longest : 1;
  const canvas = makeCanvas(bitmap.width * scale, bitmap.height * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  return canvas;
}

/**
 * Render the first page of a PDF locally with PDF.js. Only the first page
 * is read; the caller tells the user plainly when the file has more, so a
 * two-page invoice is never silently half-imported.
 */
export async function renderPdfFirstPage(bytes) {
  const base = ocrAssetBase();
  const pdfjs = await importLocal(`${base}pdf/pdf.min.mjs`);
  pdfjs.GlobalWorkerOptions.workerSrc = `${base}pdf/pdf.worker.min.mjs`;
  let document_;
  try {
    document_ = await pdfjs.getDocument({
      data: bytes.slice(),
      cMapUrl: `${base}pdf/cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${base}pdf/standard_fonts/`,
      isEvalSupported: false,
    }).promise;
  } catch (cause) {
    const error = new Error('PDF could not be opened');
    error.code = cause?.name === 'PasswordException' ? 'pdf-protected' : 'invalid-pdf';
    error.cause = cause;
    throw error;
  }
  const pageCount = document_.numPages;
  const page = await document_.getPage(1);
  const natural = page.getViewport({ scale: 1 });
  const scale = Math.min(4, 2300 / Math.max(1, natural.width));
  const viewport = page.getViewport({ scale });
  const canvas = makeCanvas(viewport.width, viewport.height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport }).promise;
  await document_.destroy().catch(() => {});
  return { canvas, pageCount };
}

let workerPromise = null;

async function getWorker(onProgress) {
  if (!workerPromise) {
    workerPromise = (async () => {
      const base = ocrAssetBase();
      const module = await importLocal(`${base}tesseract.esm.min.js`);
      const Tesseract = module.default || module;
      const worker = await Tesseract.createWorker(['ara', 'fra'], 1, {
        workerPath: `${base}worker.min.js`,
        corePath: `${base}core`,
        langPath: `${base}lang`,
        gzip: true,
        // Local files are already on disk; an IndexedDB cache would only
        // risk serving stale language data after an update.
        cacheMethod: 'none',
        workerBlobURL: false,
        logger: (message) => onProgress?.(message.status, message.progress),
      });
      // PSM 4 (a column of text of variable sizes) keeps table rows whole
      // where the automatic mode splits an invoice into column blocks;
      // measured on the fictional fixtures in tests/fixtures-ocr/.
      await worker.setParameters({
        tessedit_pageseg_mode: '4',
        preserve_interword_spaces: '1',
      });
      return worker;
    })().catch((error) => {
      workerPromise = null;
      if (!error.code) error.code = 'engine-unavailable';
      throw error;
    });
  }
  return workerPromise;
}

/** OCR one canvas. Returns Tesseract's { text, blocks, confidence }. */
export async function recognizeInvoice(canvas, { onProgress } = {}) {
  const worker = await getWorker(onProgress);
  const { data } = await worker.recognize(canvas, {}, { text: true, blocks: true });
  return data;
}

/**
 * The copy kept with the invoice: JPEG, longest side capped, quality
 * stepped down until it fits the byte budget. A depot receiving daily
 * would otherwise grow its SQLite database (and every backup) by megabytes
 * per invoice; at this size the scan stays perfectly readable on screen.
 */
export async function prepareStoredScan(canvas, { originalBytes, originalName, sourceKind }) {
  const longest = Math.max(canvas.width, canvas.height);
  const scale = Math.min(1, MAX_STORED_SCAN_DIMENSION / longest);
  const out = makeCanvas(canvas.width * scale, canvas.height * scale);
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(canvas, 0, 0, out.width, out.height);
  let dataUrl = '';
  let bytes = null;
  for (const quality of [0.85, 0.78, 0.7, 0.62, 0.55, 0.45]) {
    dataUrl = out.toDataURL('image/jpeg', quality);
    const binary = atob(dataUrl.split(',')[1]);
    bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
    if (bytes.length <= MAX_STORED_SCAN_BYTES) break;
  }
  return {
    dataUrl,
    sha256: await sha256Bytes(bytes),
    originalSha256: originalBytes ? await sha256Bytes(originalBytes) : null,
    originalName: originalName || '',
    sourceKind,
    width: out.width,
    height: out.height,
    bytes: bytes.length,
  };
}
