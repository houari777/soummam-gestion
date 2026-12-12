import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  MAX_PRODUCT_IMAGE_BYTES, MAX_PRODUCT_IMAGE_SOURCE_BYTES, adminDashboard,
  adminReportRows, applyApprovedPrice, confirmPendingImport,
  inspectProductImageBytes, markDamaged, normalizeProduct, productImageOf,
  purchaseInvoiceTotals, sanitizeProductImage, stockSummary, supplierStatement,
  transferStock, validateAdminProduct, validateProductImageDataUrl,
  validateProductImageFile, validateSupplierPayment,
} from '../src/lib/admin.js';
import {
  buildReceiptVoucher, buildVehicleChange, cashSummary, closeCashSession,
  customerStatement, editOrder, editSalesInvoice, nextDocumentNumber,
  openCashSession, orderFromWhatsAppAnalysis, parseWhatsAppOrder,
  salesInvoiceTotals, transitionOrder, validateOrderAgainstCatalog,
  validatePayment, validateSalesInvoice,
} from '../src/lib/sales.js';
import { applyEvents, collectChanges, emptySyncState } from '../src/lib/sync.js';
import { POSTS } from '../src/lib/post.js';
import { buildBackupPayload, filterBackupData, validateBackupPayload } from '../src/lib/phase4.js';

const require = createRequire(import.meta.url);
const catalog = [
  { id: 'p1', code: 'MILK1', barcode: '6191', nameAr: 'حليب 1 لتر', nameFr: 'Lait 1L', name: 'Lait 1L', category: 'Lait', unit: 'Carton', purchasePrice: 100, approvedPrice: 130, minStock: 5, status: 'active' },
  { id: 'p2', code: 'YOG1', nameAr: 'زبادي', nameFr: 'Yaourt', purchasePrice: 40, approvedPrice: 0, status: 'active' },
  { id: 'p3', code: 'OLD1', nameAr: 'قديم', nameFr: 'Ancien', purchasePrice: 10, approvedPrice: 20, status: 'inactive' },
];
const lots = [
  { id: 'lot-a', code: 'MILK1', name: 'Lait 1L', lot: 'A', expiry: '2027-01-10', receivedAt: '2026-12-02', remaining: 10, unitPrice: 100 },
  { id: 'lot-b', code: 'MILK1', name: 'Lait 1L', lot: 'B', expiry: '2027-02-10', receivedAt: '2026-12-01', remaining: 10, unitPrice: 100 },
];

test('admin catalogue validation, approved price history and dashboard', () => {
  assert.deepEqual(validateAdminProduct({ form: catalog[0], products: [] }), []);
  assert.ok(validateAdminProduct({ form: { ...catalog[0], approvedPrice: 0 }, products: [] }).includes('missing-approved-price'));
  assert.ok(validateAdminProduct({ form: { ...catalog[0], id: 'x' }, products: catalog }).includes('duplicate-code'));
  const priced = applyApprovedPrice({ products: catalog, history: [], productId: 'p1', price: 140, actor: { username: 'owner' }, now: '2026-12-12T00:00:00Z', makeId: () => 'price-1' });
  assert.equal(priced.products[0].approvedPrice, 140);
  assert.equal(priced.history[0].previousPrice, 130);
  const dash = adminDashboard({
    'soummam-nomenclature-v1': catalog,
    'soummam-purchase-invoices-v1': [{ id: 'i1', status: 'Réceptionnée', total: 2000 }],
    'soummam-stock-lots-v1': lots,
    'soummam-stock-movements-v1': [{ id: 'm1', code: 'MILK1', quantity: 7 }],
    'soummam-admin-pending-imports-v1': [{ id: 'r1', kind: 'exchange.report', status: 'confirmed', total: 650 }],
  }, { today: '2026-12-12' });
  assert.equal(dash.purchasesTotal, 2000);
  assert.equal(dash.stock.stockValue, 2000);
  assert.equal(dash.importedSalesTotal, 650);
  assert.equal(dash.topMoving[0].code, 'MILK1');
});

test('purchase totals, supplier statement/payment duplicate, stock transfer/damage/reports', () => {
  assert.deepEqual(purchaseInvoiceTotals({ lines: [{ quantity: 10, price: 100 }], discount: 100, taxRate: 10 }), { subtotal: 1000, discount: 100, tax: 90, total: 990 });
  const statement = supplierStatement({ supplierId: 's1', invoices: [{ supplierId: 's1', status: 'Réceptionnée', total: 1000 }], payments: [{ supplierId: 's1', amount: 400, reference: 'V1' }], returns: [{ supplierId: 's1', total: 100 }] });
  assert.equal(statement.balance, 500);
  assert.ok(validateSupplierPayment({ payment: { supplierId: 's1', amount: 100, reference: 'v1' }, payments: [{ supplierId: 's1', reference: 'V1' }], balance: 500 }).includes('duplicate-payment'));
  const summary = stockSummary({ products: catalog, lots, pendingImports: [{ status: 'pending', kind: 'stock.sale', lines: [{ code: 'MILK1', quantity: 3 }] }], today: '2026-12-12' });
  assert.equal(summary.rows[0].available, 20);
  assert.equal(summary.rows[0].reserved, 3);
  assert.equal(summary.rows[0].free, 17);
  let counter = 0; const makeId = () => `id-${++counter}`;
  const transferred = transferStock({ lots, movements: [], lotId: 'lot-a', quantity: 2, toLocation: 'Zone B', document: 'TR-1', makeId });
  assert.equal(transferred.ok, true);
  assert.equal(transferred.lots.find((l) => l.location === 'Zone B').remaining, 2);
  const damaged = markDamaged({ lots, movements: [], lotId: 'lot-a', quantity: 1, reason: 'Cassé', document: 'AV-1', makeId });
  assert.equal(damaged.lots.find((l) => l.damaged).quarantined, true);
  assert.ok(adminReportRows('estimated-profit', { 'soummam-nomenclature-v1': catalog, 'soummam-stock-lots-v1': lots }).length >= 3);
});

test('sales catalogue prices are locked; unknown/unpriced/inactive rejected', () => {
  assert.equal(validateOrderAgainstCatalog([{ code: 'MILK1', quantity: 2 }], catalog).total, 260);
  assert.equal(validateOrderAgainstCatalog([{ code: 'MILK1', quantity: 1, price: 999 }], catalog).errors[0].error, 'price-not-approved');
  assert.equal(validateOrderAgainstCatalog([{ code: 'NOPE', quantity: 1 }], catalog).errors[0].error, 'unknown-product');
  assert.equal(validateOrderAgainstCatalog([{ code: 'YOG1', quantity: 1 }], catalog).errors[0].error, 'unpriced-product');
  assert.equal(validateOrderAgainstCatalog([{ code: 'OLD1', quantity: 1 }], catalog).errors[0].error, 'inactive-product');
});

test('order states, edit-before-approval, cancellation reason, legal invoice immutability', () => {
  const order = { id: 'o1', number: 'CMD-2026-0001', status: 'draft', lines: [] };
  assert.equal(editOrder(order, { notes: 'x' }).ok, true);
  assert.equal(transitionOrder(order, 'cancelled', {}).error, 'reason-required');
  const confirmed = transitionOrder(order, 'confirmed', { actor: { username: 'seller' } }).order;
  assert.equal(editOrder(confirmed, { notes: 'y' }).error, 'order-locked');
  assert.equal(nextDocumentNumber([{ number: 'FAC-2026-0009' }], 'FAC', '2026-12-12'), 'FAC-2026-0010');
  const validated = validateSalesInvoice({ invoice: { id: 'f1', number: 'FAC-2026-0010', customerId: 'c1', lines: [{ code: 'MILK1', quantity: 2 }], discount: 10, taxRate: 10 }, invoices: [], catalog });
  assert.equal(validated.ok, true);
  assert.deepEqual(salesInvoiceTotals({ lines: validated.lines, discount: 10, taxRate: 10 }), { subtotal: 260, discount: 10, tax: 25, stamp: 0, total: 275 });
  assert.equal(editSalesInvoice({ id: 'f1', status: 'approved' }, { total: 1 }).error, 'invoice-locked');
});

test('receipt voucher, partial/duplicate payments, customer statement', () => {
  const order = { id: 'o1', number: 'CMD-1', customerId: 'c1' };
  const invoice = { id: 'f1', number: 'FAC-1', orderId: 'o1', customerId: 'c1', total: 260 };
  const voucher = buildReceiptVoucher({ order, invoice, receivedBy: 'Client', amount: 100, date: '2026-12-12', vouchers: [] });
  assert.equal(voucher.ok, true);
  assert.equal(voucher.voucher.number, 'REC-2026-0001');
  assert.equal(buildReceiptVoucher({ order, invoice: { ...invoice, orderId: 'other' }, receivedBy: 'x', amount: 1, date: '2026-12-12' }).ok, false);
  const payments = [{ id: 'pay1', invoiceId: 'f1', customerId: 'c1', amount: 100, date: '2026-12-12', method: 'Virement', reference: 'V1' }];
  assert.ok(validatePayment({ payment: { invoiceId: 'f1', amount: 50, date: '2026-12-12', method: 'Virement', reference: 'v1' }, payments, invoice }).includes('duplicate-payment'));
  assert.ok(validatePayment({ payment: { invoiceId: 'f1', amount: 200, date: '2026-12-12', method: 'Espèces' }, payments, invoice }).includes('over-balance'));
  assert.equal(customerStatement({ customerId: 'c1', invoices: [invoice], payments, creditNotes: [], returns: [] }).balance, 160);
});

test('cash open/expense/close reconciliation and vehicle change', () => {
  const opened = openCashSession({ sessions: [], date: '2026-12-12', openingBalance: 1000, makeId: () => 'cash-1' });
  assert.equal(opened.ok, true);
  assert.equal(openCashSession({ sessions: [opened.session], date: '2026-12-12', openingBalance: 0 }).error, 'session-already-open');
  const summary = cashSummary({ session: opened.session, payments: [{ date: '2026-12-12', amount: 500 }], expenses: [{ date: '2026-12-12', amount: 100 }], vouchers: [] });
  assert.equal(summary.theoretical, 1400);
  const closed = closeCashSession({ session: opened.session, countedBalance: 1390, payments: [{ date: '2026-12-12', amount: 500 }], expenses: [{ date: '2026-12-12', amount: 100 }] });
  assert.equal(closed.session.difference, -10);
  const change = buildVehicleChange({ route: { id: 'r1', number: 'TRN-1' }, oldVehicle: { id: 'v1', registration: 'A' }, newVehicle: { id: 'v2', registration: 'B' }, driver: { id: 'd1', name: 'Driver' }, reason: 'Panne', now: '2026-12-12T07:00:00Z', makeId: () => 'vc-1' });
  assert.equal(change.ok, true);
  assert.equal(change.change.oldVehicleLabel, 'A');
  assert.equal(buildVehicleChange({ oldVehicle: { id: 'v1' }, newVehicle: { id: 'v1' }, driver: { id: 'd1' }, reason: 'x' }).ok, false);
});

test('WhatsApp manual analysis: Arabic-Indic digits, unknown/unpriced, confirm all lines', () => {
  const parsed = parseWhatsAppOrder('حليب 1 لتر × ١٠\nProduit inconnu x 2\nYaourt x 3', catalog);
  assert.equal(parsed.lines[0].code, 'MILK1');
  assert.equal(parsed.lines[0].quantity, 10);
  assert.equal(parsed.lines[1].status, 'unknown');
  assert.equal(parsed.lines[2].status, 'unpriced');
  const good = parseWhatsAppOrder('Lait 1L x 2', catalog);
  const analysis = { id: 'wa-1', originalText: 'Lait 1L x 2', lines: good.lines };
  assert.equal(orderFromWhatsAppAnalysis({ analysis, customerId: 'c1', number: 'CMD-1', date: '2026-12-12' }).error, 'lines-not-confirmed');
  analysis.lines[0].confirmed = true;
  const created = orderFromWhatsAppAnalysis({ analysis, customerId: 'c1', number: 'CMD-1', date: '2026-12-12', makeId: () => 'o-wa' });
  assert.equal(created.ok, true);
  assert.equal(created.order.total, 260);
  assert.equal(created.order.source, 'whatsapp-manual');
});

test('joint: catalogue/prices reach sales, sales data never mirrors, no fake/double deduction', () => {
  let counter = 0; const makeId = () => `joint-${++counter}`;
  const adminCollected = collectChanges({
    post: 'purchasing',
    data: { 'soummam-nomenclature-v1': catalog, 'soummam-stock-lots-v1': lots, 'soummam-suppliers-v1': [{ id: 's1' }] },
    state: emptySyncState('admin'), outbox: [], conflicts: [], makeId,
  });
  assert.ok(adminCollected.created.every((e) => ['soummam-nomenclature-v1', 'soummam-stock-lots-v1'].includes(e.collection)));
  const salesApplied = applyEvents({ post: 'sales', data: {}, state: emptySyncState('sales'), conflicts: [], events: adminCollected.created });
  assert.equal(salesApplied.data['soummam-nomenclature-v1'].find((p) => p.code === 'MILK1').approvedPrice, 130);
  assert.equal(salesApplied.data['soummam-suppliers-v1'], undefined);

  const salesCollected = collectChanges({
    post: 'sales',
    data: {
      'soummam-sales-customers-v1': [{ id: 'c1', name: 'Client' }],
      'soummam-sales-orders-v1': [{ id: 'o1', number: 'CMD-1', customerId: 'c1', total: 650, lines: [{ code: 'MILK1', quantity: 5, price: 130 }] }],
      'soummam-sales-invoices-v1': [{ id: 'f1', number: 'FAC-1', orderId: 'o1', customerId: 'c1', total: 650, lines: [{ code: 'MILK1', quantity: 5, price: 130 }] }],
      'soummam-sales-payments-v1': [{ id: 'pay1', invoiceId: 'f1', amount: 650 }],
      'soummam-whatsapp-analyses-v1': [{ id: 'wa1', originalText: 'secret client text' }],
    },
    state: emptySyncState('sales'), outbox: [], conflicts: [], makeId,
  });
  assert.ok(!JSON.stringify(salesCollected.created).includes('secret client text'));
  assert.ok(!salesCollected.created.some((e) => e.collection === 'soummam-sales-customers-v1'));
  const adminApplied = applyEvents({
    post: 'purchasing',
    data: { 'soummam-nomenclature-v1': catalog, 'soummam-stock-lots-v1': lots },
    state: emptySyncState('admin'), conflicts: [], events: salesCollected.created,
  });
  assert.equal(adminApplied.data['soummam-sales-invoices-v1'], undefined);
  assert.equal(adminApplied.data['soummam-stock-lots-v1'].find((l) => l.id === 'lot-a').remaining, 10);
  const pendingSale = adminApplied.data['soummam-admin-pending-imports-v1'].find((i) => i.kind === 'stock.sale');
  const confirmed = confirmPendingImport({ pendingImports: adminApplied.data['soummam-admin-pending-imports-v1'], lots: adminApplied.data['soummam-stock-lots-v1'], movements: [], importId: pendingSale.id, policy: 'FIFO', today: '2026-12-12' });
  assert.equal(confirmed.lots.find((l) => l.id === 'lot-b').remaining, 5); // FIFO: oldest received first
  const replay = applyEvents({ post: 'purchasing', data: { ...adminApplied.data, 'soummam-admin-pending-imports-v1': confirmed.pendingImports, 'soummam-stock-lots-v1': confirmed.lots }, state: adminApplied.state, conflicts: [], events: salesCollected.created });
  assert.equal(replay.data['soummam-stock-lots-v1'].find((l) => l.id === 'lot-b').remaining, 5);
});

test('joint: independent identities/installers and backup identity separation', async () => {
  assert.equal(POSTS.purchasing.productName, 'SOUMMAM GESTION — ADMINISTRATION & STOCK');
  assert.equal(POSTS.sales.productName, 'SOUMMAM GESTION — SALES & DISTRIBUTION');
  assert.equal(POSTS.purchasing.artifactName, 'Soummam-Administration-Setup.${ext}');
  assert.equal(POSTS.sales.artifactName, 'Soummam-Ventes-Setup.${ext}');
  assert.notEqual(POSTS.purchasing.userDataDir, POSTS.sales.userDataDir);
  const { data } = filterBackupData({
    'soummam-nomenclature-v1': JSON.stringify(catalog),
    'soummam-admin-pending-imports-v1': JSON.stringify([{ id: 'pending-1' }]),
    'soummam-whatsapp-analyses-v1': JSON.stringify([{ id: 'wa-1' }]),
    'soummam-backup-log-v1': JSON.stringify([{ id: 'log-1' }]),
  });
  assert.ok(data['soummam-admin-pending-imports-v1']);
  assert.ok(data['soummam-whatsapp-analyses-v1']);
  const payload = await buildBackupPayload(data, { application: POSTS.purchasing.productName });
  assert.equal(payload.application, POSTS.purchasing.productName);
  assert.equal((await validateBackupPayload(payload)).ok, true);
});

test('joint: two independent SQLite files, wrong-post database rejected', () => {
  const { openSqliteStore } = require('../electron/sqlite-store.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soummam-joint-'));
  try {
    const admin = openSqliteStore({ userDataDir: dir, post: 'purchasing' });
    const sales = openSqliteStore({ userDataDir: dir, post: 'sales' });
    assert.ok(fs.existsSync(path.join(dir, 'soummam-purchasing.sqlite')));
    assert.ok(fs.existsSync(path.join(dir, 'soummam-sales.sqlite')));
    admin.writeRawMany([['soummam-nomenclature-v1', JSON.stringify(catalog)], ['soummam-admin-pending-imports-v1', JSON.stringify([{ id: 'pending-1' }])]]);
    sales.writeRawMany([['soummam-sales-orders-v1', JSON.stringify([{ id: 'o1' }])], ['soummam-whatsapp-analyses-v1', JSON.stringify([{ id: 'wa-1', originalText: 'x' }])]]);
    assert.equal(JSON.parse(admin.getRaw('soummam-nomenclature-v1')).find((p) => p.code === 'MILK1').approvedPrice, 130);
    assert.equal(admin.getRaw('soummam-sales-orders-v1'), null);
    assert.equal(sales.getRaw('soummam-admin-pending-imports-v1'), null);
    assert.equal(JSON.parse(sales.getRaw('soummam-whatsapp-analyses-v1'))[0].id, 'wa-1');
    admin.close(); sales.close();
    // Copying the sales DB over the admin filename must be rejected by identity.
    fs.copyFileSync(path.join(dir, 'soummam-sales.sqlite'), path.join(dir, 'soummam-purchasing.sqlite'));
    assert.throws(() => openSqliteStore({ userDataDir: dir, post: 'purchasing' }), /belongs to sales/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// 1x1 local test images (not official product photos).
const PNG_1X1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';
const JPEG_1X1 = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AvwH/2Q==';
const WEBP_1X1 = 'data:image/webp;base64,UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=';

test('product image: valid PNG/JPEG/WebP data URLs accepted with metadata', () => {
  for (const [url, mime] of [[PNG_1X1, 'image/png'], [JPEG_1X1, 'image/jpeg'], [WEBP_1X1, 'image/webp']]) {
    const result = validateProductImageDataUrl(url);
    assert.equal(result.ok, true, mime);
    assert.equal(result.mime, mime);
    assert.equal(result.width, 1);
    assert.equal(result.height, 1);
    assert.ok(result.bytes <= MAX_PRODUCT_IMAGE_BYTES);
  }
  assert.deepEqual(validateProductImageDataUrl(''), { ok: true, empty: true });
  assert.equal(productImageOf({ imageDataUrl: PNG_1X1 }), PNG_1X1);
  assert.equal(productImageOf({}), null);
});

test('product image: SVG/HTML/external/GIF/mismatched/oversized rejected', () => {
  assert.equal(validateProductImageDataUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=').ok, false);
  assert.equal(validateProductImageDataUrl('data:text/html;base64,PGh0bWw+').ok, false);
  assert.equal(validateProductImageDataUrl('https://example.com/product.png').ok, false);
  assert.equal(validateProductImageDataUrl('//example.com/product.png').ok, false);
  assert.equal(validateProductImageDataUrl('data:image/gif;base64,R0lGODlhAQABAAAAACw=').ok, false);
  // Declared PNG but JPEG magic bytes.
  assert.equal(validateProductImageDataUrl(PNG_1X1.replace('image/png', 'image/jpeg')).error, 'product-image-type-mismatch');
  assert.equal(validateProductImageDataUrl(JPEG_1X1.replace('image/jpeg', 'image/png')).error, 'product-image-type-mismatch');
  // Oversized stored image.
  assert.equal(validateProductImageDataUrl(`data:image/png;base64,${'A'.repeat(400000)}`).error, 'product-image-too-large');
  // Non-canonical / whitespace / truncated payloads.
  assert.equal(validateProductImageDataUrl('data:image/png;base64,AAA').ok, false);
  assert.equal(validateProductImageDataUrl(`${PNG_1X1.slice(0, 30)} ${PNG_1X1.slice(30)}`).ok, false);
  assert.equal(productImageOf({ imageDataUrl: 'https://example.com/x.png' }), null);
});

test('product image: dimension limit enforced from container headers', () => {
  // Synthetic WebP VP8X header claiming 513x10 (stored limit is 512).
  const webp = Buffer.alloc(30);
  webp.write('RIFF', 0, 'ascii'); webp.writeUInt32LE(22, 4); webp.write('WEBP', 8, 'ascii');
  webp.write('VP8X', 12, 'ascii'); webp.writeUInt32LE(10, 16);
  webp.writeUIntLE(512, 24, 3); webp.writeUIntLE(9, 27, 3); // width-1, height-1
  const url = `data:image/webp;base64,${webp.toString('base64')}`;
  assert.equal(validateProductImageDataUrl(url).error, 'product-image-dimensions-too-large');
  // The same header is acceptable as a source file before compression.
  assert.equal(inspectProductImageBytes(webp, { expectedMime: 'image/webp', maxBytes: MAX_PRODUCT_IMAGE_SOURCE_BYTES, maxDimension: 4096, maxPixels: 16 * 1024 * 1024 }).ok, true);
});

test('product image: source file meta and raw-byte inspection are strict', () => {
  assert.equal(validateProductImageFile({ name: 'lait.png', type: 'image/png', size: 1000 }).ok, true);
  assert.equal(validateProductImageFile({ name: 'lait.JPG', type: 'image/jpeg', size: 1000 }).ok, true);
  assert.equal(validateProductImageFile({ name: 'lait.webp', type: 'image/webp', size: 1000 }).ok, true);
  assert.equal(validateProductImageFile({ name: 'lait.svg', type: 'image/svg+xml', size: 1000 }).error, 'unsupported-product-image-type');
  assert.equal(validateProductImageFile({ name: 'lait.html', type: 'text/html', size: 1000 }).error, 'unsupported-product-image-type');
  assert.equal(validateProductImageFile({ name: 'lait.png', type: 'image/jpeg', size: 1000 }).error, 'product-image-type-mismatch');
  assert.equal(validateProductImageFile({ name: 'lait.png', type: 'image/png', size: MAX_PRODUCT_IMAGE_SOURCE_BYTES + 1 }).error, 'product-image-too-large');
  const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  assert.equal(inspectProductImageBytes(svg, { expectedMime: 'image/png' }).error, 'unsupported-product-image-type');
  const html = new TextEncoder().encode('<html><script>alert(1)</script></html>');
  assert.equal(inspectProductImageBytes(html).error, 'unsupported-product-image-type');
  const pngBytes = Buffer.from(PNG_1X1.split(',')[1], 'base64');
  assert.equal(inspectProductImageBytes(pngBytes, { expectedMime: 'image/png' }).ok, true);
  // Appended script tail after IEND, and a truncated PNG, are both refused.
  assert.equal(inspectProductImageBytes(Buffer.concat([pngBytes, Buffer.from('<script>')])).ok, false);
  assert.equal(inspectProductImageBytes(pngBytes.subarray(0, 20)).ok, false);
});

test('product image: normalize/sanitize keep valid image, strip invalid/external only', () => {
  const kept = normalizeProduct({ ...catalog[0], imageDataUrl: PNG_1X1 });
  assert.equal(kept.imageDataUrl, PNG_1X1);
  assert.deepEqual(kept.imageMeta, { mime: 'image/png', width: 1, height: 1, bytes: 68 });
  const stripped = normalizeProduct({ ...catalog[0], imageDataUrl: 'data:image/svg+xml;base64,PHN2Zz4=', imageUrl: 'https://example.com/x.png' });
  assert.equal(stripped.imageDataUrl, undefined);
  assert.equal(stripped.imageUrl, undefined);
  assert.equal(stripped.approvedPrice, 130); // rest of the product untouched
  const sanitized = sanitizeProductImage({ id: 'p1', approvedPrice: 130, imageDataUrl: `data:image/png;base64,${'A'.repeat(400000)}` });
  assert.equal(sanitized.imageBlocked, true);
  assert.equal(sanitized.error, 'product-image-too-large');
  assert.equal(sanitized.product.approvedPrice, 130);
  assert.ok(validateAdminProduct({ form: { ...catalog[0], imageDataUrl: 'https://example.com/x.png' }, products: [] }).includes('invalid-product-image'));
  assert.deepEqual(validateAdminProduct({ form: { ...catalog[0], imageDataUrl: PNG_1X1 }, products: [] }), []);
});
