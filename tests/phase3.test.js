import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AUDIT_KEY, can, canAccessModule, canAccessWorkspace, canWriteKey,
  setCurrentActor,
} from '../src/lib/access.js';
import {
  MAX_FAILED_ATTEMPTS, appendAudit, authenticate, buildAuditEntry, buildUser,
  cancelCreditNote, cancelCustomerReturn, cancelInvoice, cancelOrder,
  cancelPayment, cancelPurchaseInvoice, cancelRoute, cancelStockMovement,
  cancelSupplierReturn, filterAudit, hashPassword, isCancelled,
  registerFailedAttempt, sanitizeAuditDetails, validateNewUser,
  verifyPassword,
} from '../src/lib/phase3.js';
import { invoiceBalance } from '../src/lib/phase1.js';
import { readData, recordAudit, writeData, writeMany } from '../src/lib/data.js';

const NOW = '2026-12-11T10:00:00.000Z';
const owner = { id: 'u-owner', username: 'houari', role: 'owner' };
const sales = { id: 'u-sales', username: 'amine', role: 'sales' };
const purchases = { id: 'u-purch', username: 'yasmine', role: 'purchases' };
const viewer = { id: 'u-view', username: 'guest', role: 'viewer' };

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

// ---------------------------------------------------------- authentication ---

test('passwords are salted PBKDF2 hashes, never plain text', async () => {
  const credential = await hashPassword('correct horse battery', { iterations: 1000 });
  assert.equal(credential.algo, 'PBKDF2-SHA256');
  assert.ok(credential.salt.length >= 16);
  assert.ok(!JSON.stringify(credential).includes('correct horse'));
  assert.equal(await verifyPassword('correct horse battery', credential), true);
  assert.equal(await verifyPassword('wrong password', credential), false);
  const second = await hashPassword('correct horse battery', { iterations: 1000 });
  assert.notEqual(second.salt, credential.salt);
  assert.notEqual(second.hash, credential.hash);
});

test('new user validation: username shape, password length, duplicates', () => {
  const users = [{ username: 'amine.stock' }];
  assert.deepEqual(
    validateNewUser({ username: 'Amine.Stock', displayName: 'Amine', password: 'long-enough-1', role: 'sales', users }),
    ['duplicate-username'],
  );
  assert.ok(validateNewUser({ username: 'x', displayName: '', password: 'short', role: 'root', users })
    .includes('weak-password'));
  assert.deepEqual(
    validateNewUser({ username: 'yasmine', displayName: 'Yasmine', password: 'long-enough-1', role: 'purchases', users }),
    [],
  );
});

test('login succeeds, resets counters, and never exposes the credential', async () => {
  const user = await buildUser({
    username: 'Houari', displayName: 'Houari', password: 'owner-password-1', role: 'owner', now: NOW,
  });
  const result = await authenticate([user], 'houari', 'owner-password-1', Date.parse(NOW));
  assert.equal(result.ok, true);
  assert.equal(result.user.username, 'houari');
  assert.equal(result.user.credential, undefined);
  assert.equal(result.nextUsers[0].failedAttempts, 0);
  assert.equal(result.nextUsers[0].lastLoginAt, NOW);
});

test('failed logins lock the account with a doubling delay', async () => {
  const user = await buildUser({
    username: 'amine', displayName: 'Amine', password: 'sales-password-1', role: 'sales', now: NOW,
  });
  let users = [user];
  const start = Date.parse(NOW);
  for (let attempt = 1; attempt < MAX_FAILED_ATTEMPTS; attempt += 1) {
    const result = await authenticate(users, 'amine', 'wrong-password', start);
    assert.equal(result.ok, false);
    assert.equal(result.error, 'invalid-credentials');
    users = result.nextUsers;
  }
  const locking = await authenticate(users, 'amine', 'wrong-password', start);
  assert.equal(locking.error, 'account-locked');
  assert.ok(locking.retryAfterMs >= 5 * 60 * 1000);
  users = locking.nextUsers;
  // Even the right password is refused during the lockout.
  const during = await authenticate(users, 'amine', 'sales-password-1', start + 1000);
  assert.equal(during.ok, false);
  assert.equal(during.error, 'account-locked');
  // After the delay the right password works again.
  const after = await authenticate(users, 'amine', 'sales-password-1', start + locking.retryAfterMs + 1);
  assert.equal(after.ok, true);
  // Unknown user shares the generic error.
  const unknown = await authenticate(users, 'nobody', 'whatever-123', start);
  assert.equal(unknown.error, 'invalid-credentials');
  // Disabled accounts cannot sign in.
  const disabled = await authenticate([{ ...user, active: false }], 'amine', 'sales-password-1', start);
  assert.equal(disabled.error, 'account-disabled');
  // Lockout doubling is explicit in the pure helper.
  const again = registerFailedAttempt(
    { failedAttempts: MAX_FAILED_ATTEMPTS - 1, lockoutCount: 1 }, start,
  );
  assert.equal(again.retryAfterMs, 10 * 60 * 1000);
});

// ------------------------------------------------------------- role matrix ---

test('role matrix: workspaces, modules, capabilities, storage keys', () => {
  assert.equal(canAccessWorkspace('purchases', 'achats'), true);
  assert.equal(canAccessWorkspace('purchases', 'ventes'), false);
  assert.equal(canAccessWorkspace('sales', 'ventes'), true);
  assert.equal(canAccessWorkspace('sales', 'achats'), false);
  assert.equal(canAccessWorkspace('viewer', 'achats'), true);
  assert.equal(canAccessWorkspace('viewer', 'ventes'), true);
  assert.equal(canAccessModule('sales', 'ventes', 'users'), false);
  assert.equal(canAccessModule('owner', 'achats', 'audit'), true);
  assert.equal(canAccessModule('viewer', 'ventes', 'invoices'), true);

  assert.equal(can('owner', 'backup.restore'), true);
  assert.equal(can('sales', 'backup.restore'), false);
  assert.equal(can('purchases', 'export.sensitive'), false);
  assert.equal(can('viewer', 'sales.write'), false);
  assert.equal(can('viewer', 'purchases.write'), false);

  assert.equal(canWriteKey('purchases', 'soummam-stock-lots-v1'), true);
  assert.equal(canWriteKey('purchases', 'soummam-sales-invoices-v1'), false);
  assert.equal(canWriteKey('sales', 'soummam-sales-payments-v1'), true);
  assert.equal(canWriteKey('sales', 'soummam-stock-lots-v1'), false);
  assert.equal(canWriteKey('sales', 'soummam-invoice-settings-v1'), false);
  assert.equal(canWriteKey('owner', 'soummam-invoice-settings-v1'), true);
  assert.equal(canWriteKey(null, 'soummam-sales-orders-v1'), false);
  assert.equal(canWriteKey('viewer', 'soummam-language'), true);
});

// ------------------------------------------------- data-layer enforcement ---

test('data layer refuses forbidden writes and audits accepted ones atomically', () => {
  const storage = fakeStorage();
  try {
    setCurrentActor(viewer);
    assert.equal(writeData('soummam-sales-orders-v1', [{ id: 1 }], storage), false);
    assert.equal(storage.map.has('soummam-sales-orders-v1'), false);

    setCurrentActor(sales);
    assert.equal(writeData('soummam-stock-lots-v1', [{ id: 1 }], storage), false);
    assert.equal(writeData('soummam-sales-orders-v1', [{ id: 1, number: 'CMD-1' }], storage), true);
    const audit = readData(AUDIT_KEY, [], storage);
    assert.equal(audit.length, 1);
    assert.equal(audit[0].actorUsername, 'amine');
    assert.equal(audit[0].action, 'data.write');
    assert.deepEqual(audit[0].details.keys, ['soummam-sales-orders-v1']);
    assert.equal(audit[0].details.counts['soummam-sales-orders-v1'].after, 1);

    // Nobody signed in: business writes are refused.
    setCurrentActor(null);
    assert.equal(writeData('soummam-sales-orders-v1', [], storage), false);

    // Explicit audit events are append-only and sanitized.
    setCurrentActor(owner);
    assert.equal(recordAudit({
      action: 'invoice.cancelled', entity: 'sales-invoice', entityId: 9,
      reason: 'Doublon', details: { number: 'FAC-9', password: 'never-logged' },
    }, storage), true);
    const entries = readData(AUDIT_KEY, [], storage);
    assert.equal(entries.length, 2);
    assert.equal(entries[0].action, 'invoice.cancelled');
    assert.equal(entries[0].reason, 'Doublon');
    assert.equal(JSON.stringify(entries).includes('never-logged'), false);
  } finally {
    setCurrentActor(null);
  }
});

test('audit write failure rolls the business write back', () => {
  const storage = fakeStorage(
    { 'soummam-sales-orders-v1': JSON.stringify([{ id: 1 }]) },
    AUDIT_KEY,
  );
  try {
    setCurrentActor(sales);
    assert.equal(writeMany([['soummam-sales-orders-v1', [{ id: 1 }, { id: 2 }]]], storage), false);
    assert.deepEqual(JSON.parse(storage.map.get('soummam-sales-orders-v1')), [{ id: 1 }]);
  } finally {
    setCurrentActor(null);
  }
});

test('audit entries sanitize secrets and filter by actor/action/query', () => {
  assert.deepEqual(
    sanitizeAuditDetails({ number: 'FAC-1', password: 'x', credential: { hash: 'y' }, amount: 10 }),
    { number: 'FAC-1', amount: 10 },
  );
  const entries = appendAudit([], buildAuditEntry({
    actor: owner, action: 'backup.exported', entity: 'backup', now: NOW,
    details: { fileName: 'backup.json' },
  }));
  const withLogin = appendAudit(entries, buildAuditEntry({
    actor: sales, action: 'auth.login', entity: 'user', now: NOW,
  }));
  assert.equal(withLogin.length, 2);
  assert.equal(filterAudit(withLogin, { actorUsername: 'houari' }).length, 1);
  assert.equal(filterAudit(withLogin, { action: 'auth.login' }).length, 1);
  assert.equal(filterAudit(withLogin, { query: 'backup.json' }).length, 1);
});

// ------------------------------------------------------- documented cancel ---

const invoice = { id: 1, number: 'FAC-CMD-1', orderId: 10, customerId: 5, total: 10000, status: 'Émise' };

test('cancelling a payment restores the invoice balance; double cancel refused', () => {
  const payments = [{ id: 100, invoiceId: 1, amount: 4000, date: '2026-12-10' }];
  assert.equal(invoiceBalance(invoice, payments, []), 6000);
  const result = cancelPayment(payments, 100, { reason: 'Chèque refusé', actor: sales, now: NOW });
  assert.equal(result.ok, true);
  assert.equal(isCancelled(result.payments[0]), true);
  assert.equal(result.payments[0].cancellationReason, 'Chèque refusé');
  assert.equal(result.payments[0].cancelledBy, 'amine');
  assert.equal(invoiceBalance(invoice, result.payments, []), 10000);
  const again = cancelPayment(result.payments, 100, { reason: 'Encore', actor: sales, now: NOW });
  assert.equal(again.ok, false);
  assert.equal(again.error, 'already-cancelled');
  // Reason is mandatory and the role must hold the capability.
  assert.equal(cancelPayment(payments, 100, { reason: '  ', actor: sales }).error, 'missing-reason');
  assert.equal(cancelPayment(payments, 100, { reason: 'X', actor: viewer }).error, 'forbidden');
  assert.equal(cancelPayment(payments, 100, { reason: 'X', actor: purchases }).error, 'forbidden');
});

test('invoice cancellation requires cancelling payments/credits first', () => {
  const payments = [{ id: 100, invoiceId: 1, amount: 4000 }];
  const credits = [{ id: 200, invoiceId: 1, total: 1000 }];
  const blocked = cancelInvoice([invoice], payments, credits, 1, { reason: 'Doublon', actor: owner, now: NOW });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.error, 'invoice-has-active-entries');

  const noPayments = cancelPayment(payments, 100, { reason: 'Erreur', actor: owner, now: NOW }).payments;
  const noCredits = cancelCreditNote(credits, 200, { reason: 'Erreur', actor: owner, now: NOW }).creditNotes;
  assert.equal(invoiceBalance(invoice, noPayments, noCredits), 10000);
  const done = cancelInvoice([invoice], noPayments, noCredits, 1, { reason: 'Doublon', actor: owner, now: NOW });
  assert.equal(done.ok, true);
  assert.equal(done.invoices[0].status, 'Annulée');
  assert.equal(invoiceBalance(done.invoices[0], noPayments, noCredits), 0);
  assert.equal(
    cancelInvoice(done.invoices, noPayments, noCredits, 1, { reason: 'Encore', actor: owner }).error,
    'already-cancelled',
  );
});

test('customer return cancellation cancels its credit note and restores balance', () => {
  const returns = [{ id: 300, number: 'RET-1', invoiceId: 1, total: 2500, status: 'Enregistré', lines: [] }];
  const credits = [{ id: 301, returnId: 300, invoiceId: 1, total: 2500 }];
  assert.equal(invoiceBalance(invoice, [], credits), 7500);
  const result = cancelCustomerReturn(returns, credits, 300, { reason: 'Retour saisi par erreur', actor: sales, now: NOW });
  assert.equal(result.ok, true);
  assert.equal(isCancelled(result.returns[0]), true);
  assert.equal(isCancelled(result.creditNotes[0]), true);
  assert.equal(invoiceBalance(invoice, [], result.creditNotes), 10000);
});

test('order cancellation is blocked by an active invoice', () => {
  const orders = [{ id: 10, number: 'CMD-1', total: 10000, status: 'Préparée' }];
  const blocked = cancelOrder(orders, [invoice], 10, { reason: 'Client a annulé', actor: sales, now: NOW });
  assert.equal(blocked.error, 'order-has-active-invoice');
  const cancelledInvoice = cancelInvoice([invoice], [], [], 1, { reason: 'Doublon', actor: owner, now: NOW }).invoices;
  const done = cancelOrder(orders, cancelledInvoice, 10, { reason: 'Client a annulé', actor: sales, now: NOW });
  assert.equal(done.ok, true);
  assert.equal(done.orders[0].status, 'Annulée');
  assert.equal(cancelOrder(done.orders, cancelledInvoice, 10, { reason: 'Encore', actor: sales }).error, 'already-cancelled');
});

test('stock issue reversal returns quantities to the original lots', () => {
  const lots = [
    { id: 'lot-a', code: 'P1', remaining: 2 },
    { id: 'lot-b', code: 'P1', remaining: 10 },
  ];
  const movements = [{
    id: 400, type: 'SORTIE', code: 'P1', name: 'Produit', quantity: 5,
    document: 'BL-1', policy: 'FEFO',
    allocations: [{ lotId: 'lot-a', lot: 'A', quantity: 3 }, { lotId: 'lot-b', lot: 'B', quantity: 2 }],
  }];
  const result = cancelStockMovement(movements, lots, 400, {
    reason: 'Sortie en double', actor: purchases, now: NOW, makeId: () => 401,
  });
  assert.equal(result.ok, true);
  assert.equal(result.lots.find((l) => l.id === 'lot-a').remaining, 5);
  assert.equal(result.lots.find((l) => l.id === 'lot-b').remaining, 12);
  assert.equal(result.movements[0].type, 'ANNULATION_SORTIE');
  assert.equal(result.movements[0].reversalOf, 400);
  assert.equal(isCancelled(result.movements[1]), true);
  const again = cancelStockMovement(result.movements, result.lots, 400, { reason: 'Encore', actor: purchases });
  assert.equal(again.error, 'already-cancelled');
  assert.equal(
    cancelStockMovement(movements, lots, 400, { reason: 'X', actor: sales }).error,
    'forbidden',
  );
});

test('stocktake entry adjustment reversal refuses once quantity was issued', () => {
  const movement = {
    id: 500, type: 'AJUSTEMENT_ENTREE', code: 'P1', quantity: 4, document: 'INV-1',
    allocations: [{ lotId: 'COUNT-1', lot: 'AJUSTEMENT+', quantity: 4 }],
  };
  const intact = cancelStockMovement(
    [movement], [{ id: 'COUNT-1', code: 'P1', remaining: 4 }], 500,
    { reason: 'Comptage erroné', actor: purchases, now: NOW, makeId: () => 501 },
  );
  assert.equal(intact.ok, true);
  assert.equal(intact.lots[0].remaining, 0);
  const issued = cancelStockMovement(
    [movement], [{ id: 'COUNT-1', code: 'P1', remaining: 1 }], 500,
    { reason: 'Comptage erroné', actor: purchases, now: NOW },
  );
  assert.equal(issued.ok, false);
  assert.equal(issued.error, 'adjustment-already-issued');
});

test('supplier return reversal restores lots and appends a reversal movement', () => {
  const returns = [{
    id: 600, number: 'RFS-1', document: 'BR-1', total: 3000, status: 'Enregistré',
    allocations: [{ lotId: 'lot-a', code: 'P1', quantity: 3 }],
  }];
  const lots = [{ id: 'lot-a', code: 'P1', remaining: 7 }];
  const result = cancelSupplierReturn(returns, lots, [], 600, {
    reason: 'Retour refusé par le fournisseur', actor: purchases, now: NOW, makeId: () => 601,
  });
  assert.equal(result.ok, true);
  assert.equal(result.lots[0].remaining, 10);
  assert.equal(result.movements[0].type, 'ANNULATION_RETOUR_FOURNISSEUR');
  assert.equal(isCancelled(result.returns[0]), true);
});

test('purchase invoice cancels before reception only; route cancels before delivery only', () => {
  const draft = { id: 700, number: 'FA-1', total: 5000, status: 'Contrôlée' };
  const done = cancelPurchaseInvoice([draft], 700, { reason: 'Facture en double', actor: purchases, now: NOW });
  assert.equal(done.ok, true);
  assert.equal(done.invoices[0].status, 'Annulée');
  const received = { ...draft, id: 701, status: 'Réceptionnée' };
  assert.equal(
    cancelPurchaseInvoice([received], 701, { reason: 'X', actor: purchases }).error,
    'invoice-already-received',
  );

  const planned = {
    id: 800, number: 'TR-1', status: 'Planifiée',
    stops: [{ id: 801, orderId: 10, status: 'À livrer', collected: '' }],
  };
  const cancelled = cancelRoute([planned], 800, { reason: 'Panne véhicule', actor: sales, now: NOW });
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.routes[0].status, 'Annulée');
  assert.equal(cancelled.routes[0].stops[0].status, 'Annulée');
  const delivered = {
    ...planned, id: 802,
    stops: [{ id: 803, orderId: 10, status: 'Livré', collected: 1000, collectionPaymentId: 900 }],
  };
  assert.equal(cancelRoute([delivered], 802, { reason: 'X', actor: sales }).error, 'route-has-deliveries');
  const finished = { ...planned, id: 804, status: 'Terminée' };
  assert.equal(cancelRoute([finished], 804, { reason: 'X', actor: sales }).error, 'route-finished');
});
