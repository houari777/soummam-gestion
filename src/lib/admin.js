// Administration & Stock domain rules (pure, node:test covered).
import { allocateLots } from './phase1.js';
import { isCancelled } from './phase3.js';
import { addDays, newId, roundMoney, todayAlgiers } from './phase5.js';

export const ADMIN_SETTINGS_KEY = 'soummam-admin-settings-v1';
export const PRICE_HISTORY_KEY = 'soummam-price-history-v1';
export const SUPPLIER_PAYMENTS_KEY = 'soummam-supplier-payments-v1';
export const PENDING_IMPORTS_KEY = 'soummam-admin-pending-imports-v1';
export const EXCHANGE_LOG_KEY = 'soummam-exchange-log-v1';
export const BACKUP_LOG_KEY = 'soummam-backup-log-v1';
export const DEFAULT_ADMIN_SETTINGS = { allocationPolicy: 'FEFO', expiryAlertDays: 30 };

// --- Local product images (Administration-owned, optional) ----------------
// A product photo is a local file the administration manager imports; there
// are no bundled/official product images and no external URLs. Only a
// re-encoded, size/dimension-limited PNG/JPEG/WebP data URL is stored on the
// product record (`imageDataUrl` + derived `imageMeta`) and exchanged to
// Sales. SVG/HTML/GIF/external links are rejected, and any invalid or
// oversized image is stripped without dropping the rest of the product.
export const PRODUCT_IMAGE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
export const MAX_PRODUCT_IMAGE_SOURCE_BYTES = 2 * 1024 * 1024;
export const MAX_PRODUCT_IMAGE_SOURCE_DIMENSION = 4096;
export const MAX_PRODUCT_IMAGE_SOURCE_PIXELS = 16 * 1024 * 1024;
export const MAX_PRODUCT_IMAGE_BYTES = 256 * 1024;
export const MAX_PRODUCT_IMAGE_DIMENSION = 512;
export const MAX_PRODUCT_IMAGE_DATA_URL_LENGTH = Math.ceil(MAX_PRODUCT_IMAGE_BYTES / 3) * 4 + 32;
const PRODUCT_IMAGE_EXTENSIONS = { 'image/png': ['png'], 'image/jpeg': ['jpg', 'jpeg'], 'image/webp': ['webp'] };
const EXTERNAL_IMAGE_FIELDS = ['imageUrl', 'image', 'photo', 'photoUrl', 'thumbnailUrl', 'imageData'];

const crcTable = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();
function crc32(bytes, start, end) {
  let crc = -1;
  for (let i = start; i < end; i += 1) crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[i]) & 0xff];
  return (crc ^ -1) >>> 0;
}
const u16be = (b, o) => (b[o] << 8) | b[o + 1];
const u32be = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const u24le = (b, o) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16);
const u32le = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const ascii = (b, o, len) => String.fromCharCode(...b.subarray(o, o + len));

function inspectPng(b) {
  if (b.length < 8 + 25 + 12) return null;
  let offset = 8;
  let width = 0; let height = 0; let sawIdat = false; let first = true;
  while (offset + 12 <= b.length) {
    const length = u32be(b, offset);
    const type = ascii(b, offset + 4, 4);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > b.length) return null;
    // IHDR (dimensions) CRC must be exact; some encoders ship a wrong IDAT
    // CRC that browsers tolerate, and imports are decoded + re-encoded.
    if (type === 'IHDR' && crc32(b, offset + 4, dataEnd) !== u32be(b, dataEnd)) return null;
    if (first && (type !== 'IHDR' || length !== 13)) return null;
    if (type === 'IHDR') {
      width = u32be(b, dataStart); height = u32be(b, dataStart + 4);
      const bitDepth = b[dataStart + 8]; const colorType = b[dataStart + 9];
      if (![1, 2, 4, 8, 16].includes(bitDepth) || ![0, 2, 3, 4, 6].includes(colorType)
        || b[dataStart + 10] !== 0 || b[dataStart + 11] !== 0 || ![0, 1].includes(b[dataStart + 12])) return null;
    }
    if (type === 'IDAT') sawIdat = true;
    first = false;
    offset = dataEnd + 4;
    if (type === 'IEND') {
      // Nothing may be appended after IEND (polyglot / script tail).
      return length === 0 && sawIdat && offset === b.length ? { width, height } : null;
    }
  }
  return null;
}

function inspectJpeg(b) {
  if (b.length < 4 || b[b.length - 2] !== 0xff || b[b.length - 1] !== 0xd9) return null;
  let offset = 2;
  let width = 0; let height = 0;
  while (offset + 4 <= b.length) {
    if (b[offset] !== 0xff) return null;
    let marker = b[offset + 1];
    while (marker === 0xff && offset + 2 < b.length) { offset += 1; marker = b[offset + 1]; }
    if (marker === 0xd9) return width && height && offset + 2 === b.length ? { width, height } : null;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue; }
    const length = u16be(b, offset + 2);
    if (length < 2 || offset + 2 + length > b.length) return null;
    if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
      if (length < 7) return null;
      height = u16be(b, offset + 5); width = u16be(b, offset + 7);
    }
    if (marker === 0xda) return width && height ? { width, height } : null; // SOS: entropy data follows, EOI checked above.
    offset += 2 + length;
  }
  return null;
}

function inspectWebp(b) {
  if (b.length < 21 || u32le(b, 4) !== b.length - 8) return null;
  const chunk = ascii(b, 12, 4);
  const chunkSize = u32le(b, 16);
  if (20 + chunkSize > b.length) return null;
  if (chunk === 'VP8X') {
    if (chunkSize < 10) return null;
    return { width: u24le(b, 24) + 1, height: u24le(b, 27) + 1 };
  }
  if (chunk === 'VP8L') {
    if (chunkSize < 5 || b[20] !== 0x2f) return null;
    const bits = u32le(b, 21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (chunk === 'VP8 ') {
    if (chunkSize < 10 || b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    return { width: (b[26] | (b[27] << 8)) & 0x3fff, height: (b[28] | (b[29] << 8)) & 0x3fff };
  }
  return null;
}

/**
 * Sniff and structurally inspect raw image bytes. The declared type is never
 * trusted: magic bytes, container structure, dimensions and byte size must
 * all agree. Returns { ok, mime, width, height, bytes } or { ok:false, error }.
 */
export function inspectProductImageBytes(input, {
  expectedMime = null,
  maxBytes = MAX_PRODUCT_IMAGE_BYTES,
  maxDimension = MAX_PRODUCT_IMAGE_DIMENSION,
  maxPixels = MAX_PRODUCT_IMAGE_DIMENSION * MAX_PRODUCT_IMAGE_DIMENSION,
} = {}) {
  const bytes = input instanceof Uint8Array ? input : Array.isArray(input) ? Uint8Array.from(input) : null;
  if (!bytes || bytes.length === 0) return { ok: false, error: 'invalid-product-image' };
  if (bytes.length > maxBytes) return { ok: false, error: 'product-image-too-large' };
  let mime = null; let dims = null;
  if (bytes.length >= 8 && bytes[0] === 0x89 && ascii(bytes, 1, 3) === 'PNG'
    && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    mime = 'image/png'; dims = inspectPng(bytes);
  } else if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    mime = 'image/jpeg'; dims = inspectJpeg(bytes);
  } else if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') {
    mime = 'image/webp'; dims = inspectWebp(bytes);
  } else {
    return { ok: false, error: 'unsupported-product-image-type' };
  }
  if (expectedMime && expectedMime !== mime) return { ok: false, error: 'product-image-type-mismatch' };
  if (!dims || !(dims.width >= 1) || !(dims.height >= 1)) return { ok: false, error: 'invalid-product-image' };
  if (dims.width > maxDimension || dims.height > maxDimension || dims.width * dims.height > maxPixels) {
    return { ok: false, error: 'product-image-dimensions-too-large', mime, width: dims.width, height: dims.height, bytes: bytes.length };
  }
  return { ok: true, mime, width: dims.width, height: dims.height, bytes: bytes.length };
}

/** Validate the file the manager picked, before any decoding. */
export function validateProductImageFile({ name = '', type = '', size = 0 } = {}) {
  const mime = String(type || '').trim().toLowerCase();
  if (!PRODUCT_IMAGE_MIME_TYPES.includes(mime)) return { ok: false, error: 'unsupported-product-image-type' };
  const extension = String(name || '').trim().toLowerCase().split('.').pop();
  if (!PRODUCT_IMAGE_EXTENSIONS[mime].includes(extension)) return { ok: false, error: 'product-image-type-mismatch' };
  if (!(Number(size) > 0)) return { ok: false, error: 'invalid-product-image' };
  if (Number(size) > MAX_PRODUCT_IMAGE_SOURCE_BYTES) return { ok: false, error: 'product-image-too-large' };
  return { ok: true, mime, bytes: Number(size) };
}

/**
 * Validate a stored/exchanged image value. Only a canonical base64 data URL
 * of an allowed raster type, within the stored byte/dimension limits and
 * whose magic bytes match its declared type, is accepted. External URLs,
 * SVG and HTML are rejected. Empty means "no image" and is valid.
 */
export function validateProductImageDataUrl(value) {
  if (value === null || value === undefined || value === '') return { ok: true, empty: true };
  if (typeof value !== 'string') return { ok: false, error: 'invalid-product-image' };
  if (value.length > MAX_PRODUCT_IMAGE_DATA_URL_LENGTH) return { ok: false, error: 'product-image-too-large' };
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match || match[2].length % 4 !== 0) return { ok: false, error: 'invalid-product-image' };
  let binary;
  try { binary = atob(match[2]); } catch { return { ok: false, error: 'invalid-product-image' }; }
  if (btoa(binary) !== match[2]) return { ok: false, error: 'invalid-product-image' };
  const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  return inspectProductImageBytes(bytes, { expectedMime: `image/${match[1]}` });
}

/**
 * Return a copy of a product record carrying only a valid local image.
 * Invalid/oversized/external image fields are removed (blocked) while every
 * other field is preserved, so one bad image never breaks the catalogue.
 */
export function sanitizeProductImage(product = {}) {
  const clean = { ...(product || {}) };
  let blocked = false;
  let error = null;
  for (const field of EXTERNAL_IMAGE_FIELDS) {
    if (clean[field] !== undefined && clean[field] !== null && clean[field] !== '') { blocked = true; error = 'invalid-product-image'; }
    delete clean[field];
  }
  const result = validateProductImageDataUrl(clean.imageDataUrl);
  if (result.ok && !result.empty) {
    clean.imageMeta = { mime: result.mime, width: result.width, height: result.height, bytes: result.bytes };
  } else {
    if (!result.ok) { blocked = true; error = result.error; }
    delete clean.imageDataUrl;
    delete clean.imageMeta;
  }
  return { product: clean, imageBlocked: blocked, error };
}

/** The displayable local image of a product, or null for a text fallback. */
export function productImageOf(product) {
  const value = product?.imageDataUrl;
  return validateProductImageDataUrl(value).ok && value ? value : null;
}

const num = (v) => Number(v) || 0;
export const approvedPriceOf = (p) => num(p?.approvedPrice ?? p?.referencePrice);
export const purchasePriceOf = (p) => num(p?.purchasePrice ?? p?.lastPrice);
export function normalizeProduct(product = {}) {
  const { product: imageClean } = sanitizeProductImage(product);
  return {
    ...imageClean,
    nameAr: product.nameAr || product.name || '',
    nameFr: product.nameFr || product.name || '',
    name: product.name || product.nameFr || product.nameAr || '',
    category: product.category || '',
    unit: product.unit || 'Carton',
    pack: product.pack || '',
    purchasePrice: purchasePriceOf(product),
    approvedPrice: approvedPriceOf(product),
    referencePrice: approvedPriceOf(product),
    lastPrice: purchasePriceOf(product),
    minStock: Math.max(0, num(product.minStock)),
    status: product.status === 'inactive' ? 'inactive' : 'active',
  };
}
export function validateAdminProduct({ form, products = [], editingId = null }) {
  const errors = [];
  const code = String(form?.code || '').trim().toLowerCase();
  const barcode = String(form?.barcode || '').trim();
  if (!code) errors.push('missing-code');
  if (!String(form?.nameAr || form?.name || '').trim() || !String(form?.nameFr || form?.name || '').trim()) errors.push('missing-bilingual-name');
  if (code && products.some((p) => String(p.code).trim().toLowerCase() === code && String(p.id) !== String(editingId))) errors.push('duplicate-code');
  if (barcode && products.some((p) => String(p.barcode || '').trim() === barcode && String(p.id) !== String(editingId))) errors.push('duplicate-barcode');
  if (!(num(form?.approvedPrice ?? form?.referencePrice) > 0)) errors.push('missing-approved-price');
  if (num(form?.purchasePrice ?? form?.lastPrice) < 0 || num(form?.minStock) < 0) errors.push('invalid-number');
  const image = validateProductImageDataUrl(form?.imageDataUrl);
  if (!image.ok) errors.push(image.error);
  if (EXTERNAL_IMAGE_FIELDS.some((field) => form?.[field])) errors.push('invalid-product-image');
  return [...new Set(errors)];
}
export function applyApprovedPrice({ products = [], history = [], productId, price, actor, reason = '', now, makeId }) {
  const nextPrice = roundMoney(price);
  if (!(nextPrice > 0)) return { ok: false, error: 'invalid-price' };
  const product = products.find((p) => String(p.id) === String(productId));
  if (!product) return { ok: false, error: 'product-not-found' };
  const previousPrice = approvedPriceOf(product);
  if (previousPrice === nextPrice) return { ok: true, unchanged: true, products, history };
  const at = now || new Date().toISOString();
  const entry = { id: makeId ? makeId() : newId('price-'), productId: product.id, code: product.code, previousPrice, newPrice: nextPrice, reason, actorId: actor?.id || null, actorUsername: actor?.username || null, at };
  return { ok: true, entry, history: [entry, ...history], products: products.map((p) => String(p.id) === String(productId) ? normalizeProduct({ ...p, approvedPrice: nextPrice, referencePrice: nextPrice, priceUpdatedAt: at }) : p) };
}
export function purchaseInvoiceTotals(invoice = {}) {
  const subtotal = roundMoney((invoice.lines || []).reduce((s, l) => s + num(l.quantity) * num(l.price), 0));
  const discount = roundMoney(Math.min(subtotal, Math.max(0, num(invoice.discount))));
  const taxable = roundMoney(subtotal - discount);
  const tax = roundMoney(taxable * Math.max(0, num(invoice.taxRate)) / 100);
  return { subtotal, discount, tax, total: roundMoney(taxable + tax) };
}
export function supplierStatement({ supplierId, invoices = [], payments = [], returns = [] }) {
  const ownInvoices = invoices.filter((i) => String(i.supplierId) === String(supplierId) && !isCancelled(i));
  const received = ownInvoices.filter((i) => i.status === 'Réceptionnée');
  const ownPayments = payments.filter((p) => String(p.supplierId) === String(supplierId) && !isCancelled(p));
  const ownReturns = returns.filter((r) => String(r.supplierId) === String(supplierId) && !isCancelled(r));
  const invoiced = roundMoney(received.reduce((s, i) => s + num(i.total), 0));
  const paid = roundMoney(ownPayments.reduce((s, p) => s + num(p.amount), 0));
  const returned = roundMoney(ownReturns.reduce((s, r) => s + num(r.total), 0));
  return { invoices: ownInvoices, payments: ownPayments, returns: ownReturns, invoiced, paid, returned, balance: roundMoney(invoiced - paid - returned) };
}
export function validateSupplierPayment({ payment, payments = [], balance }) {
  const errors = [];
  if (!payment?.supplierId) errors.push('missing-supplier');
  if (!(num(payment?.amount) > 0)) errors.push('invalid-amount');
  if (balance !== undefined && num(payment?.amount) > num(balance) + 0.005) errors.push('over-balance');
  const ref = String(payment?.reference || '').trim().toLowerCase();
  if (ref && payments.some((p) => String(p.supplierId) === String(payment.supplierId) && String(p.reference || '').trim().toLowerCase() === ref && !isCancelled(p))) errors.push('duplicate-payment');
  return errors;
}
export function stockSummary({ products = [], lots = [], pendingImports = [], today = todayAlgiers(), expiryAlertDays = 30 }) {
  const soon = addDays(today, expiryAlertDays);
  const byCode = new Map();
  for (const lot of lots) {
    const row = byCode.get(lot.code) || { code: lot.code, available: 0, quarantined: 0, damaged: 0, expired: 0, value: 0, lots: 0 };
    const remaining = Math.max(0, num(lot.remaining));
    row.lots += 1;
    if (lot.quarantined) row.quarantined += remaining;
    else if (lot.damaged) row.damaged += remaining;
    else if (lot.expiry && lot.expiry < today) row.expired += remaining;
    else { row.available += remaining; row.value += remaining * num(lot.unitPrice); }
    byCode.set(lot.code, row);
  }
  const reservedByCode = {};
  for (const item of pendingImports.filter((i) => i.status === 'pending' && i.kind === 'stock.sale')) {
    for (const line of item.lines || []) reservedByCode[line.code] = roundMoney((reservedByCode[line.code] || 0) + num(line.quantity));
  }
  const rows = products.map((raw) => {
    const product = normalizeProduct(raw);
    const stock = byCode.get(product.code) || { available: 0, quarantined: 0, damaged: 0, expired: 0, value: 0, lots: 0 };
    const reserved = reservedByCode[product.code] || 0;
    return { product, ...stock, reserved, free: roundMoney(stock.available - reserved), low: stock.available <= product.minStock, value: roundMoney(stock.value) };
  });
  return {
    rows,
    availableUnits: roundMoney(rows.reduce((s, r) => s + r.available, 0)),
    reservedUnits: roundMoney(rows.reduce((s, r) => s + r.reserved, 0)),
    quarantinedUnits: roundMoney(rows.reduce((s, r) => s + r.quarantined, 0)),
    damagedUnits: roundMoney(rows.reduce((s, r) => s + r.damaged, 0)),
    stockValue: roundMoney(rows.reduce((s, r) => s + r.value, 0)),
    lowStock: rows.filter((r) => r.low && r.product.status === 'active'),
    expiringLots: lots.filter((l) => num(l.remaining) > 0 && !l.quarantined && l.expiry && l.expiry >= today && l.expiry <= soon),
    expiredLots: lots.filter((l) => num(l.remaining) > 0 && l.expiry && l.expiry < today),
  };
}
export function adminDashboard(data = {}, { today = todayAlgiers() } = {}) {
  const products = data['soummam-nomenclature-v1'] || [];
  const invoices = data['soummam-purchase-invoices-v1'] || [];
  const lots = data['soummam-stock-lots-v1'] || [];
  const movements = data['soummam-stock-movements-v1'] || [];
  const pending = data[PENDING_IMPORTS_KEY] || [];
  const settings = { ...DEFAULT_ADMIN_SETTINGS, ...(data[ADMIN_SETTINGS_KEY] || {}) };
  const stock = stockSummary({ products, lots, pendingImports: pending, today, expiryAlertDays: settings.expiryAlertDays });
  const received = invoices.filter((i) => i.status === 'Réceptionnée' && !isCancelled(i));
  const movementByCode = {};
  for (const m of movements.filter((x) => !isCancelled(x))) movementByCode[m.code] = (movementByCode[m.code] || 0) + Math.abs(num(m.quantity));
  const confirmedReports = pending.filter((i) => i.status === 'confirmed' && i.kind === 'exchange.report');
  return {
    purchasesTotal: roundMoney(received.reduce((s, i) => s + num(i.total), 0)),
    purchasesCount: received.length,
    stock,
    topMoving: Object.entries(movementByCode).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([code, quantity]) => ({ code, quantity })),
    importedSalesTotal: roundMoney(confirmedReports.reduce((s, i) => s + num(i.total), 0)),
    importedSalesCount: confirmedReports.length,
    pendingImports: pending.filter((i) => i.status === 'pending').length,
    policy: settings.allocationPolicy === 'FIFO' ? 'FIFO' : 'FEFO',
  };
}
export function transferStock({ lots = [], movements = [], lotId, quantity, toLocation, document, actor, now, makeId }) {
  const qty = num(quantity);
  const lot = lots.find((l) => String(l.id) === String(lotId));
  if (!lot || !(qty > 0) || qty > num(lot.remaining) || !String(toLocation || '').trim() || !String(document || '').trim()) return { ok: false, error: 'invalid-transfer' };
  const at = now || new Date().toISOString();
  const moved = { ...lot, id: makeId ? makeId() : newId('lot-'), quantity: qty, remaining: qty, location: toLocation.trim(), transferredFromLotId: lot.id, receivedAt: lot.receivedAt || at };
  const nextLots = [moved, ...lots.map((l) => String(l.id) === String(lotId) ? { ...l, remaining: roundMoney(num(l.remaining) - qty) } : l)];
  const movement = { id: makeId ? makeId() : newId('move-'), type: 'TRANSFERT_INTERNE', code: lot.code, name: lot.name, quantity: qty, document, fromLocation: lot.location || '', toLocation: toLocation.trim(), policy: 'TRANSFER', allocations: [{ lotId: lot.id, lot: lot.lot, quantity: qty, expiry: lot.expiry || '' }], date: at.slice(0, 10), createdAt: at, createdBy: actor?.username || null };
  return { ok: true, lots: nextLots, movements: [movement, ...movements], movement };
}
export function markDamaged({ lots = [], movements = [], lotId, quantity, reason, document, actor, now, makeId }) {
  const qty = num(quantity);
  const lot = lots.find((l) => String(l.id) === String(lotId));
  if (!lot || !(qty > 0) || qty > num(lot.remaining) || !String(reason || '').trim() || !String(document || '').trim()) return { ok: false, error: 'invalid-damage' };
  const at = now || new Date().toISOString();
  const damaged = { ...lot, id: makeId ? makeId() : newId('lot-'), quantity: qty, remaining: qty, damaged: true, quarantined: true, damageReason: reason, receivedAt: lot.receivedAt || at };
  const nextLots = [damaged, ...lots.map((l) => String(l.id) === String(lotId) ? { ...l, remaining: roundMoney(num(l.remaining) - qty) } : l)];
  const movement = { id: makeId ? makeId() : newId('move-'), type: 'AVARIE', code: lot.code, name: lot.name, quantity: qty, reason, document, policy: 'DAMAGE', allocations: [{ lotId: lot.id, lot: lot.lot, quantity: qty, expiry: lot.expiry || '' }], date: at.slice(0, 10), createdAt: at, createdBy: actor?.username || null };
  return { ok: true, lots: nextLots, movements: [movement, ...movements], movement };
}
/**
 * Confirm a pending sales import. This is the ONLY path by which a sales
 * document deducts administration stock. Idempotent: a confirmed import
 * confirms again as a no-op. Shortage leaves it pending, deducting nothing.
 */
export function confirmPendingImport({ pendingImports = [], lots = [], movements = [], importId, policy = 'FEFO', actor, now, today = todayAlgiers(), makeId }) {
  const item = pendingImports.find((i) => String(i.id) === String(importId));
  if (!item) return { ok: false, error: 'not-found' };
  if (item.status === 'confirmed') return { ok: true, unchanged: true, pendingImports, lots, movements, item };
  if (item.status !== 'pending') return { ok: false, error: 'not-pending' };
  const at = now || new Date().toISOString();
  let nextLots = lots.map((l) => ({ ...l }));
  let nextMovements = [...movements];
  const allocations = [];
  if (item.kind === 'stock.sale') {
    for (const line of item.lines || []) {
      const result = allocateLots(nextLots.filter((l) => !l.quarantined && !l.damaged), { code: line.code, quantity: num(line.quantity), policy, today });
      if (!result.ok) return { ok: false, error: 'stock-shortage', code: line.code, available: result.available, pendingImports, lots, movements };
      nextLots = result.nextLots;
      allocations.push(...result.allocations.map((a) => ({ ...a, code: line.code })));
    }
  } else if (item.kind === 'stock.return') {
    for (const line of item.lines || []) {
      const lotId = `sync-return-${item.sourceRecordId}-${line.code}`;
      if (!nextLots.some((l) => String(l.id) === lotId)) {
        nextLots = [{ id: lotId, code: line.code, name: line.name || line.code, lot: `RETOUR ${item.sourceNumber || item.sourceRecordId}`, expiry: '', receivedAt: at, quantity: num(line.quantity), remaining: num(line.quantity), unitPrice: 0, quarantined: true, syncReturn: true, sourceReturnId: item.sourceRecordId }, ...nextLots];
      }
    }
  }
  const confirmed = { ...item, status: 'confirmed', confirmedAt: at, confirmedBy: actor?.username || null, allocationPolicy: item.kind === 'stock.sale' ? policy : item.allocationPolicy || null, allocations };
  if (item.kind === 'stock.sale' || item.kind === 'stock.return') {
    const movementId = `confirmed-import-${item.id}`;
    if (!nextMovements.some((m) => String(m.id) === movementId)) {
      nextMovements = [{ id: movementId, type: item.kind === 'stock.sale' ? 'SORTIE_VENTE_CONFIRMEE' : 'RETOUR_CLIENT_CONFIRME', code: 'MULTI', name: `${item.kind === 'stock.sale' ? 'Vente confirmée' : 'Retour confirmé'} ${item.sourceNumber || item.sourceRecordId}`, quantity: roundMoney((item.lines || []).reduce((s, l) => s + num(l.quantity), 0)), document: item.sourceNumber || item.sourceRecordId, date: at.slice(0, 10), createdAt: at, createdBy: actor?.username || null, policy: item.kind === 'stock.sale' ? policy : 'QUARANTINE', allocations, pendingImportId: item.id }, ...nextMovements];
    }
  }
  return { ok: true, item: confirmed, lots: nextLots, movements: nextMovements, pendingImports: pendingImports.map((i) => String(i.id) === String(importId) ? confirmed : i) };
}
export function rejectPendingImport({ pendingImports = [], importId, reason, actor, now }) {
  const item = pendingImports.find((i) => String(i.id) === String(importId));
  if (!item || item.status !== 'pending' || !String(reason || '').trim()) return { ok: false, error: 'invalid-rejection' };
  const rejected = { ...item, status: 'rejected', rejectedAt: now || new Date().toISOString(), rejectedBy: actor?.username || null, rejectionReason: reason.trim() };
  return { ok: true, item: rejected, pendingImports: pendingImports.map((i) => String(i.id) === String(importId) ? rejected : i) };
}
export function adminReportRows(kind, data = {}, { today = todayAlgiers(), language = 'fr' } = {}) {
  const productName = (p) => (language === 'ar' ? (p.nameAr || p.nameFr || p.name || '') : (p.nameFr || p.nameAr || p.name || ''));
  const statusLabel = (st) => (language === 'ar' ? ({ 'Réceptionnée': 'مستلمة', 'Brouillon': 'مسودة', 'Contrôlée': 'مراقبة', 'À corriger': 'تحتاج تصحيحًا', 'Annulée': 'ملغاة' }[st] || st) : st);
  const products = (data['soummam-nomenclature-v1'] || []).map(normalizeProduct);
  const lots = data['soummam-stock-lots-v1'] || [];
  if (kind === 'purchases') return (data['soummam-purchase-invoices-v1'] || []).map((i) => [i.number, i.date, (data['soummam-suppliers-v1'] || []).find((s) => String(s.id) === String(i.supplierId))?.name || i.supplierId, statusLabel(i.status), num(i.total)]);
  if (kind === 'stock') return stockSummary({ products, lots, pendingImports: data[PENDING_IMPORTS_KEY] || [], today }).rows.map((r) => [r.product.code, productName(r.product), r.available, r.reserved, r.quarantined, r.damaged, r.value]);
  if (kind === 'expiry') return lots.filter((l) => num(l.remaining) > 0).sort((a, b) => String(a.expiry).localeCompare(String(b.expiry))).map((l) => [l.code, l.name, l.lot, l.expiry || '', num(l.remaining)]);
  if (kind === 'suppliers') return (data['soummam-suppliers-v1'] || []).map((s) => { const st = supplierStatement({ supplierId: s.id, invoices: data['soummam-purchase-invoices-v1'] || [], payments: data[SUPPLIER_PAYMENTS_KEY] || [], returns: data['soummam-supplier-returns-v1'] || [] }); return [s.name, s.phone || '', st.invoiced, st.paid, st.returned, st.balance]; });
  if (kind === 'estimated-profit') return products.map((p) => { const qty = lots.filter((l) => l.code === p.code && !l.quarantined).reduce((s, l) => s + Math.max(0, num(l.remaining)), 0); return [p.code, productName(p), qty, p.purchasePrice, p.approvedPrice, roundMoney(qty * (p.approvedPrice - p.purchasePrice))]; });
  return [];
}
export function rowsToCsv(rows = []) {
  const cell = (v) => `"${String(v ?? '').replaceAll('"', '""')}"`;
  return `\uFEFF${rows.map((r) => r.map(cell).join(';')).join('\r\n')}`;
}
