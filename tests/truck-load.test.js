import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TRUCK_LOADS_KEY, buildTruckLoad, cancelTruckLoad, settleTruckLoad,
  tourCashOn, truckLoadSummary,
} from '../src/lib/truck-load.js';
import { buildTruckLoadHtml } from '../src/lib/print-documents.js';
import { canWriteKey } from '../src/lib/access.js';
import { isKnownStorageKey } from '../src/lib/phase4.js';
import { collectChanges, emptySyncState, validateSyncEvent } from '../src/lib/sync.js';
import { cashSummary } from '../src/lib/sales.js';

const catalog = [
  { id: 'p1', code: 'LAIT-01', nameAr: 'حليب كامل', nameFr: 'Lait entier', approvedPrice: 135, status: 'active', unit: 'Carton' },
  { id: 'p2', code: 'YAOURT-01', nameAr: 'ياغورت', nameFr: 'Yaourt', approvedPrice: 60, status: 'active', unit: 'Carton' },
  { id: 'p3', code: 'OLD-01', nameAr: 'قديم', nameFr: 'Ancien', approvedPrice: 10, status: 'inactive' },
];
const driver = { id: 'd1', name: 'يوسف البائع', phone: '0550000000' };
const vehicle = { id: 'v1', registration: '12345-116-06', label: 'Camion frigo' };
const actor = { username: 'houari', role: 'sales' };
let seq = 0;
const makeId = () => `id-${++seq}`;

function makeLoad() {
  const result = buildTruckLoad({
    lines: [
      { code: 'LAIT-01', quantity: 10 },
      { code: 'YAOURT-01', quantity: 20 },
      { code: 'LAIT-01', quantity: 5 }, // duplicate code merges
    ],
    catalog, driver, vehicle, date: '2026-12-16', loads: [], actor, makeId,
  });
  assert.equal(result.ok, true);
  return result.load;
}

test('truck load: approved prices locked, duplicates merged, CHG number', () => {
  const load = makeLoad();
  assert.equal(load.number, 'CHG-2026-0001');
  assert.equal(load.status, 'on-tour');
  assert.equal(load.lines.length, 2);
  assert.equal(load.lines[0].quantity, 15);
  assert.equal(load.lines[0].price, 135);
  assert.equal(load.total, 15 * 135 + 20 * 60);
  const next = buildTruckLoad({ lines: [{ code: 'LAIT-01', quantity: 1 }], catalog, driver, vehicle, date: '2026-12-16', loads: [load], actor, makeId });
  assert.equal(next.load.number, 'CHG-2026-0002');
});

test('truck load: refuses missing seller/vehicle and unknown, inactive or mispriced products', () => {
  assert.equal(buildTruckLoad({ lines: [{ code: 'LAIT-01', quantity: 1 }], catalog, vehicle }).error, 'missing-driver');
  assert.equal(buildTruckLoad({ lines: [{ code: 'LAIT-01', quantity: 1 }], catalog, driver }).error, 'missing-vehicle');
  assert.equal(buildTruckLoad({ lines: [{ code: 'NOPE', quantity: 1 }], catalog, driver, vehicle }).error, 'invalid-lines');
  assert.equal(buildTruckLoad({ lines: [{ code: 'OLD-01', quantity: 1 }], catalog, driver, vehicle }).error, 'invalid-lines');
  assert.equal(buildTruckLoad({ lines: [{ code: 'LAIT-01', quantity: 1, price: 100 }], catalog, driver, vehicle }).error, 'invalid-lines');
  assert.equal(buildTruckLoad({ lines: [], catalog, driver, vehicle }).error, 'invalid-lines');
});

test('settlement: sold per product, remaining returns, cash + debts account the sold value', () => {
  const load = makeLoad();
  const result = settleTruckLoad(load, {
    soldByCode: { 'LAIT-01': 12, 'YAOURT-01': 20 },
    cashCollected: 2000,
    debtAllocations: [{ customerId: 'c1', customerName: 'محل النور', amount: 820 }],
    date: '2026-12-16', invoices: [], actor, makeId,
  });
  assert.equal(result.ok, true);
  assert.equal(result.soldValue, 12 * 135 + 20 * 60); // 2820
  assert.equal(result.returnedValue, 3 * 135);
  assert.equal(result.shortage, 0);
  const settled = result.load;
  assert.equal(settled.status, 'settled');
  assert.equal(settled.lines[0].soldQuantity, 12);
  assert.equal(settled.lines[0].returnedQuantity, 3);
  assert.equal(settled.lines[1].returnedQuantity, 0);
  // Debt becomes an ordinary approved invoice with NO product lines, so
  // quantities are never deducted twice in administration.
  assert.equal(result.debtInvoices.length, 1);
  assert.equal(result.debtInvoices[0].number, 'FAC-2026-0001');
  assert.equal(result.debtInvoices[0].total, 820);
  assert.deepEqual(result.debtInvoices[0].lines, []);
  assert.equal(result.debtInvoices[0].source, 'tour-settlement');
  assert.equal(result.debtInvoices[0].tourLoadNumber, load.number);
  const summary = truckLoadSummary(settled);
  assert.equal(summary.soldValue, 2820);
  assert.equal(summary.returnedValue, 405);
});

test('settlement: sold above loaded, over-accounting and undocumented shortage are refused', () => {
  const load = makeLoad();
  const over = settleTruckLoad(load, { soldByCode: { 'LAIT-01': 16 }, cashCollected: 0 });
  assert.equal(over.ok, false);
  assert.equal(over.error, 'sold-exceeds-loaded');
  const overAccounted = settleTruckLoad(load, { soldByCode: { 'LAIT-01': 1 }, cashCollected: 9999 });
  assert.equal(overAccounted.error, 'over-accounted');
  const silent = settleTruckLoad(load, { soldByCode: { 'LAIT-01': 10 }, cashCollected: 1000 });
  assert.equal(silent.error, 'shortage-reason-required');
  assert.equal(silent.shortage, 350);
  const documented = settleTruckLoad(load, {
    soldByCode: { 'LAIT-01': 10 }, cashCollected: 1000,
    shortageReason: 'كسر علبتين في الطريق', date: '2026-12-16', actor, makeId,
  });
  assert.equal(documented.ok, true);
  assert.equal(documented.shortage, 350);
  assert.equal(documented.load.settlement.shortageReason, 'كسر علبتين في الطريق');
  const again = settleTruckLoad(documented.load, { soldByCode: {} });
  assert.equal(again.error, 'already-settled');
});

test('settlement: debt invoice numbers continue the FAC sequence', () => {
  const load = makeLoad();
  const result = settleTruckLoad(load, {
    soldByCode: { 'LAIT-01': 10 }, cashCollected: 0,
    debtAllocations: [
      { customerId: 'c1', amount: 1000 },
      { customerId: 'c2', amount: 350 },
    ],
    date: '2026-12-16',
    invoices: [{ id: 'i9', number: 'FAC-2026-0007', total: 1, lines: [] }],
    actor, makeId,
  });
  assert.deepEqual(result.debtInvoices.map((i) => i.number), ['FAC-2026-0008', 'FAC-2026-0009']);
});

test('cancellation: documented, only before settlement', () => {
  const load = makeLoad();
  assert.equal(cancelTruckLoad([load], load.id, { reason: '' }).error, 'reason-required');
  const cancelled = cancelTruckLoad([load], load.id, { reason: 'أُلغيت الجولة', actor });
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.load.status, 'cancelled');
  assert.equal(settleTruckLoad(cancelled.load, { soldByCode: {} }).error, 'load-cancelled');
  const settled = settleTruckLoad(load, { soldByCode: {}, cashCollected: 0, date: '2026-12-16', actor, makeId }).load;
  assert.equal(cancelTruckLoad([settled], load.id, { reason: 'x' }).error, 'already-settled');
});

test('printable voucher: blank sold/remaining columns before settlement, filled after', () => {
  const load = makeLoad();
  const ar = buildTruckLoadHtml({ load, language: 'ar' });
  assert.match(ar, /وصل تحميل البائع/);
  assert.match(ar, /المباع/);
  assert.match(ar, /المتبقي/);
  assert.match(ar, /يوسف البائع/);
  assert.match(ar, /12345-116-06/);
  assert.match(ar, /توقيع البائع المستلم/);
  assert.doesNotMatch(ar, /BON DE CHARGEMENT/);
  const fr = buildTruckLoadHtml({ load, language: 'fr' });
  assert.match(fr, /BON DE CHARGEMENT VENDEUR/);
  assert.match(fr, /Vendu/);
  assert.doesNotMatch(fr, /وصل تحميل/);
  const settled = settleTruckLoad(load, {
    soldByCode: { 'LAIT-01': 12 }, cashCollected: 1620, date: '2026-12-16', actor, makeId,
  }).load;
  const settledHtml = buildTruckLoadHtml({ load: settled, language: 'ar' });
  assert.match(settledHtml, /قيمة المباع/);
  assert.match(settledHtml, /المحصّل نقدًا/);
});

test('sync: settled load sends sold/returned as pending imports, unsettled sends nothing', () => {
  const load = makeLoad();
  const unsettled = collectChanges({
    post: 'sales', data: { [TRUCK_LOADS_KEY]: [load] },
    state: emptySyncState('dev1'), outbox: [], conflicts: [],
  });
  assert.equal(unsettled.created.filter((e) => e.collection === TRUCK_LOADS_KEY).length, 0);

  const settled = settleTruckLoad(load, {
    soldByCode: { 'LAIT-01': 12, 'YAOURT-01': 20 }, cashCollected: 2820,
    date: '2026-12-16', actor, makeId,
  }).load;
  const result = collectChanges({
    post: 'sales', data: { [TRUCK_LOADS_KEY]: [settled] },
    state: emptySyncState('dev1'), outbox: [], conflicts: [],
  });
  const events = result.created.filter((e) => e.collection === TRUCK_LOADS_KEY);
  const sale = events.find((e) => e.type === 'stock.sale');
  const ret = events.find((e) => e.type === 'stock.return');
  assert.deepEqual(sale.lines.sort((a, b) => a.code.localeCompare(b.code)),
    [{ code: 'LAIT-01', quantity: 12 }, { code: 'YAOURT-01', quantity: 20 }]);
  assert.deepEqual(ret.lines, [{ code: 'LAIT-01', quantity: 3 }]);
  assert.equal(sale.sourceNumber, load.number);
  for (const event of events) assert.equal(validateSyncEvent(event), null);
});

test('storage key is known, sales-writable and viewer-proof; tour cash enters the cash box', () => {
  assert.equal(isKnownStorageKey(TRUCK_LOADS_KEY), true);
  assert.equal(canWriteKey('sales', TRUCK_LOADS_KEY), true);
  assert.equal(canWriteKey('owner', TRUCK_LOADS_KEY), true);
  assert.equal(canWriteKey('viewer', TRUCK_LOADS_KEY), false);
  assert.equal(canWriteKey('purchases', TRUCK_LOADS_KEY), false);
  const settled = settleTruckLoad(makeLoad(), {
    soldByCode: { 'LAIT-01': 10 }, cashCollected: 1350, date: '2026-12-16', actor, makeId,
  }).load;
  assert.equal(tourCashOn([settled], '2026-12-16'), 1350);
  assert.equal(tourCashOn([settled], '2026-12-17'), 0);
  const summary = cashSummary({
    session: { date: '2026-12-16', openingBalance: 1000, status: 'open' },
    payments: [], expenses: [], vouchers: [], tourCash: tourCashOn([settled], '2026-12-16'),
  });
  assert.equal(summary.theoretical, 2350);
});
