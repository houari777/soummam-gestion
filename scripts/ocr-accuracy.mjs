// Measure real OCR accuracy on the fictional printed invoices.
//
//   node scripts/ocr-accuracy.mjs [--json]
//
// This runs the actual Tesseract.js engine (Arabic + French, PSM 4 — the
// same settings as src/lib/ocr-engine.js) on tests/fixtures-ocr/, parses
// with the shipped parser, matches against the fictional catalogue and
// compares everything with expected.json. It is deliberately NOT part of
// npm test: OCR takes seconds per page and unit tests must stay fast.
//
// The language files are the exact pinned files the Administration build
// bundles (their SHA-256 is printed), assembled into a temp folder because
// Tesseract wants both languages in one directory. No network is used.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createWorker } from 'tesseract.js';
import { matchInvoiceLines, parseInvoiceOcr } from '../src/lib/invoice-ocr.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = path.join(root, 'tests', 'fixtures-ocr');
const expected = JSON.parse(fs.readFileSync(path.join(fixtures, 'expected.json'), 'utf8'));

const langDir = fs.mkdtempSync(path.join(os.tmpdir(), 'soummam-ocr-lang-'));
const hashes = {};
for (const lang of ['ara', 'fra']) {
  const source = path.join(root, 'node_modules', '@tesseract.js-data', lang, '4.0.0_best_int', `${lang}.traineddata.gz`);
  fs.copyFileSync(source, path.join(langDir, `${lang}.traineddata.gz`));
  hashes[lang] = crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex').slice(0, 16);
}

const worker = await createWorker(['ara', 'fra'], 1, {
  langPath: langDir, cacheMethod: 'none', gzip: true,
});
await worker.setParameters({ tessedit_pageseg_mode: '4', preserve_interword_spaces: '1' });

const results = [];
for (const invoice of expected.invoices) {
  const started = Date.now();
  const { data } = await worker.recognize(
    path.join(fixtures, invoice.file), {}, { text: true, blocks: true },
  );
  const seconds = Math.round((Date.now() - started) / 100) / 10;
  const parsed = parseInvoiceOcr(data);
  const lines = matchInvoiceLines(parsed.lines, expected.catalog);
  const used = new Set();
  const detail = invoice.lines.map((want) => {
    // A line counts as read correctly when some parsed line carries its
    // exact quantity and price; matching is judged separately.
    const index = lines.findIndex((l, i) => !used.has(i)
      && Number(l.quantity) === want.quantity && Number(l.price) === want.price);
    if (index >= 0) used.add(index);
    const got = index >= 0 ? lines[index] : null;
    return {
      code: want.code,
      known: want.known,
      read: Boolean(got),
      matched: got ? (want.known ? got.productCode === want.code : got.productCode === '') : false,
      productCode: got?.productCode || '',
      confidence: got?.confidence ?? null,
      description: got?.description || '',
    };
  });
  results.push({
    file: invoice.file,
    kind: invoice.kind,
    seconds,
    linesRead: detail.filter((d) => d.read).length,
    linesTotal: invoice.lines.length,
    extraLines: Math.max(0, lines.length - used.size),
    knownMatched: detail.filter((d) => d.known && d.matched).length,
    knownTotal: detail.filter((d) => d.known).length,
    unknownKeptUnknown: detail.filter((d) => !d.known).every((d) => d.matched),
    number: parsed.number === invoice.number,
    date: parsed.date === invoice.date,
    total: parsed.total === invoice.total,
    parsed: { number: parsed.number, date: parsed.date, total: parsed.total },
    detail,
  });
}
await worker.terminate();
fs.rmSync(langDir, { recursive: true, force: true });

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ languageSha256: hashes, results }, null, 2));
} else {
  console.log(`Tesseract.js, ara+fra 4.0.0_best_int (ara ${hashes.ara}…, fra ${hashes.fra}…), PSM 4, local files only\n`);
  console.log('| Invoice | Lines qty+price | Known matched | Unknown kept unknown | Number | Date | Total | Time |');
  console.log('|---|---|---|---|---|---|---|---|');
  const yes = (v) => (v ? 'yes' : 'NO');
  for (const r of results) {
    console.log(`| ${r.file} | ${r.linesRead}/${r.linesTotal}${r.extraLines ? ` (+${r.extraLines} extra)` : ''} | ${r.knownMatched}/${r.knownTotal} | ${yes(r.unknownKeptUnknown)} | ${yes(r.number)} | ${yes(r.date)} | ${yes(r.total)} | ${r.seconds}s |`);
  }
  console.log('\nImperfections, line by line:');
  for (const r of results) {
    for (const d of r.detail) {
      if (!d.read) console.log(`- ${r.file} ${d.code}: quantity/price NOT read correctly`);
      else if (d.known && !d.matched) console.log(`- ${r.file} ${d.code}: numbers right, product not matched (read as "${d.description}", confidence ${d.confidence}%) — the reviewer picks it by hand`);
      else if (!d.known && !d.matched) console.log(`- ${r.file} ${d.code}: unknown product wrongly matched to ${d.productCode}`);
    }
    if (!r.number || !r.date || !r.total) console.log(`- ${r.file}: header read as ${JSON.stringify(r.parsed)}`);
  }
}
