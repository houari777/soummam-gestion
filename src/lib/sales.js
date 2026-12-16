// Sales & Distribution domain rules (pure, node:test covered).
import { invoiceBalance } from './phase1.js';
import { isCancelled } from './phase3.js';
import { approvedPriceOf, normalizeProduct } from './admin.js';
import { newId, roundMoney, todayAlgiers } from './phase5.js';

export const RECEIPT_VOUCHERS_KEY = 'soummam-receipt-vouchers-v1';
export const CASH_SESSIONS_KEY = 'soummam-cash-sessions-v1';
export const CASH_EXPENSES_KEY = 'soummam-cash-expenses-v1';
export const VEHICLE_CHANGES_KEY = 'soummam-vehicle-changes-v1';
export const WHATSAPP_ANALYSES_KEY = 'soummam-whatsapp-analyses-v1';
export const ACTIVITY_LOG_KEY = 'soummam-activity-log-v1';

const num = (v) => Number(v) || 0;
export function catalogProduct(catalog = [], code) {
  const wanted = String(code || '').trim().toLowerCase();
  return catalog.map(normalizeProduct).find((p) => String(p.code).trim().toLowerCase() === wanted || String(p.barcode || '').trim() === String(code || '').trim()) || null;
}
/** Sales may only sell administration catalogue products at approved prices. */
export function validateOrderAgainstCatalog(lines = [], catalog = []) {
  const errors = [];
  const priced = [];
  for (const line of lines) {
    const product = catalogProduct(catalog, line.code);
    if (!product) { errors.push({ code: line.code, error: 'unknown-product' }); continue; }
    if (product.status !== 'active') { errors.push({ code: line.code, error: 'inactive-product' }); continue; }
    const approved = approvedPriceOf(product);
    if (!(approved > 0)) { errors.push({ code: line.code, error: 'unpriced-product' }); continue; }
    if (!(num(line.quantity) > 0)) { errors.push({ code: line.code, error: 'invalid-quantity' }); continue; }
    if (line.price !== undefined && line.price !== '' && roundMoney(line.price) !== roundMoney(approved)) {
      errors.push({ code: line.code, error: 'price-not-approved', approvedPrice: approved });
      continue;
    }
    priced.push({ ...line, code: product.code, name: product.nameFr || product.name, nameAr: product.nameAr, nameFr: product.nameFr, quantity: num(line.quantity), price: approved, unit: product.unit });
  }
  return { ok: errors.length === 0 && priced.length > 0, errors, lines: priced, total: roundMoney(priced.reduce((s, l) => s + l.quantity * l.price, 0)) };
}
export const ORDER_STATUSES = ['draft', 'confirmed', 'preparing', 'loaded', 'delivered', 'cancelled'];
export function transitionOrder(order, nextStatus, { reason = '', actor, now } = {}) {
  const current = order?.status || 'draft';
  const allowed = { draft: ['confirmed', 'cancelled'], confirmed: ['preparing', 'cancelled'], preparing: ['loaded', 'cancelled'], loaded: ['delivered'], delivered: [], cancelled: [] };
  if (!allowed[current]?.includes(nextStatus)) return { ok: false, error: 'invalid-transition' };
  if (nextStatus === 'cancelled' && !String(reason).trim()) return { ok: false, error: 'reason-required' };
  const at = now || new Date().toISOString();
  return { ok: true, order: { ...order, status: nextStatus, statusHistory: [...(order.statusHistory || []), { from: current, to: nextStatus, at, actorUsername: actor?.username || null, reason: reason || null }], ...(nextStatus === 'cancelled' ? { cancelledAt: at, cancellationReason: reason.trim() } : {}) } };
}
export function editOrder(order, patch = {}) {
  if (!['draft', undefined].includes(order?.status) && order?.status !== 'draft') return { ok: false, error: 'order-locked' };
  return { ok: true, order: { ...order, ...patch, id: order.id, number: order.number } };
}
export function nextDocumentNumber(records = [], prefix, date = todayAlgiers()) {
  const year = String(date).slice(0, 4);
  const max = records.reduce((m, r) => {
    const match = String(r.number || '').match(new RegExp(`^${prefix}-${year}-(\\d+)$`));
    return match ? Math.max(m, Number(match[1])) : m;
  }, 0);
  return `${prefix}-${year}-${String(max + 1).padStart(4, '0')}`;
}
export function salesInvoiceTotals(invoice = {}) {
  const subtotal = roundMoney((invoice.lines || []).reduce((s, l) => s + num(l.quantity) * num(l.price), 0));
  const discount = roundMoney(Math.min(subtotal, Math.max(0, num(invoice.discount))));
  const taxable = roundMoney(subtotal - discount);
  const tax = roundMoney(taxable * Math.max(0, num(invoice.taxRate)) / 100);
  const stamp = roundMoney(Math.max(0, num(invoice.stampDuty)));
  return { subtotal, discount, tax, stamp, total: roundMoney(taxable + tax + stamp) };
}
export function validateSalesInvoice({ invoice, invoices = [], catalog = [] }) {
  const errors = [];
  if (!invoice?.customerId) errors.push('missing-customer');
  if (!String(invoice?.number || '').trim()) errors.push('missing-number');
  if (invoices.some((i) => String(i.id) !== String(invoice?.id) && String(i.number).trim().toLowerCase() === String(invoice?.number || '').trim().toLowerCase())) errors.push('duplicate-number');
  const priced = validateOrderAgainstCatalog(invoice?.lines || [], catalog);
  if (!priced.ok) errors.push(...priced.errors.map((e) => e.error));
  return { ok: errors.length === 0, errors: [...new Set(errors)], lines: priced.lines, totals: salesInvoiceTotals({ ...invoice, lines: priced.lines }) };
}
export function editSalesInvoice(invoice, patch = {}) {
  if (invoice?.status === 'approved' || invoice?.approvedAt) return { ok: false, error: 'invoice-locked' };
  return { ok: true, invoice: { ...invoice, ...patch, id: invoice.id, number: invoice.number } };
}
export function validatePayment({ payment, payments = [], invoice, creditNotes = [] }) {
  const errors = [];
  if (!payment?.invoiceId) errors.push('missing-invoice');
  if (!(num(payment?.amount) > 0)) errors.push('invalid-amount');
  if (invoice && num(payment.amount) > invoiceBalance(invoice, payments, creditNotes) + 0.005) errors.push('over-balance');
  const ref = String(payment?.reference || '').trim().toLowerCase();
  if (ref && payments.some((p) => String(p.invoiceId) === String(payment.invoiceId) && String(p.reference || '').trim().toLowerCase() === ref && !isCancelled(p))) errors.push('duplicate-payment');
  if (!ref && payments.some((p) => String(p.invoiceId) === String(payment.invoiceId) && roundMoney(p.amount) === roundMoney(payment.amount) && p.date === payment.date && p.method === payment.method && !isCancelled(p))) errors.push('possible-duplicate-payment');
  return errors;
}
export function buildReceiptVoucher({ order, invoice, receivedBy, amount, date, method = 'Espèces', actor, now, makeId, vouchers = [] }) {
  if (!order?.id || !invoice?.id || String(invoice.orderId || '') !== String(order.id)) return { ok: false, error: 'order-invoice-mismatch' };
  if (!String(receivedBy || '').trim() || !(num(amount) > 0) || !date) return { ok: false, error: 'invalid-voucher' };
  const voucher = { id: makeId ? makeId() : newId('receipt-'), number: nextDocumentNumber(vouchers, 'REC', date), orderId: order.id, orderNumber: order.number, invoiceId: invoice.id, invoiceNumber: invoice.number, customerId: invoice.customerId || order.customerId, receivedBy: receivedBy.trim(), amount: roundMoney(amount), date, method, createdAt: now || new Date().toISOString(), createdBy: actor?.username || null };
  return { ok: true, voucher };
}
export function customerStatement({ customerId, invoices = [], payments = [], creditNotes = [], returns = [] }) {
  const ownInvoices = invoices.filter((i) => String(i.customerId) === String(customerId) && !isCancelled(i));
  const ownPayments = payments.filter((p) => String(p.customerId) === String(customerId) && !isCancelled(p));
  const ownCredits = creditNotes.filter((c) => String(c.customerId) === String(customerId) && !isCancelled(c));
  const ownReturns = returns.filter((r) => String(r.customerId) === String(customerId) && !isCancelled(r));
  const invoiced = roundMoney(ownInvoices.reduce((s, i) => s + num(i.total), 0));
  const paid = roundMoney(ownPayments.reduce((s, p) => s + num(p.amount), 0));
  const credited = roundMoney(ownCredits.reduce((s, c) => s + num(c.amount), 0));
  return { invoices: ownInvoices, payments: ownPayments, creditNotes: ownCredits, returns: ownReturns, invoiced, paid, credited, balance: roundMoney(invoiced - paid - credited) };
}
export function openCashSession({ sessions = [], date, openingBalance, actor, now, makeId }) {
  if (sessions.some((s) => s.date === date && s.status === 'open')) return { ok: false, error: 'session-already-open' };
  if (num(openingBalance) < 0) return { ok: false, error: 'invalid-opening' };
  return { ok: true, session: { id: makeId ? makeId() : newId('cash-'), date, openingBalance: roundMoney(openingBalance), status: 'open', openedAt: now || new Date().toISOString(), openedBy: actor?.username || null } };
}
export function cashSummary({ session, payments = [], expenses = [], vouchers = [], tourCash = 0 }) {
  const day = session?.date;
  const receipts = roundMoney(payments.filter((p) => p.date === day && !isCancelled(p)).reduce((s, p) => s + num(p.amount), 0));
  const voucherTotal = roundMoney(vouchers.filter((v) => v.date === day).reduce((s, v) => s + num(v.amount), 0));
  const spent = roundMoney(expenses.filter((e) => e.date === day && !isCancelled(e)).reduce((s, e) => s + num(e.amount), 0));
  const tour = roundMoney(tourCash);
  return { opening: roundMoney(session?.openingBalance), receipts, voucherTotal, tourCash: tour, expenses: spent, theoretical: roundMoney(num(session?.openingBalance) + receipts + tour - spent) };
}
export function closeCashSession({ session, countedBalance, payments = [], expenses = [], vouchers = [], tourCash = 0, actor, now }) {
  if (!session || session.status !== 'open') return { ok: false, error: 'session-not-open' };
  const summary = cashSummary({ session, payments, expenses, vouchers, tourCash });
  const counted = roundMoney(countedBalance);
  return { ok: true, summary, session: { ...session, status: 'closed', countedBalance: counted, theoreticalBalance: summary.theoretical, difference: roundMoney(counted - summary.theoretical), closedAt: now || new Date().toISOString(), closedBy: actor?.username || null } };
}
export function buildVehicleChange({ route, oldVehicle, newVehicle, driver, reason, actor, now, makeId }) {
  if (!oldVehicle?.id || !newVehicle?.id || String(oldVehicle.id) === String(newVehicle.id) || !driver?.id || !String(reason || '').trim()) return { ok: false, error: 'invalid-vehicle-change' };
  return { ok: true, change: { id: makeId ? makeId() : newId('vehicle-change-'), routeId: route?.id || null, routeNumber: route?.number || null, date: (now || new Date().toISOString()).slice(0, 10), oldVehicleId: oldVehicle.id, oldVehicleLabel: oldVehicle.registration || oldVehicle.label || oldVehicle.id, newVehicleId: newVehicle.id, newVehicleLabel: newVehicle.registration || newVehicle.label || newVehicle.id, driverId: driver.id, driverName: driver.name, reason: reason.trim(), at: now || new Date().toISOString(), actorUsername: actor?.username || null } };
}
export function normalizeDigits(text) {
  return String(text || '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
}
const normText = (s) => normalizeDigits(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/**
 * Manual WhatsApp order parsing. The original text is preserved by the
 * caller; every line must be reviewed and confirmed by an employee before
 * an order can be created. No API, no automatic sending.
 */
export function parseWhatsAppOrder(text, catalog = []) {
  const products = catalog.map(normalizeProduct);
  const lines = [];
  for (const rawLine of normalizeDigits(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    const qtyMatch = rawLine.match(/(\d+(?:[.,]\d+)?)\s*(?:x|×|cartons?|كرتون|علب|وحدات?)?\s*$/i) || rawLine.match(/^\s*(\d+(?:[.,]\d+)?)\s*(?:x|×)?\s+/i);
    const quantity = qtyMatch ? Number(qtyMatch[1].replace(',', '.')) : 1;
    const cleaned = normText(rawLine.replace(qtyMatch?.[0] || '', ' '));
    let product = products.find((p) => [p.code, p.barcode].some((v) => v && normText(v) === cleaned));
    if (!product) product = products.find((p) => [p.nameAr, p.nameFr, p.name].some((v) => v && normText(v) && (cleaned.includes(normText(v)) || normText(v).includes(cleaned))));
    if (!product) {
      const tokens = cleaned.split(' ').filter((t) => t.length > 2);
      product = products.find((p) => tokens.length && tokens.every((t) => normText(`${p.nameAr} ${p.nameFr} ${p.code}`).includes(t)));
    }
    if (!product) { lines.push({ raw: rawLine, quantity, status: 'unknown', confirmed: false }); continue; }
    const price = approvedPriceOf(product);
    lines.push({ raw: rawLine, code: product.code, nameAr: product.nameAr, nameFr: product.nameFr, quantity, price, status: price > 0 && product.status === 'active' ? 'matched' : 'unpriced', confirmed: false });
  }
  return { lines, unknown: lines.filter((l) => l.status === 'unknown'), unpriced: lines.filter((l) => l.status === 'unpriced'), ready: lines.length > 0 && lines.every((l) => l.status === 'matched') };
}
export function orderFromWhatsAppAnalysis({ analysis, customerId, number, date, actor, now, makeId }) {
  if (!analysis?.lines?.length || !analysis.lines.every((l) => l.status === 'matched' && l.confirmed === true)) return { ok: false, error: 'lines-not-confirmed' };
  if (!customerId || !number || !date) return { ok: false, error: 'invalid-order' };
  const lines = analysis.lines.map((l) => ({ id: makeId ? makeId() : newId('line-'), code: l.code, name: l.nameFr, nameAr: l.nameAr, nameFr: l.nameFr, quantity: num(l.quantity), price: roundMoney(l.price) }));
  return { ok: true, order: { id: makeId ? makeId() : newId('order-'), number, date, customerId, lines, total: roundMoney(lines.reduce((s, l) => s + l.quantity * l.price, 0)), status: 'draft', source: 'whatsapp-manual', whatsappAnalysisId: analysis.id || null, createdAt: now || new Date().toISOString(), createdBy: actor?.username || null } };
}
export function activityEntry({ type, entity, entityId, actor, details = {}, now, makeId }) {
  return { id: makeId ? makeId() : newId('activity-'), type, entity, entityId: entityId || null, actorId: actor?.id || null, actorUsername: actor?.username || null, details, at: now || new Date().toISOString() };
}
