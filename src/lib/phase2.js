// Pure Phase 2 money/stock rules for Soummam Gestion.
// Kept free of React/localStorage so every rule is unit-tested with node:test.
// Validators return stable error codes; the UI maps them to Arabic/French.

import { invoiceBalance } from './phase1.js';
import { addDays, newId, roundMoney, todayAlgiers } from './phase5.js';

// One rounding rule app-wide (Phase 5); round2 kept as the historic name.
export const round2 = roundMoney;

export function normalizeNumber(value) {
  return String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function isValidDateString(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value ?? ''))) return false;
  const [y, m, d] = String(value).split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}


/**
 * Document dates (invoice, order, payment, return, movement) must be real
 * dates and not in the future. Route dates may be planned ahead, bounded.
 */
export function validateDocumentDate(date, { today, allowFutureDays = 0 } = {}) {
  if (!isValidDateString(date)) return 'invalid-date';
  if (today && date > addDays(today, allowFutureDays)) return 'future-date';
  return null;
}

const positive = (v) => Number.isFinite(Number(v)) && Number(v) > 0;

/** Purchase invoice: duplicate number is scoped to the same supplier. */
export function validatePurchaseInvoice({ form, lines, invoices = [], today }) {
  const errors = [];
  if (!String(form?.number ?? '').trim()) errors.push('missing-number');
  if (!form?.supplierId) errors.push('missing-supplier');
  const dateError = validateDocumentDate(form?.date, { today });
  if (dateError) errors.push(dateError);
  const number = normalizeNumber(form?.number);
  if (number && invoices.some(
    (i) => normalizeNumber(i.number) === number && String(i.supplierId) === String(form.supplierId),
  )) errors.push('duplicate-number');
  if (!Array.isArray(lines) || !lines.length) errors.push('missing-lines');
  for (const line of lines || []) {
    if (!String(line.code ?? '').trim()) errors.push('line-missing-code');
    if (!positive(line.quantity)) errors.push('line-invalid-quantity');
    if (line.price === '' || line.price === null || line.price === undefined || !positive(line.price)) {
      errors.push('line-invalid-price');
    }
    if (line.expiry) {
      if (!isValidDateString(line.expiry)) errors.push('line-invalid-expiry');
      else if (isValidDateString(form?.date) && line.expiry <= form.date) errors.push('expiry-before-invoice');
    }
  }
  return [...new Set(errors)];
}

export function validateSalesOrder({ form, lines, orders = [], today }) {
  const errors = [];
  if (!String(form?.number ?? '').trim()) errors.push('missing-number');
  if (!form?.customerId) errors.push('missing-customer');
  const dateError = validateDocumentDate(form?.date, { today });
  if (dateError) errors.push(dateError);
  const number = normalizeNumber(form?.number);
  if (number && orders.some((o) => normalizeNumber(o.number) === number)) {
    errors.push('duplicate-number');
  }
  if (!Array.isArray(lines) || !lines.length) errors.push('missing-lines');
  for (const line of lines || []) {
    if (!String(line.code ?? '').trim() || !String(line.name ?? '').trim()) errors.push('line-missing-product');
    if (!positive(line.quantity)) errors.push('line-invalid-quantity');
    if (!positive(line.price)) errors.push('line-invalid-price');
  }
  return [...new Set(errors)];
}

export function validateProduct({ form, products = [], editingId = null }) {
  const errors = [];
  const code = normalizeNumber(form?.code);
  const barcode = String(form?.barcode ?? '').trim();
  if (!code) errors.push('missing-code');
  if (!String(form?.name ?? '').trim()) errors.push('missing-name');
  if (code && products.some((p) => normalizeNumber(p.code) === code && String(p.id) !== String(editingId))) {
    errors.push('duplicate-code');
  }
  if (barcode && products.some(
    (p) => String(p.barcode ?? '').trim() === barcode && String(p.id) !== String(editingId),
  )) errors.push('duplicate-barcode');
  for (const field of ['referencePrice', 'lastPrice']) {
    const value = form?.[field];
    if (value !== '' && value !== null && value !== undefined && !positive(value)) {
      errors.push('invalid-price');
    }
  }
  return [...new Set(errors)];
}

/**
 * Where a catalogue product is referenced. Deleting a used product would
 * orphan lots/invoices, so the UI blocks it with this evidence.
 */
export function productUsage(product, collections = {}) {
  const code = normalizeNumber(product?.code);
  const usage = [];
  const inLines = (records) => (records || []).some((r) =>
    (r.lines || []).some((l) => normalizeNumber(l.code) === code || normalizeNumber(l.product?.code) === code));
  if ((collections.lots || []).some((l) => normalizeNumber(l.code) === code)) usage.push('stock-lots');
  if (inLines(collections.purchaseInvoices)) usage.push('purchase-invoices');
  if (inLines(collections.orders)) usage.push('sales-orders');
  if (inLines(collections.salesInvoices)) usage.push('sales-invoices');
  if (inLines(collections.returns)) usage.push('customer-returns');
  if ((collections.movements || []).some((m) => normalizeNumber(m.code) === code)) usage.push('stock-movements');
  return usage;
}

/** Return total counts only real return lines (qty > 0, price >= 0). */
export function returnLinesTotal(lines = []) {
  return round2((lines || [])
    .filter((l) => Number(l.quantity) > 0 && Number.isFinite(Number(l.quantity))
      && Number(l.unitPrice ?? l.price ?? 0) >= 0)
    .reduce((sum, l) => sum + Number(l.quantity) * Number(l.unitPrice ?? l.price ?? 0), 0));
}

/**
 * Split a customer return against the invoice balance: the credit note may
 * never exceed the balance; any excess is an explicit amount owed back to
 * the customer (refundDue), never silently swallowed.
 */
export function creditNoteSplit(returnAmount, balance) {
  const amount = round2(Math.max(0, Number(returnAmount) || 0));
  const due = round2(Math.max(0, Number(balance) || 0));
  const creditAmount = round2(Math.min(amount, due));
  return { creditAmount, refundDue: round2(amount - creditAmount), total: amount };
}

/** A stop blocks re-routing unless it failed or was cancelled (retry). */
export function orderAlreadyRouted(routes = [], orderId) {
  return (routes || []).some((route) => route.status !== 'Annulée'
    && (route.stops || []).some((stop) => String(stop.orderId) === String(orderId)
      && !['Échec', 'Annulée'].includes(stop.status)));
}

/** Same driver/vehicle cannot be booked on two open routes the same day. */
export function routeResourceConflict(routes = [], { date, driverId, vehicleId }) {
  const open = (routes || []).filter((r) => r.date === date && !['Terminée', 'Annulée'].includes(r.status));
  return {
    driver: open.some((r) => String(r.driverId) === String(driverId)),
    vehicle: open.some((r) => String(r.vehicleId) === String(vehicleId)),
  };
}

export function validateDeliveredLines(lines = [], { allowOverDelivery = false } = {}) {
  const errors = [];
  for (const line of lines || []) {
    const delivered = Number(line.delivered);
    const ordered = Number(line.ordered);
    if (!Number.isFinite(delivered) || delivered < 0) errors.push('delivered-invalid');
    else if (!allowOverDelivery && Number.isFinite(ordered) && delivered > ordered) {
      errors.push('delivered-over-ordered');
    }
  }
  return [...new Set(errors)];
}

/**
 * Plan posting a finished route's collections into the invoice payments
 * ledger. This is the single source of truth for cash: the route stop only
 * records what was collected, the payment entry is what settles the invoice.
 * Posting is refused (whole route) when a collected amount has no invoice,
 * exceeds the invoice balance, or the stop was not delivered — so cash is
 * never double-counted or lost. Already-posted stops are skipped.
 */
export function planRouteCollectionPosting(route, { invoices = [], payments = [], creditNotes = [], now, makeId } = {}) {
  const errors = [];
  const paymentsToCreate = [];
  const workingPayments = [...payments];
  let counter = 0;
  const nextId = () => (makeId ? makeId(counter++) : newId());

  const stops = (route?.stops || []).map((stop) => {
    const collected = round2(Number(stop.collected) || 0);
    if (collected <= 0 || stop.collectionPaymentId) return stop;
    if (!['Livré', 'Partiel'].includes(stop.status)) {
      errors.push({ code: 'collection-not-delivered', orderNumber: stop.orderNumber });
      return stop;
    }
    if (!stop.paymentMethod || stop.paymentMethod === 'Non payé') {
      errors.push({ code: 'collection-no-method', orderNumber: stop.orderNumber });
      return stop;
    }
    const invoice = invoices.find((i) => String(i.orderId) === String(stop.orderId));
    if (!invoice) {
      errors.push({ code: 'collection-no-invoice', orderNumber: stop.orderNumber });
      return stop;
    }
    const balance = invoiceBalance(invoice, workingPayments, creditNotes);
    if (collected > balance) {
      errors.push({ code: 'collection-over-balance', orderNumber: stop.orderNumber, balance });
      return stop;
    }
    const payment = {
      id: nextId(),
      invoiceId: invoice.id,
      invoiceNumber: invoice.number,
      customerId: invoice.customerId,
      amount: collected,
      date: route.date,
      method: stop.paymentMethod,
      reference: route.number,
      notes: `Encaissement tournée ${route.number}`,
      source: 'delivery-route',
      routeId: route.id,
      routeNumber: route.number,
      stopId: stop.id,
      orderId: stop.orderId,
      createdAt: now || new Date().toISOString(),
    };
    paymentsToCreate.push(payment);
    workingPayments.push(payment);
    return { ...stop, collectionPaymentId: payment.id, collectionPostedAt: payment.createdAt };
  });

  if (errors.length) return { ok: false, errors, paymentsToCreate: [], nextRoute: route };
  return { ok: true, errors: [], paymentsToCreate, nextRoute: { ...route, stops } };
}

export const DEFAULT_INVOICE_SETTINGS = {
  sellerName: '',
  sellerAddress: '',
  sellerNif: '',
  sellerNis: '',
  sellerRc: '',
  sellerAi: '',
  tvaRate: 0,
  timbreRate: 0,
  pricesIncludeTax: false,
};

/**
 * Optional fiscal breakdown. Rates are configured by the user/accountant —
 * nothing is invented here. With the default zero rates the total is exactly
 * the historical order total. pricesIncludeTax=false: line prices are HT and
 * TVA + timbre are added. true: line prices are TTC, TVA is extracted and
 * timbre is added on top. HT + TVA + timbre always equals the total.
 */
export function computeInvoiceTax(linesTotal, settings = {}) {
  const cfg = { ...DEFAULT_INVOICE_SETTINGS, ...(settings || {}) };
  const tvaRate = Math.max(0, Number(cfg.tvaRate) || 0);
  const timbreRate = Math.max(0, Number(cfg.timbreRate) || 0);
  const base = round2(Math.max(0, Number(linesTotal) || 0));
  const configured = tvaRate > 0 || timbreRate > 0
    || Boolean(cfg.sellerName || cfg.sellerNif || cfg.sellerNis || cfg.sellerRc || cfg.sellerAi);
  if (tvaRate === 0 && timbreRate === 0) {
    return { configured, ht: base, tva: 0, timbre: 0, total: base, tvaRate, timbreRate, pricesIncludeTax: Boolean(cfg.pricesIncludeTax) };
  }
  let ht;
  let tva;
  if (cfg.pricesIncludeTax) {
    ht = round2(base / (1 + tvaRate / 100));
    tva = round2(base - ht);
  } else {
    ht = base;
    tva = round2(ht * tvaRate / 100);
  }
  const timbre = round2((ht + tva) * timbreRate / 100);
  return {
    configured,
    ht,
    tva,
    timbre,
    total: round2(ht + tva + timbre),
    tvaRate,
    timbreRate,
    pricesIncludeTax: Boolean(cfg.pricesIncludeTax),
  };
}

export function validateInvoiceSettings(settings = {}) {
  const errors = [];
  for (const field of ['tvaRate', 'timbreRate']) {
    const value = Number(settings[field] ?? 0);
    if (!Number.isFinite(value) || value < 0 || value > 100) errors.push(`invalid-${field}`);
  }
  return errors;
}
