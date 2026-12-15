import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EXPENSES_KEY, answerQuestion, buildExpense, buildLabels, buildQuickOrder,
  cancelExpense, code39Bars, code39Value, computeAlerts, customerDebts,
  expenseSummary, netOperatingResult, periodRange, supplierDebts,
  validateExpense, zakatEstimate,
} from '../src/lib/insights.js';
import { can, canWriteKey } from '../src/lib/access.js';
import { isKnownStorageKey } from '../src/lib/phase4.js';

const TODAY = '2026-12-16';
const salesContext = {
  post: 'sales',
  products: [
    { id: 'p1', code: 'LAIT-01', barcode: '6194001000017', nameAr: 'حليب كامل', nameFr: 'Lait entier', purchasePrice: 100, approvedPrice: 135, minStock: 50, status: 'active', unit: 'Carton' },
    { id: 'p2', code: 'YAOURT-01', nameAr: 'ياغورت', nameFr: 'Yaourt', purchasePrice: 40, approvedPrice: 60, minStock: 10, status: 'active', unit: 'Carton' },
  ],
  lots: [
    { id: 'l1', code: 'LAIT-01', name: 'Lait entier', lot: 'L1', remaining: 20, expiry: '2026-12-25', unitPrice: 100 },
    { id: 'l2', code: 'YAOURT-01', name: 'Yaourt', lot: 'L2', remaining: 5, expiry: '2026-12-10', unitPrice: 40 },
  ],
  customers: [{ id: 'c1', name: 'محل النور' }, { id: 'c2', name: 'Superette El Baraka' }],
  invoices: [
    { id: 'i1', number: 'FAC-2026-0001', date: TODAY, customerId: 'c1', total: 13500, lines: [{ code: 'LAIT-01', nameAr: 'حليب كامل', nameFr: 'Lait entier', quantity: 100, price: 135 }] },
    { id: 'i2', number: 'FAC-2026-0002', date: '2026-10-01', customerId: 'c2', total: 6000, lines: [{ code: 'YAOURT-01', nameAr: 'ياغورت', nameFr: 'Yaourt', quantity: 100, price: 60 }] },
    { id: 'i3', number: 'FAC-2026-0003', date: TODAY, customerId: 'c1', total: 9999, cancelledAt: '2026-12-16T10:00:00Z', lines: [] },
  ],
  payments: [{ id: 'pay1', invoiceId: 'i1', customerId: 'c1', amount: 3500, date: TODAY }],
  creditNotes: [{ id: 'cn1', invoiceId: 'i2', customerId: 'c2', total: 1000, date: '2026-12-01' }],
  orders: [{ id: 'o1', number: 'CMD-2026-0001', date: TODAY, customerId: 'c1', total: 13500, status: 'confirmed', lines: [] }],
  expenses: [
    { id: 'e1', category: 'fuel', label: 'وقود الشاحنة', amount: 4000, date: '2026-12-05' },
    { id: 'e2', category: 'salaries', label: 'أجور ديسمبر', amount: 60000, date: '2026-12-01' },
    { id: 'e3', category: 'rent', label: 'كراء ملغي', amount: 20000, date: '2026-12-02', cancelledAt: '2026-12-03T00:00:00Z' },
  ],
  cashExpenses: [{ id: 'ce1', amount: 500, date: TODAY }],
};
const adminContext = {
  post: 'purchasing',
  products: salesContext.products,
  lots: salesContext.lots,
  suppliers: [{ id: 's1', name: 'Soummam Akbou' }],
  purchaseInvoices: [{ id: 'pi1', supplierId: 's1', date: '2026-12-01', status: 'Réceptionnée', total: 100000 }],
  supplierPayments: [{ id: 'sp1', supplierId: 's1', amount: 40000, date: '2026-12-10' }],
  supplierReturns: [],
  pendingImports: [{ id: 'imp1', status: 'pending', kind: 'stock.sale', lines: [{ code: 'LAIT-01', quantity: 10 }] }],
  expenses: salesContext.expenses,
};

test('expenses: validation, build, documented cancellation, summary', () => {
  assert.deepEqual(validateExpense({ expense: { category: 'fuel', amount: 100, date: TODAY, label: 'وقود' } }), []);
  assert.ok(validateExpense({ expense: { category: 'nope', amount: 0, date: '', label: '' } }).length >= 3);
  const built = buildExpense({ expense: { category: 'fuel', amount: 1234.567, date: TODAY, label: ' وقود ' }, actor: { username: 'houari' } });
  assert.equal(built.ok, true);
  assert.equal(built.expense.amount, 1234.57);
  assert.equal(built.expense.createdBy, 'houari');
  const noReason = cancelExpense({ expenses: salesContext.expenses, expenseId: 'e1', reason: '' });
  assert.equal(noReason.ok, false);
  const cancelled = cancelExpense({ expenses: salesContext.expenses, expenseId: 'e1', reason: 'خطأ إدخال', actor: { username: 'houari' } });
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.expenses.find((e) => e.id === 'e1').cancellationReason, 'خطأ إدخال');
  const summary = expenseSummary(salesContext.expenses, { period: 'month', today: TODAY });
  assert.equal(summary.total, 64000); // cancelled rent excluded
  assert.equal(summary.byCategory[0].category, 'salaries');
});

test('expenses key is permission-guarded and backup-known', () => {
  assert.equal(can('owner', 'expenses.write'), true);
  assert.equal(can('purchases', 'expenses.write'), true);
  assert.equal(can('sales', 'expenses.write'), true);
  assert.equal(can('viewer', 'expenses.write'), false);
  assert.equal(canWriteKey('viewer', EXPENSES_KEY), false);
  assert.equal(isKnownStorageKey(EXPENSES_KEY), true);
});

test('net operating result deducts expenses on both postes, honestly based', () => {
  const sales = netOperatingResult(salesContext, { period: 'month', today: TODAY });
  assert.equal(sales.invoiced, 13500);
  assert.equal(sales.credits, 1000);
  assert.equal(sales.expenses, 64000);
  assert.equal(sales.cashExpenses, 500);
  assert.equal(sales.net, 13500 - 1000 - 64000 - 500);
  assert.match(sales.basis, /before-purchase-cost/);
  const admin = netOperatingResult(adminContext, { period: 'month', today: TODAY });
  // margin: LAIT 20*(135-100)=700, YAOURT 5*(60-40)=100
  assert.equal(admin.estimatedMargin, 800);
  assert.equal(admin.net, 800 - 64000);
});

test('debts: customer overdue split and supplier balance', () => {
  const debts = customerDebts(salesContext, { today: TODAY });
  assert.equal(debts.total, 10000 + 5000);
  assert.equal(debts.overdueTotal, 5000); // October invoice minus credit note
  assert.equal(debts.rows[0].name, 'Superette El Baraka');
  const suppliers = supplierDebts(adminContext);
  assert.equal(suppliers.total, 60000);
});

test('alert centre: right alerts on the right poste', () => {
  const salesAlerts = computeAlerts(salesContext, { today: TODAY });
  const kinds = salesAlerts.map((a) => a.kind);
  assert.ok(kinds.includes('low-stock')); // 20 <= min 50
  assert.ok(kinds.includes('expired'));
  assert.ok(kinds.includes('expiring'));
  assert.ok(kinds.includes('overdue-debt'));
  assert.ok(!kinds.includes('supplier-due'));
  assert.equal(salesAlerts[0].severity, 'danger');
  const adminAlerts = computeAlerts(adminContext, { today: TODAY });
  const adminKinds = adminAlerts.map((a) => a.kind);
  assert.ok(adminKinds.includes('supplier-due'));
  assert.ok(adminKinds.includes('pending-imports'));
  assert.ok(!adminKinds.includes('overdue-debt'));
  for (const alert of [...salesAlerts, ...adminAlerts]) {
    assert.ok(alert.titleAr && alert.titleFr && alert.detailAr && alert.detailFr && alert.module);
  }
});

test('zakat estimate: stock + receivables + cash, rate and nisab honoured', () => {
  const z = zakatEstimate(salesContext, { cash: 10000, today: TODAY });
  assert.equal(z.stockValue, 20 * 100); // expired lot excluded from value
  assert.equal(z.receivables, 15000);
  assert.equal(z.base, 2000 + 15000 + 10000);
  assert.equal(z.zakat, Math.round(z.base * 0.025 * 100) / 100);
  assert.equal(z.estimate, true);
  const below = zakatEstimate(salesContext, { cash: 0, nisab: 999999, today: TODAY });
  assert.equal(below.belowNisab, true);
  assert.equal(below.zakat, 0);
  const admin = zakatEstimate(adminContext, { cash: 0, deductSupplierDebts: true, today: TODAY });
  assert.equal(admin.receivables, 0);
  assert.equal(admin.base, 2000 - 60000);
  assert.equal(admin.zakat, 0);
});

test('barcode labels: Code 39 encoding and approved price only', () => {
  assert.equal(code39Value('lait-01'), 'LAIT-01');
  assert.equal(code39Value('a/b*c'), 'A/B-C');
  const { bars, totalWidth } = code39Bars('LAIT-01');
  assert.ok(bars.length > 20 && totalWidth > 60);
  assert.equal(bars[0].x, 0);
  const labels = buildLabels(salesContext.products, { copies: 3 });
  assert.equal(labels.length, 6);
  assert.equal(labels[0].price, 135);
  assert.equal(labels[0].barcode, '6194001000017');
  assert.equal(buildLabels([{ ...salesContext.products[0], status: 'inactive' }]).length, 0);
});

test('quick order: approved prices locked, unknown/unpriced rejected', () => {
  const ok = buildQuickOrder({
    customerId: 'c1', catalog: salesContext.products, orders: salesContext.orders,
    date: TODAY, lines: [{ code: '6194001000017', quantity: 2 }],
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.order.number, 'CMD-2026-0002');
  assert.equal(ok.order.total, 270);
  assert.equal(ok.order.source, 'quick-sale');
  const tampered = buildQuickOrder({
    customerId: 'c1', catalog: salesContext.products, date: TODAY,
    lines: [{ code: 'LAIT-01', quantity: 1, price: 1 }],
  });
  assert.equal(tampered.ok, false);
  assert.equal(tampered.errors[0].error, 'price-not-approved');
  const unknown = buildQuickOrder({
    customerId: 'c1', catalog: salesContext.products, date: TODAY,
    lines: [{ code: 'NOPE', quantity: 1 }],
  });
  assert.equal(unknown.ok, false);
});

test('assistant answers from local data in Arabic dialect and French', () => {
  const sales = answerQuestion('شحال بعت اليوم؟', salesContext, { today: TODAY });
  assert.equal(sales.intent, 'sales');
  assert.equal(sales.rows[0].value, 13500);
  assert.equal(sales.rows[2].value, 3500);
  const fr = answerQuestion('Combien ai-je vendu cette semaine ?', salesContext, { today: TODAY });
  assert.equal(fr.intent, 'sales');
  const debts = answerQuestion('من تأخر في الدفع؟', salesContext, { today: TODAY });
  assert.equal(debts.intent, 'debts');
  assert.equal(debts.rows[1].value, 5000);
  const profit = answerQuestion('ما هو الربح الصافي هذا الشهر؟', salesContext, { today: TODAY });
  assert.equal(profit.intent, 'profit');
  assert.match(profit.noteAr, /قبل تكلفة الشراء/);
  const low = answerQuestion('ما الذي قرب ينفد من المخزون؟', salesContext, { today: TODAY });
  assert.equal(low.intent, 'low-stock');
  const expiry = answerQuestion('Quels lots expirent bientôt ?', salesContext, { today: TODAY });
  assert.equal(expiry.intent, 'expiry');
  assert.equal(expiry.rows[0].value, 1);
  const top = answerQuestion('من أفضل زبون؟', salesContext, { today: TODAY });
  assert.equal(top.rows[0].labelAr, 'محل النور');
  const zakat = answerQuestion('كم الزكاة التقديرية؟', salesContext, { today: TODAY });
  assert.equal(zakat.intent, 'zakat');
  const unknown = answerQuestion('ما هي عاصمة فرنسا؟', salesContext, { today: TODAY });
  assert.equal(unknown.intent, 'unknown');
  assert.match(unknown.noteAr, /مساعد محلي/);
  const adminSales = answerQuestion('شحال بعت اليوم؟', adminContext, { today: TODAY });
  assert.match(adminSales.noteAr, /برنامج المبيعات/);
});

test('period ranges are inclusive day ranges', () => {
  assert.deepEqual(periodRange('today', TODAY), { from: TODAY, to: TODAY });
  assert.deepEqual(periodRange('week', TODAY), { from: '2026-12-10', to: TODAY });
  assert.deepEqual(periodRange('month', TODAY), { from: '2026-12-01', to: TODAY });
});
