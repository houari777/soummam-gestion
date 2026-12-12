// Pure helpers for Phase 1 critical-safety fixes.
import { roundMoney } from './phase5.js';
// Kept free of React/localStorage so they can be unit-tested with node:test.

const HTML_ESCAPES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Escape user data before interpolating it into print HTML. */
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]);
}

/** A lot is expired when its expiry date is strictly before `today` (YYYY-MM-DD). */
export function isExpiredLot(lot, today) {
  return Boolean(lot?.expiry) && String(lot.expiry) < String(today);
}

function byExpiryThenReceipt(a, b) {
  const ae = a.expiry || '9999-12-31';
  const be = b.expiry || '9999-12-31';
  if (ae !== be) return ae.localeCompare(be);
  return String(a.receivedAt || '').localeCompare(String(b.receivedAt || ''));
}

function byReceiptThenExpiry(a, b) {
  const received = String(a.receivedAt || '').localeCompare(String(b.receivedAt || ''));
  if (received !== 0) return received;
  return byExpiryThenReceipt(a, b);
}

/**
 * Allocate `quantity` of product `code` across lots.
 *
 * - FEFO (default): earliest expiry first, then earliest receipt.
 * - FIFO: earliest receipt first, then earliest expiry.
 * - Expired lots are excluded unless `allowExpired` is true (used only for
 *   stocktake adjustments, which record what physically disappeared rather
 *   than issuing goods).
 *
 * Returns { ok, nextLots, allocations, available, expiredQuantity }.
 * Input lots are never mutated. When ok is false, nextLots is the input
 * array unchanged and allocations is empty.
 */
export function allocateLots(lots, { code, quantity, policy = 'FEFO', today, allowExpired = false } = {}) {
  const qty = Number(quantity);
  const all = Array.isArray(lots) ? lots : [];
  const matching = all.filter(
    (lot) => String(lot.code) === String(code) && Number(lot.remaining) > 0 && !lot.quarantined,
  );
  const expiredQuantity = matching
    .filter((lot) => isExpiredLot(lot, today))
    .reduce((sum, lot) => sum + Number(lot.remaining || 0), 0);
  const candidates = matching
    .filter((lot) => allowExpired || !isExpiredLot(lot, today))
    .sort(policy === 'FIFO' ? byReceiptThenExpiry : byExpiryThenReceipt);
  const available = candidates.reduce((sum, lot) => sum + Number(lot.remaining || 0), 0);

  if (!Number.isFinite(qty) || qty <= 0 || qty > available) {
    return { ok: false, nextLots: all, allocations: [], available, expiredQuantity };
  }

  let left = qty;
  const takes = new Map();
  const allocations = [];
  for (const lot of candidates) {
    if (left <= 0) break;
    const take = Math.min(Number(lot.remaining) || 0, left);
    if (take <= 0) continue;
    left -= take;
    takes.set(lot, take);
    allocations.push({
      lotId: lot.id,
      lot: lot.lot || '—',
      expiry: lot.expiry || '',
      quantity: take,
      unitPrice: Number(lot.unitPrice) || 0,
    });
  }

  const nextLots = all.map((lot) =>
    takes.has(lot) ? { ...lot, remaining: Number(lot.remaining) - takes.get(lot) } : lot,
  );
  return { ok: true, nextLots, allocations, available, expiredQuantity };
}

const isCancelledRecord = (record) => Boolean(record?.cancelledAt)
  || record?.status === 'Annulée' || record?.status === 'Annulé';

/**
 * Outstanding balance after payments AND credit notes.
 * Documented cancellations (Phase 3) are excluded: a cancelled invoice
 * owes nothing, a cancelled payment/credit note no longer settles it, so
 * cancelling a payment restores the balance exactly.
 */
export function invoiceBalance(invoice, payments = [], creditNotes = []) {
  if (!invoice || isCancelledRecord(invoice)) return 0;
  const paid = (payments || [])
    .filter((p) => String(p.invoiceId) === String(invoice.id) && !isCancelledRecord(p))
    .reduce((sum, p) => sum + Number(p.amount || 0), 0);
  const credited = (creditNotes || [])
    .filter((c) => String(c.invoiceId) === String(invoice.id) && !isCancelledRecord(c))
    .reduce((sum, c) => sum + Number(c.total || 0), 0);
  return roundMoney(Math.max(0, Number(invoice.total || 0) - paid - credited));
}
