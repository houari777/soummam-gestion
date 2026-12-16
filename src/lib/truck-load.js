// Truck load voucher + end-of-tour settlement (pure, node:test covered).
//
// Workflow Houari asked for: in the morning ALL goods handed to the seller
// riding with the truck go on ONE loading voucher (bon de chargement) at
// approved prices, printed with blank "sold" / "remaining" columns the
// seller fills in on paper during the tour. In the evening the settlement
// (retour de tournée) records, per product, the sold quantity; the
// remaining quantity is what comes back. Sold value must be fully
// accounted: cash collected + customer debts + documented shortage.
//
// Stock rules are unchanged: nothing here deducts administration stock.
// A settled load reaches administration as pending stock.sale (sold
// quantities) and stock.return (returned quantities) imports through the
// LAN sync engine; only an administration manager confirming them moves
// stock (lib/admin.js). Customer debts become ordinary approved sales
// invoices with no product lines, so quantities are never counted twice.
import { isCancelled } from './phase3.js';
import { newId, roundMoney, todayAlgiers } from './phase5.js';
import { nextDocumentNumber, validateOrderAgainstCatalog } from './sales.js';

export const TRUCK_LOADS_KEY = 'soummam-truck-loads-v1';

const num = (v) => Number(v) || 0;
const qty = (v) => Math.round(num(v) * 100) / 100;

/** Merge duplicate product codes so each product has one voucher line. */
function mergeLines(lines = []) {
  const byCode = new Map();
  for (const line of lines) {
    const code = String(line.code || '');
    const existing = byCode.get(code);
    if (existing) existing.quantity = qty(existing.quantity + num(line.quantity));
    else byCode.set(code, { ...line, quantity: qty(line.quantity) });
  }
  return [...byCode.values()];
}

/**
 * Build a loading voucher. Lines are priced from the administration
 * catalogue only (approved prices, locked); unknown/unpriced/inactive
 * products are refused exactly like orders.
 */
export function buildTruckLoad({ lines = [], catalog = [], driver, vehicle, date = todayAlgiers(), loads = [], actor, now, makeId } = {}) {
  if (!driver?.id || !String(driver.name || '').trim()) return { ok: false, error: 'missing-driver' };
  if (!vehicle?.id || !(vehicle.registration || vehicle.label)) return { ok: false, error: 'missing-vehicle' };
  if (!date) return { ok: false, error: 'missing-date' };
  const priced = validateOrderAgainstCatalog(mergeLines(lines), catalog);
  if (!priced.ok) return { ok: false, error: 'invalid-lines', errors: priced.errors };
  const merged = mergeLines(priced.lines);
  const load = {
    id: makeId ? makeId() : newId('load-'),
    number: nextDocumentNumber(loads, 'CHG', date),
    date,
    driverId: driver.id,
    driverName: driver.name,
    driverPhone: driver.phone || '',
    vehicleId: vehicle.id,
    vehicleLabel: vehicle.registration || vehicle.label,
    lines: merged.map((l) => ({
      id: makeId ? makeId() : newId('load-line-'),
      code: l.code, name: l.name, nameAr: l.nameAr, nameFr: l.nameFr,
      unit: l.unit || '', quantity: qty(l.quantity), price: roundMoney(l.price),
      soldQuantity: null, returnedQuantity: null,
    })),
    total: roundMoney(merged.reduce((s, l) => s + qty(l.quantity) * roundMoney(l.price), 0)),
    status: 'on-tour',
    settlement: null,
    createdAt: now || new Date().toISOString(),
    createdBy: actor?.username || null,
  };
  return { ok: true, load };
}

export function truckLoadSummary(load) {
  const lines = load?.lines || [];
  const loadedValue = roundMoney(lines.reduce((s, l) => s + qty(l.quantity) * roundMoney(l.price), 0));
  const settled = Boolean(load?.settlement);
  const soldValue = settled
    ? roundMoney(lines.reduce((s, l) => s + qty(l.soldQuantity) * roundMoney(l.price), 0)) : null;
  const returnedValue = settled
    ? roundMoney(lines.reduce((s, l) => s + qty(l.returnedQuantity) * roundMoney(l.price), 0)) : null;
  return { loadedValue, soldValue, returnedValue, settled };
}

/**
 * Settle a load at end of tour.
 * soldByCode: { [code]: soldQuantity } — remaining = loaded − sold.
 * cashCollected + debtAllocations[].amount + shortage must equal the
 * sold value; a shortage > 0 needs a written reason (documented, never
 * silent). Returns the settled load plus debt invoice drafts (one per
 * customer allocation, no product lines: quantities travel once, through
 * the settled load itself).
 */
export function settleTruckLoad(load, {
  soldByCode = {}, cashCollected = 0, debtAllocations = [],
  shortageReason = '', date = todayAlgiers(), invoices = [], actor, now, makeId,
} = {}) {
  if (!load?.id) return { ok: false, error: 'missing-load' };
  if (isCancelled(load)) return { ok: false, error: 'load-cancelled' };
  if (load.settlement) return { ok: false, error: 'already-settled' };
  const lines = [];
  for (const line of load.lines || []) {
    const sold = qty(soldByCode[line.code] ?? 0);
    if (!(sold >= 0)) return { ok: false, error: 'invalid-sold', code: line.code };
    if (sold > qty(line.quantity)) return { ok: false, error: 'sold-exceeds-loaded', code: line.code, loaded: qty(line.quantity), sold };
    lines.push({ ...line, soldQuantity: sold, returnedQuantity: qty(line.quantity - sold) });
  }
  const soldValue = roundMoney(lines.reduce((s, l) => s + l.soldQuantity * roundMoney(l.price), 0));
  const returnedValue = roundMoney(lines.reduce((s, l) => s + l.returnedQuantity * roundMoney(l.price), 0));
  const cash = roundMoney(cashCollected);
  if (!(cash >= 0)) return { ok: false, error: 'invalid-cash' };
  const allocations = debtAllocations
    .map((a) => ({ customerId: a.customerId, customerName: a.customerName || '', amount: roundMoney(a.amount) }))
    .filter((a) => a.amount > 0);
  if (allocations.some((a) => !a.customerId)) return { ok: false, error: 'debt-missing-customer' };
  const debtTotal = roundMoney(allocations.reduce((s, a) => s + a.amount, 0));
  const shortage = roundMoney(soldValue - cash - debtTotal);
  if (shortage < 0) return { ok: false, error: 'over-accounted', soldValue, cash, debtTotal };
  if (shortage > 0 && !String(shortageReason).trim()) {
    return { ok: false, error: 'shortage-reason-required', shortage, soldValue, cash, debtTotal };
  }
  const at = now || new Date().toISOString();
  const settledLoad = {
    ...load,
    lines,
    status: 'settled',
    settlement: {
      date, soldValue, returnedValue, cashCollected: cash, debtTotal,
      shortage, shortageReason: shortage > 0 ? String(shortageReason).trim() : '',
      allocations, settledAt: at, settledBy: actor?.username || null,
    },
  };
  // One approved debt invoice per customer allocation. Numbers continue
  // the ordinary FAC sequence; lines stay empty on purpose (see header).
  const known = [...invoices];
  const debtInvoices = allocations.map((a) => {
    const invoice = {
      id: makeId ? makeId() : newId('invoice-'),
      number: nextDocumentNumber(known, 'FAC', date),
      date,
      customerId: a.customerId,
      lines: [],
      total: a.amount,
      discount: 0,
      status: 'approved',
      approvedAt: at,
      source: 'tour-settlement',
      tourLoadId: load.id,
      tourLoadNumber: load.number,
      descriptionAr: `دين جولة — وصل التحميل ${load.number} (${load.driverName})`,
      descriptionFr: `Dette de tournée — bon de chargement ${load.number} (${load.driverName})`,
      createdAt: at,
      createdBy: actor?.username || null,
    };
    known.push(invoice);
    return invoice;
  });
  return { ok: true, load: settledLoad, debtInvoices, soldValue, returnedValue, cash, debtTotal, shortage };
}

/** Documented cancellation; only before settlement. */
export function cancelTruckLoad(loads = [], loadId, { reason = '', actor, now } = {}) {
  const load = loads.find((l) => String(l.id) === String(loadId));
  if (!load) return { ok: false, error: 'not-found' };
  if (isCancelled(load)) return { ok: false, error: 'already-cancelled' };
  if (load.settlement) return { ok: false, error: 'already-settled' };
  if (!String(reason).trim()) return { ok: false, error: 'reason-required' };
  const at = now || new Date().toISOString();
  const cancelled = {
    ...load, status: 'cancelled', cancelledAt: at,
    cancellationReason: String(reason).trim(), cancelledBy: actor?.username || null,
  };
  return { ok: true, load: cancelled, loads: loads.map((l) => (String(l.id) === String(loadId) ? cancelled : l)) };
}

/** Cash handed in at tour settlements on a given day (for the cash box). */
export function tourCashOn(loads = [], date) {
  return roundMoney(loads
    .filter((l) => l.settlement?.date === date && !isCancelled(l))
    .reduce((s, l) => s + num(l.settlement.cashCollected), 0));
}
