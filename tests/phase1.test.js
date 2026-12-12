import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allocateLots, escapeHtml, invoiceBalance, isExpiredLot } from '../src/lib/phase1.js';

const TODAY = '2026-12-11';

test('FEFO deducts earliest expiry first regardless of array order', () => {
  const lots = [
    { id: 1, code: 'LAIT', lot: 'NEW', expiry: '2027-02-01', receivedAt: '2026-12-10', remaining: 10 },
    { id: 2, code: 'LAIT', lot: 'OLD', expiry: '2026-12-20', receivedAt: '2026-12-01', remaining: 4 },
    { id: 3, code: 'LAIT', lot: 'MID', expiry: '2027-01-05', receivedAt: '2026-12-05', remaining: 6 },
  ];
  const result = allocateLots(lots, { code: 'LAIT', quantity: 7, policy: 'FEFO', today: TODAY });
  assert.equal(result.ok, true);
  assert.deepEqual(
    result.allocations.map((a) => [a.lot, a.quantity]),
    [['OLD', 4], ['MID', 3]],
  );
  assert.equal(result.nextLots.find((l) => l.id === 1).remaining, 10);
  assert.equal(result.nextLots.find((l) => l.id === 2).remaining, 0);
  assert.equal(result.nextLots.find((l) => l.id === 3).remaining, 3);
  // Input is not mutated.
  assert.equal(lots[1].remaining, 4);
});

test('FIFO deducts earliest receipt first', () => {
  const lots = [
    { id: 1, code: 'LAIT', lot: 'LATER-RECEIPT', expiry: '2026-12-15', receivedAt: '2026-12-09', remaining: 5 },
    { id: 2, code: 'LAIT', lot: 'EARLIER-RECEIPT', expiry: '2027-03-01', receivedAt: '2026-11-20', remaining: 5 },
  ];
  const result = allocateLots(lots, { code: 'LAIT', quantity: 3, policy: 'FIFO', today: TODAY });
  assert.equal(result.ok, true);
  assert.deepEqual(result.allocations.map((a) => a.lot), ['EARLIER-RECEIPT']);
});

test('expired lots are blocked from issuing', () => {
  const lots = [
    { id: 1, code: 'LAIT', lot: 'EXPIRED', expiry: '2026-12-01', receivedAt: '2026-11-01', remaining: 20 },
    { id: 2, code: 'LAIT', lot: 'FRESH', expiry: '2027-01-01', receivedAt: '2026-12-08', remaining: 3 },
  ];
  const tooMuch = allocateLots(lots, { code: 'LAIT', quantity: 5, today: TODAY });
  assert.equal(tooMuch.ok, false);
  assert.equal(tooMuch.available, 3);
  assert.equal(tooMuch.expiredQuantity, 20);
  assert.deepEqual(tooMuch.allocations, []);

  const ok = allocateLots(lots, { code: 'LAIT', quantity: 3, today: TODAY });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.allocations.map((a) => a.lot), ['FRESH']);
  assert.equal(ok.nextLots.find((l) => l.id === 1).remaining, 20);
});

test('a lot expiring today is not yet expired', () => {
  assert.equal(isExpiredLot({ expiry: TODAY }, TODAY), false);
  assert.equal(isExpiredLot({ expiry: '2026-12-10' }, TODAY), true);
  assert.equal(isExpiredLot({ expiry: '' }, TODAY), false);
  const lots = [{ id: 1, code: 'LAIT', lot: 'TODAY', expiry: TODAY, receivedAt: '2026-12-01', remaining: 2 }];
  assert.equal(allocateLots(lots, { code: 'LAIT', quantity: 2, today: TODAY }).ok, true);
});

test('stocktake allocation may include expired lots, still FEFO', () => {
  const lots = [
    { id: 1, code: 'LAIT', lot: 'FRESH', expiry: '2027-01-01', receivedAt: '2026-12-08', remaining: 5 },
    { id: 2, code: 'LAIT', lot: 'EXPIRED', expiry: '2026-12-01', receivedAt: '2026-11-01', remaining: 5 },
  ];
  const result = allocateLots(lots, { code: 'LAIT', quantity: 6, today: TODAY, allowExpired: true });
  assert.equal(result.ok, true);
  assert.deepEqual(
    result.allocations.map((a) => [a.lot, a.quantity]),
    [['EXPIRED', 5], ['FRESH', 1]],
  );
});

test('invalid quantities and other products are rejected/ignored', () => {
  const lots = [
    { id: 1, code: 'LAIT', lot: 'A', expiry: '2027-01-01', remaining: 5 },
    { id: 2, code: 'FROMAGE', lot: 'B', expiry: '2027-01-01', remaining: 50 },
  ];
  assert.equal(allocateLots(lots, { code: 'LAIT', quantity: 0, today: TODAY }).ok, false);
  assert.equal(allocateLots(lots, { code: 'LAIT', quantity: 'x', today: TODAY }).ok, false);
  assert.equal(allocateLots(lots, { code: 'LAIT', quantity: 6, today: TODAY }).available, 5);
});

test('escapeHtml neutralizes markup in user data', () => {
  assert.equal(
    escapeHtml('<script>alert("x")</script>'),
    '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;',
  );
  assert.equal(escapeHtml("A & B 'quoted'"), 'A &amp; B &#39;quoted&#39;');
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(undefined), '');
  assert.equal(escapeHtml(42), '42');
  assert.equal(escapeHtml('زبون عادي'), 'زبون عادي');
});

test('invoice balance deducts payments and credit notes', () => {
  const invoice = { id: 7, total: 10000 };
  const payments = [
    { invoiceId: 7, amount: 4000 },
    { invoiceId: 99, amount: 5000 },
  ];
  const creditNotes = [{ invoiceId: '7', total: 2500 }];
  assert.equal(invoiceBalance(invoice, payments, creditNotes), 3500);
  // Fully settled by a credit note alone.
  assert.equal(invoiceBalance(invoice, [], [{ invoiceId: 7, total: 10000 }]), 0);
  // Never negative.
  assert.equal(invoiceBalance(invoice, [{ invoiceId: 7, amount: 20000 }], []), 0);
});
