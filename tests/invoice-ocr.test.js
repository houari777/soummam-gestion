import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  applyPurchasePrices, buildOcrPurchase, compareLinePrice, flattenOcrLines,
  inspectInvoiceFileBytes, matchInvoiceLine, matchInvoiceLines,
  normalizeMatchText, ocrTotalComparison, parseInvoiceOcr, parseOcrDate,
  parseOcrNumber, priceComparisonSummary, validateOcrReview,
} from '../src/lib/invoice-ocr.js';
import { KEY_CAPABILITY, canWriteKey } from '../src/lib/access.js';
import { supplierStatement } from '../src/lib/admin.js';

// Real OCR accuracy lives in scripts/ocr-accuracy.mjs (it runs Tesseract on
// the fictional fixtures); npm test stays fast, offline and deterministic.

const catalog = [
  { id: 'p1', code: 'LAIT-01', barcode: '6194001000011', nameAr: 'حليب كامل 1 لتر', nameFr: 'Lait entier 1L', name: 'Lait entier 1L', unit: 'Carton', approvedPrice: 1400, referencePrice: 1400, purchasePrice: 1200, lastPrice: 1200 },
  { id: 'p2', code: 'YAOU-02', nameAr: 'زبادي طبيعي 125غ', nameFr: 'Yogourt nature 125g', name: 'Yogourt nature 125g', unit: 'Carton', approvedPrice: 980, referencePrice: 980, purchasePrice: 900, lastPrice: 900 },
  { id: 'p3', code: 'FROM-03', nameAr: 'جبن طري 200غ', nameFr: 'Fromage frais 200g', name: 'Fromage frais 200g', unit: 'Carton', approvedPrice: 2700, referencePrice: 2700, purchasePrice: 2400, lastPrice: 2400 },
];
const suppliers = [{ id: 's1', name: 'مورد وهمي' }];
const form = { number: 'FA-2026-104', date: '2026-12-12', supplierId: 's1', discount: '0', taxRate: '0', paidAmount: '0' };
const goodLines = [
  { productCode: 'LAIT-01', code: 'LAIT-01', description: 'Lait entier 1L', quantity: 40, price: 1250, amount: 50000, expiry: '2027-01-05', confidence: 91, flags: [] },
  { productCode: 'YAOU-02', code: 'YAOU-02', description: 'Yogourt nature 125g', quantity: 25, price: 864, amount: 21600, expiry: '2026-12-28', confidence: 90, flags: [] },
];

test('printed numbers: groups, commas, dots and Arabic digits', () => {
  assert.equal(parseOcrNumber('10 000'), 10000);
  assert.equal(parseOcrNumber('10.000,00'), 10000);
  assert.equal(parseOcrNumber('1 250,50'), 1250.5);
  assert.equal(parseOcrNumber('850,50'), 850.5);
  assert.equal(parseOcrNumber('1250.50'), 1250.5);
  assert.equal(parseOcrNumber('12,5'), 12.5);
  assert.equal(parseOcrNumber('١٢٥٠'), 1250);
  assert.equal(parseOcrNumber('۱۰٬۰۰۰'), 10000);
  assert.equal(parseOcrNumber('10.000'), 10000);
  assert.equal(parseOcrNumber('abc'), null);
  assert.equal(parseOcrNumber(''), null);
});

test('dates in the shapes Algerian invoices print', () => {
  assert.equal(parseOcrDate('12/12/2026'), '2026-12-12');
  assert.equal(parseOcrDate('5-1-2027'), '2027-01-05');
  assert.equal(parseOcrDate('05.01.2027'), '2027-01-05');
  assert.equal(parseOcrDate('2026-12-12'), '2026-12-12');
  assert.equal(parseOcrDate('١٢/١٢/٢٠٢٦'), '2026-12-12');
  assert.equal(parseOcrDate('31/02/2026'), null);
  assert.equal(parseOcrDate('pas de date'), null);
});

test('a French invoice text becomes number, date, lines and total', () => {
  const parsed = parseInvoiceOcr([
    'SARL LAITERIE FICTIVE',
    'FACTURE N° FF-2026-087',
    'Date : 10/12/2026',
    'Code Désignation Qté Prix unit. Montant',
    'LAIT-01 Lait entier 1L 32 1.240,00 39.680,00',
    'YAOU-02 Yogourt nature 125g 30 850,50 25.515,00',
    'Total TTC : 65.195,00 DA',
  ].join('\n'));
  assert.equal(parsed.number, 'FF-2026-087');
  assert.equal(parsed.date, '2026-12-10');
  assert.equal(parsed.total, 65195);
  assert.equal(parsed.supplierHint, 'SARL LAITERIE FICTIVE');
  assert.equal(parsed.lines.length, 2);
  assert.deepEqual(
    parsed.lines.map((l) => [l.code, l.quantity, l.price, l.amount]),
    [['LAIT-01', 32, 1240, 39680], ['YAOU-02', 30, 850.5, 25515]],
  );
});

test('an Arabic row read in visual order keeps quantity and price apart', () => {
  // What Tesseract really returned for the Arabic fixture: expiry, amount,
  // price, quantity, name, code. 40 x 1250 must not become 1250 x 40.
  const parsed = parseInvoiceOcr([
    'مؤسسة الألبان الوهمية',
    'FA-2026-104 رقم: بيع فاتورة',
    '12/12/2026 التاريخ:',
    '05/01/2027 50 000,00 1 250,00 40 لتر 1 كامل حليب LAIT-01',
    'المجموع الإجمالي: 50.000,00 دج',
  ].join('\n'));
  assert.equal(parsed.number, 'FA-2026-104');
  assert.equal(parsed.date, '2026-12-12');
  assert.equal(parsed.lines.length, 1);
  assert.equal(parsed.lines[0].quantity, 40);
  assert.equal(parsed.lines[0].price, 1250);
  assert.equal(parsed.lines[0].expiry, '2027-01-05');
});

test('phone, client and header lines never become articles', () => {
  const parsed = parseInvoiceOcr([
    'Dépôt régional fictif - Tél. 0550 123 456',
    'Client : Dépôt 3 secteur 12',
    'Réf. Article Colis P.U. HT Montant DLC',
    'LAIT-01 Lait entier 1L 120 1 235,00 148 200,00 04/01/2027',
    'Net à payer : 148 200,00 DA',
  ].join('\n'));
  assert.equal(parsed.lines.length, 1);
  assert.equal(parsed.total, 148200);
});

test('a line whose amount does not multiply out is flagged, not hidden', () => {
  const parsed = parseInvoiceOcr('LAIT-01 Lait entier 1L 10 1.000,00 99.999,00');
  assert.equal(parsed.lines.length, 1);
  assert.ok(parsed.lines[0].flags.includes('amount-mismatch'));
});

test('word positions decide thousands groups and merge a tilted row', () => {
  const word = (text, x0, y0 = 100) => ({ text, confidence: 92, bbox: { x0, x1: x0 + text.length * 14, y0, y1: y0 + 28 } });
  const data = { blocks: [{ paragraphs: [{ lines: [
    // Quantity 100 in front of a 500,00 price: a wide column gap keeps
    // them apart, while "50 000,00" is printed tight.
    { confidence: 92, words: [word('LAIT-01', 100), word('Lait', 300), word('100', 800), word('500,00', 1000), word('50', 1250), word('000,00', 1290)] },
    // One tilted row returned as two side-by-side fragments.
    // Coordinates as Tesseract really returned them for the tilted fixture.
    { confidence: 90, words: [word('16', 954, 767), word('2', 1100, 763), word('390,00', 1130, 760), word('38', 1360, 756), word('240,00', 1410, 752)] },
    { confidence: 90, words: [word('FROM-03', 104, 788), word('Fromage', 324, 785), word('frais', 471, 779)] },
  ] }] }] };
  const lines = flattenOcrLines(data);
  assert.equal(lines.length, 2);
  const parsed = parseInvoiceOcr(data);
  assert.deepEqual(parsed.lines.map((l) => [l.code, l.quantity, l.price]),
    [['LAIT-01', 100, 500], ['FROM-03', 16, 2390]]);
});

test('matching by code, folded code, barcode and both names', () => {
  assert.equal(normalizeMatchText('حَلِيبٌ كامل'), 'حليب كامل');
  assert.equal(normalizeMatchText('قشدة طازجة'), normalizeMatchText('قشده طازجه'));
  assert.equal(normalizeMatchText('Crème fraîche'), 'creme fraiche');
  assert.equal(matchInvoiceLine({ code: 'LAIT-01', description: 'x' }, catalog).via, 'code');
  // A phone photo really did read LAIT-O1 with a letter O.
  assert.equal(matchInvoiceLine({ code: 'LAIT-O1', description: 'Lait entier' }, catalog).product.code, 'LAIT-01');
  assert.equal(matchInvoiceLine({ barcode: '6194001000011', description: '' }, catalog).via, 'barcode');
  assert.equal(matchInvoiceLine({ code: '', description: 'حليب كامل لتر' }, catalog).product.code, 'LAIT-01');
  assert.equal(matchInvoiceLine({ code: '', description: 'Fromage frais 200g' }, catalog).product.code, 'FROM-03');
  // An unknown supplier code stays unknown, with only a suggestion.
  const unknown = matchInvoiceLine({ code: 'MANG-99', description: 'عصير مانجو لتر' }, catalog);
  assert.equal(unknown.product, null);
  assert.ok(unknown.suggestion);
  const [line] = matchInvoiceLines([{ code: 'MANG-99', description: 'Jus de mangue' }], catalog);
  assert.equal(line.productCode, '');
});

test('price comparison: rise, fall, unchanged, weak margin and loss', () => {
  const rise = compareLinePrice({ price: 1250 }, catalog[0]); // 1200 -> 1250
  assert.equal(rise.direction, 'up');
  assert.equal(rise.difference, 50);
  assert.equal(rise.percent, 4.17);
  assert.equal(rise.alert, true); // beyond the 2% threshold
  const small = compareLinePrice({ price: 1212 }, catalog[0]);
  assert.equal(small.direction, 'up');
  assert.equal(small.alert, false);
  const fall = compareLinePrice({ price: 864 }, catalog[1]); // 900 -> 864
  assert.equal(fall.direction, 'down');
  assert.equal(fall.percent, -4);
  assert.equal(compareLinePrice({ price: 2400 }, catalog[2]).direction, 'same');
  assert.equal(compareLinePrice({ price: 100 }, { code: 'X', purchasePrice: 0, approvedPrice: 150 }).direction, 'new');
  // Sale price 1400: buying at 1350 leaves 3.57% margin, at 1450 a loss.
  assert.equal(compareLinePrice({ price: 1350 }, catalog[0]).marginWarning, 'weak');
  assert.equal(compareLinePrice({ price: 1450 }, catalog[0]).marginWarning, 'loss');
  assert.equal(compareLinePrice({ price: 1250 }, catalog[0]).marginWarning, null);
  const summary = priceComparisonSummary([
    { productCode: 'LAIT-01', price: 1350 },
    { productCode: 'YAOU-02', price: 864 },
    { productCode: 'FROM-03', price: 2400 },
    { productCode: '', price: 100 },
  ], catalog);
  assert.deepEqual([summary.up, summary.down, summary.same], [1, 1, 1]);
  assert.equal(summary.marginWarnings.length, 1);
  assert.equal(summary.marginWarnings[0].code, 'LAIT-01');
});

test('updating purchase prices appends history and never touches sale prices', () => {
  const history = [{ id: 'old', code: 'LAIT-01', previousPrice: 1300, newPrice: 1400, reason: 'catalogue', at: '2026-11-01T00:00:00Z' }];
  const result = applyPurchasePrices({
    products: catalog, history,
    lines: [{ productCode: 'LAIT-01', price: 1250 }, { productCode: 'FROM-03', price: 2400 }],
    invoiceNumber: 'FA-2026-104', actor: { username: 'houari' }, now: '2026-12-17T10:00:00Z',
  });
  const lait = result.products.find((p) => p.code === 'LAIT-01');
  assert.equal(lait.purchasePrice, 1250);
  assert.equal(lait.lastPrice, 1250);
  assert.equal(lait.approvedPrice, 1400); // management's decision, untouched
  assert.equal(result.history.length, 2); // unchanged FROM-03 adds nothing
  assert.equal(result.history[0].kind, 'purchase');
  assert.equal(result.history[0].previousPrice, 1200);
  assert.equal(result.history[0].invoiceNumber, 'FA-2026-104');
  assert.equal(result.history[1].id, 'old'); // the old entry survives as it was
});

test('the review gate refuses unknown lines, bad values and duplicates', () => {
  const unknown = validateOcrReview({
    form, products: catalog, invoices: [], today: '2026-12-17',
    lines: [...goodLines, { productCode: '', description: 'Jus de mangue', quantity: 10, price: 1800 }],
  });
  assert.ok(unknown.some((e) => e.startsWith('line-unknown')));
  assert.ok(validateOcrReview({
    form, products: catalog, invoices: [], today: '2026-12-17',
    lines: [{ ...goodLines[0], quantity: 0 }],
  }).some((e) => e.startsWith('line-invalid-quantity')));
  assert.ok(validateOcrReview({
    form, products: catalog, today: '2026-12-17', lines: goodLines,
    invoices: [{ id: 'i0', number: 'fa-2026-104', supplierId: 's1' }],
  }).includes('duplicate-number'));
  // The same number from another supplier is a different invoice.
  assert.equal(validateOcrReview({
    form, products: catalog, today: '2026-12-17', lines: goodLines,
    invoices: [{ id: 'i0', number: 'FA-2026-104', supplierId: 'other' }],
  }).length, 0);
});

test('a draft changes neither stock nor prices; receiving posts everything once', () => {
  const scan = { dataUrl: 'data:image/jpeg;base64,AAAA', sha256: 'a'.repeat(64), originalSha256: 'b'.repeat(64), originalName: 'facture.jpg', sourceKind: 'image', width: 1200, height: 1500, bytes: 210000 };
  const draft = buildOcrPurchase({
    form, lines: goodLines, products: catalog, suppliers, invoices: [],
    mode: 'draft', scan, readTotal: 71600, today: '2026-12-17', actor: { username: 'houari' },
  });
  assert.equal(draft.ok, true);
  assert.equal(draft.invoice.status, 'Brouillon');
  assert.equal(draft.lots.length, 0);
  assert.equal(draft.movement, null);
  assert.equal(draft.priceChanges.length, 0);
  assert.equal(draft.products[0].purchasePrice, 1200);
  assert.equal(draft.image.invoiceId, draft.invoice.id);
  assert.equal(draft.image.sha256, 'a'.repeat(64));

  const received = buildOcrPurchase({
    form: { ...form, paidAmount: '20000' }, lines: goodLines, products: catalog,
    suppliers, invoices: [], mode: 'receive', scan, readTotal: 71600,
    priceHistory: [], today: '2026-12-17', actor: { username: 'houari' },
    now: '2026-12-17T10:00:00Z',
  });
  assert.equal(received.ok, true);
  assert.equal(received.invoice.status, 'Réceptionnée');
  assert.equal(received.invoice.controlNote, 'ocr-review');
  assert.equal(received.invoice.total, 71600);
  assert.equal(received.lots.length, 2);
  assert.equal(received.lots[0].remaining, 40);
  assert.equal(received.lots[0].expiry, '2027-01-05');
  assert.equal(received.movement.type, 'ENTREE_ACHAT');
  assert.equal(received.movement.allocations.length, 2);
  assert.equal(received.priceChanges.length, 2);
  assert.equal(received.products.find((p) => p.code === 'LAIT-01').purchasePrice, 1250);
  assert.equal(received.products.find((p) => p.code === 'LAIT-01').approvedPrice, 1400);
  // The supplier balance moves through the ordinary statement rules.
  const statement = supplierStatement({
    supplierId: 's1', invoices: [received.invoice], payments: [received.payment], returns: [],
  });
  assert.equal(statement.balance, 51600);
  assert.equal(received.comparison.matches, true);
});

test('receiving refuses an expired lot, overpayment and a duplicate', () => {
  const base = { form, products: catalog, suppliers, invoices: [], mode: 'receive', today: '2026-12-17' };
  assert.equal(buildOcrPurchase({ ...base, lines: [{ ...goodLines[0], expiry: '2026-12-16' }] }).errors[0], 'lot-already-expired');
  assert.equal(buildOcrPurchase({ ...base, form: { ...form, paidAmount: '999999' }, lines: goodLines }).errors[0], 'payment-over-total');
  assert.ok(buildOcrPurchase({
    ...base, lines: goodLines, invoices: [{ id: 'i0', number: 'FA-2026-104', supplierId: 's1' }],
  }).errors.includes('duplicate-number'));
});

test('lines total versus the printed total', () => {
  assert.equal(ocrTotalComparison(goodLines, 71600).matches, true);
  const off = ocrTotalComparison(goodLines, 70000);
  assert.equal(off.matches, false);
  assert.equal(off.difference, 1600);
  assert.equal(ocrTotalComparison(goodLines, null).matches, null);
});

test('file bytes decide the type, never the name', () => {
  const png = fs.readFileSync(new URL('fixtures-ocr/invoice-french.png', import.meta.url));
  const jpg = fs.readFileSync(new URL('fixtures-ocr/invoice-tilted-noisy.jpg', import.meta.url));
  assert.equal(inspectInvoiceFileBytes(new Uint8Array(png)).mime, 'image/png');
  assert.equal(inspectInvoiceFileBytes(new Uint8Array(jpg)).mime, 'image/jpeg');
  assert.equal(inspectInvoiceFileBytes(new TextEncoder().encode('%PDF-1.7\nreste du fichier')).kind, 'pdf');
  assert.equal(inspectInvoiceFileBytes(new TextEncoder().encode('%PDF-xyz')).ok, false);
  // A renamed script, an SVG and a truncated PNG all refuse.
  assert.equal(inspectInvoiceFileBytes(new TextEncoder().encode('<script>alert(1)</script>')).error, 'unsupported-type');
  assert.equal(inspectInvoiceFileBytes(new TextEncoder().encode('<svg onload="x()"></svg>')).ok, false);
  assert.equal(inspectInvoiceFileBytes(new Uint8Array(png.subarray(0, 60))).ok, false);
  assert.equal(inspectInvoiceFileBytes(new Uint8Array(0)).error, 'empty-file');
  assert.equal(inspectInvoiceFileBytes(new Uint8Array(16 * 1024 * 1024)).error, 'file-too-large');
});

test('scans need the purchases capability and the engine stays local', () => {
  assert.equal(KEY_CAPABILITY['soummam-invoice-images-v1'], 'purchases.write');
  assert.equal(canWriteKey('viewer', 'soummam-invoice-images-v1'), false);
  assert.equal(canWriteKey('sales', 'soummam-invoice-images-v1'), false);
  assert.equal(canWriteKey('purchases', 'soummam-invoice-images-v1'), true);
  const engine = fs.readFileSync(new URL('../src/lib/ocr-engine.js', import.meta.url), 'utf8');
  assert.ok(!/https?:\/\//.test(engine), 'the OCR engine must not reference any network URL');
  for (const option of ['workerPath', 'corePath', 'langPath', 'workerSrc']) {
    assert.ok(engine.includes(option), `${option} must point at the local copy`);
  }
  const build = fs.readFileSync(new URL('../scripts/build-post.mjs', import.meta.url), 'utf8');
  assert.ok(build.includes("post === 'purchasing'"));
  assert.ok(build.includes('rmSync(ocrDir'), 'the Sales build must never carry the engine');
  const store = fs.readFileSync(new URL('../electron/sqlite-store.js', import.meta.url), 'utf8');
  assert.ok(store.includes("'soummam-invoice-images-v1': 'invoice_images'"));
});

test('the scan lands in its own SQLite table and survives a reopen', async () => {
  const { openSqliteStore } = await import('../electron/sqlite-store.js');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soummam-ocr-sqlite-'));
  const store = openSqliteStore({ userDataDir: dir, post: 'purchasing' });
  const tables = store.db.prepare("SELECT name FROM sqlite_master WHERE type='table'")
    .all().map((row) => row.name);
  assert.ok(tables.includes('invoice_images'));
  store.writeRawMany([['soummam-invoice-images-v1', JSON.stringify([
    { id: 'i1-scan', invoiceId: 'i1', invoiceNumber: 'FA-2026-104', dataUrl: 'data:image/jpeg;base64,AAAA', sha256: 'a'.repeat(64), bytes: 210000 },
  ])]]);
  store.close?.();
  const reopened = openSqliteStore({ userDataDir: dir, post: 'purchasing' });
  const rows = JSON.parse(reopened.getRaw('soummam-invoice-images-v1'));
  assert.equal(rows[0].invoiceNumber, 'FA-2026-104');
  assert.equal(rows[0].sha256, 'a'.repeat(64));
  reopened.close?.();
  fs.rmSync(dir, { recursive: true, force: true });
});
