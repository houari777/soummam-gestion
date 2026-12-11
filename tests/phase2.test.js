import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  readData, readResult, writeData, writeMany, getDataIssues, clearDataIssues,
} from '../src/lib/data.js';
import {
  validatePurchaseInvoice, validateSalesOrder, validateProduct, productUsage,
  creditNoteSplit, returnLinesTotal, orderAlreadyRouted, routeResourceConflict,
  validateDeliveredLines, planRouteCollectionPosting, computeInvoiceTax,
  validateInvoiceSettings, validateDocumentDate,
} from '../src/lib/phase2.js';
import { allocateLots, invoiceBalance } from '../src/lib/phase1.js';

const TODAY = '2026-12-11';

function fakeStorage(initial = {}, failOnKey = null) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      if (k === failOnKey) throw new Error('quota');
      map.set(k, String(v));
    },
    removeItem: (k) => map.delete(k),
  };
}

// ---------- 1. Data layer: corruption is quarantined, never silent ----------

test('corrupt JSON is quarantined and reported, fallback returned', () => {
  clearDataIssues();
  const storage = fakeStorage({ 'soummam-stock-lots-v1': '{not json' });
  const result = readResult('soummam-stock-lots-v1', [], storage);
  assert.equal(result.ok, false);
  assert.equal(result.corrupt, true);
  assert.deepEqual(result.value, []);
  const quarantine = JSON.parse(storage.map.get('soummam-stock-lots-v1.corrupt'));
  assert.equal(quarantine.raw, '{not json');
  assert.equal(getDataIssues().length, 1);
  assert.equal(getDataIssues()[0].key, 'soummam-stock-lots-v1');
  // Original corrupt value is left in place, not overwritten.
  assert.equal(storage.map.get('soummam-stock-lots-v1'), '{not json');
});

test('wrong shape (object instead of collection, primitive items) is corruption', () => {
  clearDataIssues();
  const storage = fakeStorage({
    a: JSON.stringify({ not: 'an array' }),
    b: JSON.stringify([1, 2, 3]),
    c: JSON.stringify([{ id: 1 }]),
    d: JSON.stringify({ sellerName: 'X' }),
  });
  assert.equal(readResult('a', [], storage).corrupt, true);
  assert.equal(readResult('b', [], storage).corrupt, true);
  assert.deepEqual(readData('c', [], storage), [{ id: 1 }]);
  assert.deepEqual(readData('d', {}, storage), { sellerName: 'X' });
  assert.equal(readResult('missing', [], storage).ok, true);
});

test('writeMany is all-or-nothing with rollback', () => {
  const storage = fakeStorage({ lots: '["old"]', invoices: '["old"]' }, 'invoices');
  const ok = writeMany([['lots', [{ id: 1 }]], ['invoices', [{ id: 2 }]]], storage);
  assert.equal(ok, false);
  assert.equal(storage.map.get('lots'), '["old"]');
  assert.equal(storage.map.get('invoices'), '["old"]');

  const storage2 = fakeStorage({}, 'b');
  assert.equal(writeMany([['a', [{ id: 1 }]], ['b', [{ id: 2 }]]], storage2), false);
  assert.equal(storage2.map.has('a'), false); // newly created key rolled back

  const storage3 = fakeStorage();
  assert.equal(writeMany([['a', [{ id: 1 }]], ['b', [{ id: 2 }]]], storage3), true);
  assert.equal(writeData('x', { ok: true }, storage3), true);
});

// ---------- 5. Validation: duplicates, dates, prices, barcode, usage ----------

test('purchase invoice: duplicate number per supplier, future date, expiry, prices', () => {
  const invoices = [{ number: 'FA-1', supplierId: 's1' }];
  const base = { form: { number: 'FA-2', supplierId: 's1', date: TODAY }, lines: [{ code: 'LAIT', quantity: 2, price: 100, expiry: '2027-01-01' }], invoices, today: TODAY };
  assert.deepEqual(validatePurchaseInvoice(base), []);
  assert.ok(validatePurchaseInvoice({ ...base, form: { ...base.form, number: ' fa-1 ' } }).includes('duplicate-number'));
  // Same number from another supplier is legitimate.
  assert.deepEqual(validatePurchaseInvoice({ ...base, form: { ...base.form, number: 'FA-1', supplierId: 's2' } }), []);
  assert.ok(validatePurchaseInvoice({ ...base, form: { ...base.form, date: '2026-12-12' } }).includes('future-date'));
  assert.ok(validatePurchaseInvoice({ ...base, lines: [{ code: 'LAIT', quantity: 1, price: 0 }] }).includes('line-invalid-price'));
  assert.ok(validatePurchaseInvoice({ ...base, lines: [{ code: 'LAIT', quantity: -1, price: 10 }] }).includes('line-invalid-quantity'));
  assert.ok(validatePurchaseInvoice({ ...base, lines: [{ code: 'LAIT', quantity: 1, price: 10, expiry: TODAY }] }).includes('expiry-before-invoice'));
});

test('sales order: duplicate number, future date, zero price rejected', () => {
  const orders = [{ number: 'CMD-1' }];
  const base = { form: { number: 'CMD-2', customerId: 'c1', date: TODAY }, lines: [{ code: 'LAIT', name: 'Lait', quantity: 1, price: 150 }], orders, today: TODAY };
  assert.deepEqual(validateSalesOrder(base), []);
  assert.ok(validateSalesOrder({ ...base, form: { ...base.form, number: 'cmd-1' } }).includes('duplicate-number'));
  assert.ok(validateSalesOrder({ ...base, lines: [{ code: 'LAIT', name: 'Lait', quantity: 1, price: 0 }] }).includes('line-invalid-price'));
  assert.ok(validateSalesOrder({ ...base, form: { ...base.form, date: '2027-01-01' } }).includes('future-date'));
});

test('product: duplicate barcode/code and non-positive prices rejected', () => {
  const products = [{ id: 1, code: 'LAIT', barcode: '6190001' }];
  assert.deepEqual(validateProduct({ form: { code: 'FROMAGE', barcode: '6190002', name: 'Fromage', referencePrice: '200' }, products }), []);
  assert.ok(validateProduct({ form: { code: 'X', barcode: '6190001', name: 'X' }, products }).includes('duplicate-barcode'));
  assert.ok(validateProduct({ form: { code: 'lait', name: 'X' }, products }).includes('duplicate-code'));
  assert.ok(validateProduct({ form: { code: 'X', name: 'X', referencePrice: '-5' }, products }).includes('invalid-price'));
  // Editing itself is allowed.
  assert.deepEqual(validateProduct({ form: { code: 'LAIT', barcode: '6190001', name: 'Lait' }, products, editingId: 1 }), []);
});

test('product usage blocks deletion of referenced products', () => {
  const usage = productUsage({ code: 'LAIT' }, {
    lots: [{ code: 'LAIT' }],
    purchaseInvoices: [{ lines: [{ product: { code: 'LAIT' } }] }],
    orders: [{ lines: [{ code: 'AUTRE' }] }],
    salesInvoices: [],
    returns: [],
    movements: [{ code: 'lait' }],
  });
  assert.deepEqual(usage, ['stock-lots', 'purchase-invoices', 'stock-movements']);
  assert.deepEqual(productUsage({ code: 'NEUF' }, {}), []);
});

test('document dates: invalid and future rejected, route planning bounded', () => {
  assert.equal(validateDocumentDate('2026-02-30', { today: TODAY }), 'invalid-date');
  assert.equal(validateDocumentDate('2026-12-12', { today: TODAY }), 'future-date');
  assert.equal(validateDocumentDate(TODAY, { today: TODAY }), null);
  assert.equal(validateDocumentDate('2027-06-01', { today: TODAY, allowFutureDays: 366 }), null);
  assert.equal(validateDocumentDate('2028-06-01', { today: TODAY, allowFutureDays: 366 }), 'future-date');
});

// ---------- 4. Credit notes never exceed balance; refund is explicit ----------

test('credit note split caps at balance and tracks refund due', () => {
  assert.deepEqual(creditNoteSplit(2500, 6000), { creditAmount: 2500, refundDue: 0, total: 2500 });
  assert.deepEqual(creditNoteSplit(8000, 6000), { creditAmount: 6000, refundDue: 2000, total: 8000 });
  assert.deepEqual(creditNoteSplit(5000, 0), { creditAmount: 0, refundDue: 5000, total: 5000 });
});

test('return totals ignore negative/invalid lines', () => {
  const lines = [
    { quantity: 2, unitPrice: 100 },
    { quantity: -3, unitPrice: 100 },
    { quantity: 0, unitPrice: 100 },
    { quantity: 1, unitPrice: 50 },
  ];
  assert.equal(returnLinesTotal(lines), 250);
});

// ---------- 3. Routes: no double routing, no resource clash, collections ----------

test('order cannot be routed twice; failed delivery may be retried', () => {
  const routes = [{ id: 1, status: 'Planifiée', stops: [{ orderId: 10, status: 'À livrer' }] }];
  assert.equal(orderAlreadyRouted(routes, 10), true);
  assert.equal(orderAlreadyRouted(routes, 11), false);
  const failed = [{ id: 1, status: 'Terminée', stops: [{ orderId: 10, status: 'Échec' }] }];
  assert.equal(orderAlreadyRouted(failed, 10), false);
  const delivered = [{ id: 1, status: 'Terminée', stops: [{ orderId: 10, status: 'Livré' }] }];
  assert.equal(orderAlreadyRouted(delivered, 10), true);
});

test('driver/vehicle cannot be double-booked on open routes the same day', () => {
  const routes = [{ id: 1, date: TODAY, driverId: 'd1', vehicleId: 'v1', status: 'Planifiée' }];
  assert.deepEqual(routeResourceConflict(routes, { date: TODAY, driverId: 'd1', vehicleId: 'v2' }), { driver: true, vehicle: false });
  assert.deepEqual(routeResourceConflict(routes, { date: TODAY, driverId: 'd2', vehicleId: 'v1' }), { driver: false, vehicle: true });
  const finished = [{ ...routes[0], status: 'Terminée' }];
  assert.deepEqual(routeResourceConflict(finished, { date: TODAY, driverId: 'd1', vehicleId: 'v1' }), { driver: false, vehicle: false });
});

test('delivered quantities: negative and over-ordered rejected unless confirmed', () => {
  assert.deepEqual(validateDeliveredLines([{ ordered: 10, delivered: 10 }]), []);
  assert.ok(validateDeliveredLines([{ ordered: 10, delivered: -1 }]).includes('delivered-invalid'));
  assert.ok(validateDeliveredLines([{ ordered: 10, delivered: 12 }]).includes('delivered-over-ordered'));
  assert.deepEqual(validateDeliveredLines([{ ordered: 10, delivered: 12 }], { allowOverDelivery: true }), []);
});

test('route collection posts to invoice payments exactly once', () => {
  const invoice = { id: 50, number: 'FAC-CMD-1', orderId: 10, customerId: 'c1', total: 10000 };
  const route = {
    id: 1, number: 'TR-1', date: TODAY,
    stops: [{ id: 100, orderId: 10, orderNumber: 'CMD-1', status: 'Livré', collected: '4000', paymentMethod: 'Espèces' }],
  };
  let n = 0;
  const plan = planRouteCollectionPosting(route, { invoices: [invoice], payments: [], creditNotes: [], makeId: () => 900 + n++ });
  assert.equal(plan.ok, true);
  assert.equal(plan.paymentsToCreate.length, 1);
  assert.equal(plan.paymentsToCreate[0].amount, 4000);
  assert.equal(plan.paymentsToCreate[0].source, 'delivery-route');
  assert.equal(plan.nextRoute.stops[0].collectionPaymentId, 900);
  assert.equal(invoiceBalance(invoice, plan.paymentsToCreate, []), 6000);
  // Re-posting the same route creates nothing (idempotent).
  const again = planRouteCollectionPosting(plan.nextRoute, { invoices: [invoice], payments: plan.paymentsToCreate, creditNotes: [] });
  assert.equal(again.ok, true);
  assert.equal(again.paymentsToCreate.length, 0);
});

test('route collection refused without invoice, over balance, or undelivered', () => {
  const invoice = { id: 50, number: 'FAC-1', orderId: 10, customerId: 'c1', total: 3000 };
  const mk = (stop) => ({ id: 1, number: 'TR-1', date: TODAY, stops: [stop] });
  const base = { id: 100, orderId: 10, orderNumber: 'CMD-1', status: 'Livré', collected: '1000', paymentMethod: 'Espèces' };
  assert.equal(planRouteCollectionPosting(mk(base), { invoices: [] }).errors[0].code, 'collection-no-invoice');
  assert.equal(planRouteCollectionPosting(mk({ ...base, collected: '4000' }), { invoices: [invoice] }).errors[0].code, 'collection-over-balance');
  assert.equal(planRouteCollectionPosting(mk({ ...base, status: 'Échec' }), { invoices: [invoice] }).errors[0].code, 'collection-not-delivered');
  assert.equal(planRouteCollectionPosting(mk({ ...base, paymentMethod: 'Non payé' }), { invoices: [invoice] }).errors[0].code, 'collection-no-method');
  // A refused plan creates no payments at all.
  assert.deepEqual(planRouteCollectionPosting(mk({ ...base, collected: '4000' }), { invoices: [invoice] }).paymentsToCreate, []);
});

// ---------- 6. Fiscal invoice: defaults preserve totals exactly ----------

test('tax breakdown: zero rates preserve the historical total', () => {
  const tax = computeInvoiceTax(10000, {});
  assert.deepEqual([tax.ht, tax.tva, tax.timbre, tax.total, tax.configured], [10000, 0, 0, 10000, false]);
});

test('tax breakdown HT and TTC modes reconcile to the centime', () => {
  const ht = computeInvoiceTax(10000, { tvaRate: 19, timbreRate: 1, pricesIncludeTax: false });
  assert.deepEqual([ht.ht, ht.tva, ht.timbre, ht.total], [10000, 1900, 119, 12019]);
  const ttc = computeInvoiceTax(11900, { tvaRate: 19, timbreRate: 0, pricesIncludeTax: true });
  assert.deepEqual([ttc.ht, ttc.tva, ttc.total], [10000, 1900, 11900]);
  assert.equal(Math.round((ht.ht + ht.tva + ht.timbre) * 100), Math.round(ht.total * 100));
  assert.ok(validateInvoiceSettings({ tvaRate: 150 }).length > 0);
  assert.deepEqual(validateInvoiceSettings({ tvaRate: 19, timbreRate: 1 }), []);
});

// ---------- Integrated scenario ----------

test('integrated: reception -> FEFO issue -> stocktake -> return -> route collection -> credit note', () => {
  const storage = fakeStorage();
  // Reception of two lots (as Purchases.receive writes them atomically).
  let lots = [
    { id: 'l1', code: 'LAIT', lot: 'A', expiry: '2026-12-20', receivedAt: '2026-12-01', remaining: 10, unitPrice: 100 },
    { id: 'l2', code: 'LAIT', lot: 'B', expiry: '2027-01-15', receivedAt: '2026-12-10', remaining: 10, unitPrice: 100 },
  ];
  assert.equal(writeMany([['lots', lots], ['invoices', [{ id: 1, number: 'FA-1' }]]], storage), true);

  // FEFO issue of 12 takes lot A fully, then 2 from B.
  const issue = allocateLots(lots, { code: 'LAIT', quantity: 12, today: TODAY });
  assert.equal(issue.ok, true);
  lots = issue.nextLots;
  assert.deepEqual(lots.map((l) => l.remaining), [0, 8]);

  // Stocktake finds 6 physically: negative delta of 2, FEFO incl. expired.
  const adjust = allocateLots(lots, { code: 'LAIT', quantity: 2, today: TODAY, allowExpired: true });
  lots = adjust.nextLots;
  assert.deepEqual(lots.map((l) => l.remaining), [0, 6]);

  // Sale invoice 10 000, route collects 4 000 on delivery.
  const invoice = { id: 50, number: 'FAC-CMD-1', orderId: 10, customerId: 'c1', total: 10000 };
  const route = { id: 1, number: 'TR-1', date: TODAY, stops: [{ id: 100, orderId: 10, orderNumber: 'CMD-1', status: 'Livré', collected: 4000, paymentMethod: 'Espèces' }] };
  const plan = planRouteCollectionPosting(route, { invoices: [invoice], payments: [], creditNotes: [], makeId: () => 900 });
  assert.equal(plan.ok, true);
  const payments = plan.paymentsToCreate;
  assert.equal(invoiceBalance(invoice, payments, []), 6000);

  // Customer returns goods worth 8 000: credit capped at 6 000 balance,
  // 2 000 explicitly refundable, balance settles to zero.
  const split = creditNoteSplit(returnLinesTotal([{ quantity: 80, unitPrice: 100 }, { quantity: -5, unitPrice: 100 }]), invoiceBalance(invoice, payments, []));
  assert.deepEqual(split, { creditAmount: 6000, refundDue: 2000, total: 8000 });
  const creditNotes = [{ id: 901, invoiceId: 50, total: split.creditAmount, refundDue: split.refundDue }];
  assert.equal(invoiceBalance(invoice, payments, creditNotes), 0);
});
