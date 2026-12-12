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

const num = (v) => Number(v) || 0;
export const approvedPriceOf = (p) => num(p?.approvedPrice ?? p?.referencePrice);
export const purchasePriceOf = (p) => num(p?.purchasePrice ?? p?.lastPrice);
export function normalizeProduct(product = {}) {
  return {
    ...product,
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
export function adminReportRows(kind, data = {}, { today = todayAlgiers() } = {}) {
  const products = (data['soummam-nomenclature-v1'] || []).map(normalizeProduct);
  const lots = data['soummam-stock-lots-v1'] || [];
  if (kind === 'purchases') return (data['soummam-purchase-invoices-v1'] || []).map((i) => [i.number, i.date, i.supplierId, i.status, num(i.total)]);
  if (kind === 'stock') return stockSummary({ products, lots, pendingImports: data[PENDING_IMPORTS_KEY] || [], today }).rows.map((r) => [r.product.code, r.product.nameFr, r.available, r.reserved, r.quarantined, r.damaged, r.value]);
  if (kind === 'expiry') return lots.filter((l) => num(l.remaining) > 0).sort((a, b) => String(a.expiry).localeCompare(String(b.expiry))).map((l) => [l.code, l.name, l.lot, l.expiry || '', num(l.remaining)]);
  if (kind === 'suppliers') return (data['soummam-suppliers-v1'] || []).map((s) => { const st = supplierStatement({ supplierId: s.id, invoices: data['soummam-purchase-invoices-v1'] || [], payments: data[SUPPLIER_PAYMENTS_KEY] || [], returns: data['soummam-supplier-returns-v1'] || [] }); return [s.name, s.phone || '', st.invoiced, st.paid, st.returned, st.balance]; });
  if (kind === 'estimated-profit') return products.map((p) => { const qty = lots.filter((l) => l.code === p.code && !l.quarantined).reduce((s, l) => s + Math.max(0, num(l.remaining)), 0); return [p.code, p.nameFr, qty, p.purchasePrice, p.approvedPrice, roundMoney(qty * (p.approvedPrice - p.purchasePrice))]; });
  return [];
}
export function rowsToCsv(rows = []) {
  const cell = (v) => `"${String(v ?? '').replaceAll('"', '""')}"`;
  return `\uFEFF${rows.map((r) => r.map(cell).join(';')).join('\r\n')}`;
}
