// Local insights for Soummam Gestion: rule-based assistant, alert centre,
// operating expenses, zakat estimate, barcode labels and quick orders.
//
// Everything here is computed from THIS poste's local collections only.
// There is no network call and no cloud AI: the "assistant" matches Arabic
// / French keywords (including common Algerian dialect phrasing such as
// «شحال بعت اليوم») to a fixed set of questions and answers with real
// numbers from the local database. The UI states that limit out loud.
import { invoiceBalance } from './phase1.js';
import { isCancelled } from './phase3.js';
import { addDays, newId, roundMoney, todayAlgiers } from './phase5.js';
import {
  approvedPriceOf, normalizeProduct, stockSummary, supplierStatement,
} from './admin.js';
import { nextDocumentNumber, validateOrderAgainstCatalog } from './sales.js';

export const EXPENSES_KEY = 'soummam-expenses-v1';

const num = (v) => Number(v) || 0;
const dayOf = (v) => String(v || '').slice(0, 10);
const active = (rows = []) => rows.filter((r) => !isCancelled(r));

/** Inclusive [from, to] day range for a named period ending today. */
export function periodRange(period, today = todayAlgiers()) {
  if (period === 'yesterday') { const d = addDays(today, -1); return { from: d, to: d }; }
  if (period === 'week') return { from: addDays(today, -6), to: today };
  if (period === 'month') return { from: `${today.slice(0, 7)}-01`, to: today };
  if (period === 'year') return { from: `${today.slice(0, 4)}-01-01`, to: today };
  if (period === 'all') return { from: '0000-01-01', to: '9999-12-31' };
  return { from: today, to: today }; // today
}
const inRange = (date, range) => { const d = dayOf(date); return d >= range.from && d <= range.to; };

// ---------------------------------------------------------------- expenses
export const EXPENSE_CATEGORIES = [
  { id: 'fuel', ar: 'وقود', fr: 'Carburant' },
  { id: 'maintenance', ar: 'صيانة المركبات', fr: 'Entretien véhicules' },
  { id: 'salaries', ar: 'أجور', fr: 'Salaires' },
  { id: 'rent', ar: 'كراء', fr: 'Loyer' },
  { id: 'transport', ar: 'نقل وتوزيع', fr: 'Transport & distribution' },
  { id: 'utilities', ar: 'كهرباء وماء واتصالات', fr: 'Énergie, eau & télécom' },
  { id: 'taxes', ar: 'ضرائب ورسوم', fr: 'Impôts & taxes' },
  { id: 'other', ar: 'مصاريف أخرى', fr: 'Autres charges' },
];
export const expenseCategoryLabel = (id, language = 'ar') =>
  EXPENSE_CATEGORIES.find((c) => c.id === id)?.[language === 'ar' ? 'ar' : 'fr']
  || EXPENSE_CATEGORIES.at(-1)[language === 'ar' ? 'ar' : 'fr'];

export function validateExpense({ expense } = {}) {
  const errors = [];
  if (!EXPENSE_CATEGORIES.some((c) => c.id === expense?.category)) errors.push('invalid-category');
  if (!(num(expense?.amount) > 0)) errors.push('invalid-amount');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayOf(expense?.date))) errors.push('invalid-date');
  if (!String(expense?.label || '').trim()) errors.push('missing-label');
  return errors;
}

export function buildExpense({ expense, actor, now, makeId } = {}) {
  const errors = validateExpense({ expense });
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    expense: {
      id: makeId ? makeId() : newId('expense-'),
      category: expense.category,
      label: String(expense.label).trim(),
      amount: roundMoney(expense.amount),
      date: dayOf(expense.date),
      method: expense.method || 'Espèces',
      reference: String(expense.reference || '').trim(),
      note: String(expense.note || '').trim(),
      createdAt: now || new Date().toISOString(),
      createdBy: actor?.username || null,
    },
  };
}

/** Documented cancellation: the record stays, a reason is mandatory. */
export function cancelExpense({ expenses = [], expenseId, reason, actor, now } = {}) {
  const target = expenses.find((e) => String(e.id) === String(expenseId));
  if (!target || isCancelled(target)) return { ok: false, error: 'not-found' };
  if (!String(reason || '').trim()) return { ok: false, error: 'reason-required' };
  const cancelled = {
    ...target, status: 'Annulée', cancelledAt: now || new Date().toISOString(),
    cancelledBy: actor?.username || null, cancellationReason: reason.trim(),
  };
  return { ok: true, expense: cancelled, expenses: expenses.map((e) => (e === target ? cancelled : e)) };
}

export function expenseSummary(expenses = [], { period = 'month', today = todayAlgiers() } = {}) {
  const range = periodRange(period, today);
  const rows = active(expenses).filter((e) => inRange(e.date, range));
  const byCategory = EXPENSE_CATEGORIES.map((c) => ({
    category: c.id,
    total: roundMoney(rows.filter((e) => e.category === c.id).reduce((s, e) => s + num(e.amount), 0)),
    count: rows.filter((e) => e.category === c.id).length,
  })).filter((r) => r.count > 0).sort((a, b) => b.total - a.total);
  return {
    period, range, count: rows.length,
    total: roundMoney(rows.reduce((s, e) => s + num(e.amount), 0)),
    byCategory,
  };
}

// ------------------------------------------------------------- net result
/**
 * Honest per-poste result. Sales poste: invoiced − credit notes −
 * operating expenses − cashbox expenses for the period. Purchase cost is
 * NOT on the sales device (independent databases), so this is an
 * operating result before purchase cost, never labelled final net profit.
 * Administration poste: estimated margin still sitting in stock −
 * operating expenses of the period.
 */
export function netOperatingResult(context = {}, { period = 'month', today = todayAlgiers() } = {}) {
  const range = periodRange(period, today);
  const expenses = expenseSummary(context.expenses || [], { period, today }).total;
  if (context.post === 'purchasing') {
    const products = (context.products || []).map(normalizeProduct);
    const lots = context.lots || [];
    const estimatedMargin = roundMoney(products.reduce((sum, p) => {
      const qty = lots.filter((l) => l.code === p.code && !l.quarantined && !l.damaged)
        .reduce((s, l) => s + Math.max(0, num(l.remaining)), 0);
      return sum + qty * (p.approvedPrice - p.purchasePrice);
    }, 0));
    return {
      post: 'purchasing', period, range, estimatedMargin, expenses,
      net: roundMoney(estimatedMargin - expenses), basis: 'stock-margin-minus-expenses',
    };
  }
  const invoiced = roundMoney(active(context.invoices || [])
    .filter((i) => inRange(i.date || i.createdAt, range)).reduce((s, i) => s + num(i.total), 0));
  const credits = roundMoney(active(context.creditNotes || [])
    .filter((c) => inRange(c.date || c.createdAt, range)).reduce((s, c) => s + num(c.total ?? c.amount), 0));
  const cashExpenses = roundMoney(active(context.cashExpenses || [])
    .filter((e) => inRange(e.date, range)).reduce((s, e) => s + num(e.amount), 0));
  return {
    post: 'sales', period, range, invoiced, credits, expenses, cashExpenses,
    net: roundMoney(invoiced - credits - expenses - cashExpenses),
    basis: 'invoiced-minus-credits-expenses-before-purchase-cost',
  };
}

// ------------------------------------------------------------------- debts
export function customerDebts(context = {}, { today = todayAlgiers(), overdueDays = 30 } = {}) {
  const invoices = active(context.invoices || []);
  const payments = context.payments || [];
  const credits = context.creditNotes || [];
  const limit = addDays(today, -overdueDays);
  const byCustomer = new Map();
  for (const invoice of invoices) {
    const balance = invoiceBalance(invoice, payments, credits);
    if (!(balance > 0)) continue;
    const row = byCustomer.get(String(invoice.customerId)) || {
      customerId: invoice.customerId, balance: 0, overdue: 0, invoices: 0, oldestDate: dayOf(invoice.date || invoice.createdAt),
    };
    row.balance = roundMoney(row.balance + balance);
    row.invoices += 1;
    if (dayOf(invoice.date || invoice.createdAt) < limit) row.overdue = roundMoney(row.overdue + balance);
    if (dayOf(invoice.date || invoice.createdAt) < row.oldestDate) row.oldestDate = dayOf(invoice.date || invoice.createdAt);
    byCustomer.set(String(invoice.customerId), row);
  }
  const nameOf = (id) => (context.customers || []).find((c) => String(c.id) === String(id))?.name || String(id);
  const rows = [...byCustomer.values()]
    .map((r) => ({ ...r, name: nameOf(r.customerId) }))
    .sort((a, b) => b.overdue - a.overdue || b.balance - a.balance);
  return {
    rows,
    total: roundMoney(rows.reduce((s, r) => s + r.balance, 0)),
    overdueTotal: roundMoney(rows.reduce((s, r) => s + r.overdue, 0)),
    overdueDays,
  };
}

export function supplierDebts(context = {}) {
  const rows = (context.suppliers || []).map((supplier) => {
    const st = supplierStatement({
      supplierId: supplier.id,
      invoices: context.purchaseInvoices || [],
      payments: context.supplierPayments || [],
      returns: context.supplierReturns || [],
    });
    return { supplierId: supplier.id, name: supplier.name, ...st };
  }).filter((r) => r.balance > 0).sort((a, b) => b.balance - a.balance);
  return { rows, total: roundMoney(rows.reduce((s, r) => s + r.balance, 0)) };
}

// ------------------------------------------------------------------ alerts
/**
 * Alert centre rows for the current poste. Administration sees stock,
 * expiry, supplier balances and pending imports; Sales sees the mirrored
 * stock snapshot (display only), expiry and customer debts. Every alert
 * names the module that can act on it.
 */
export function computeAlerts(context = {}, {
  today = todayAlgiers(), expiryDays = 30, overdueDays = 30,
} = {}) {
  const alerts = [];
  const stock = stockSummary({
    products: context.products || [], lots: context.lots || [],
    pendingImports: context.pendingImports || [], today, expiryAlertDays: expiryDays,
  });
  const nameOf = (p) => ({ ar: p.nameAr || p.nameFr || p.code, fr: p.nameFr || p.nameAr || p.code });
  for (const row of stock.lowStock) {
    const name = nameOf(row.product);
    alerts.push({
      id: `low-${row.product.code}`, kind: 'low-stock',
      severity: row.available <= 0 ? 'danger' : 'warning',
      titleAr: row.available <= 0 ? 'منتج نفد من المخزون' : 'مخزون منخفض',
      titleFr: row.available <= 0 ? 'Produit en rupture de stock' : 'Stock faible',
      detailAr: `${name.ar} (${row.product.code}): المتاح ${row.available}، الحد الأدنى ${row.product.minStock}`,
      detailFr: `${name.fr} (${row.product.code}) : disponible ${row.available}, minimum ${row.product.minStock}`,
      module: context.post === 'purchasing' ? 'stockLots' : 'orders',
    });
  }
  for (const lot of stock.expiredLots) {
    alerts.push({
      id: `expired-${lot.id}`, kind: 'expired', severity: 'danger',
      titleAr: 'دفعة منتهية الصلاحية', titleFr: 'Lot expiré',
      detailAr: `${lot.name || lot.code} — دفعة ${lot.lot || ''} انتهت في ${lot.expiry}، المتبقي ${num(lot.remaining)}`,
      detailFr: `${lot.name || lot.code} — lot ${lot.lot || ''} expiré le ${lot.expiry}, reste ${num(lot.remaining)}`,
      module: context.post === 'purchasing' ? 'stockLots' : 'surveillance',
    });
  }
  for (const lot of stock.expiringLots) {
    alerts.push({
      id: `expiring-${lot.id}`, kind: 'expiring', severity: 'warning',
      titleAr: 'دفعة قرب انتهاء الصلاحية', titleFr: 'Lot proche de la péremption',
      detailAr: `${lot.name || lot.code} — دفعة ${lot.lot || ''} تنتهي في ${lot.expiry}، المتبقي ${num(lot.remaining)}`,
      detailFr: `${lot.name || lot.code} — lot ${lot.lot || ''} expire le ${lot.expiry}, reste ${num(lot.remaining)}`,
      module: context.post === 'purchasing' ? 'stockLots' : 'surveillance',
    });
  }
  if (context.post === 'purchasing') {
    for (const row of supplierDebts(context).rows) {
      alerts.push({
        id: `supplier-${row.supplierId}`, kind: 'supplier-due', severity: 'warning',
        titleAr: 'رصيد مورد مستحق', titleFr: 'Solde fournisseur à régler',
        detailAr: `${row.name}: المستحق ${row.balance} دج (مفوتر ${row.invoiced}، مدفوع ${row.paid})`,
        detailFr: `${row.name} : solde ${row.balance} DA (facturé ${row.invoiced}, payé ${row.paid})`,
        module: 'adminOps', amount: row.balance,
      });
    }
    const pending = (context.pendingImports || []).filter((i) => i.status === 'pending').length;
    if (pending > 0) {
      alerts.push({
        id: 'pending-imports', kind: 'pending-imports', severity: 'warning',
        titleAr: 'استيرادات مبيعات بانتظار التأكيد', titleFr: 'Imports ventes en attente de confirmation',
        detailAr: `${pending} استيرادًا معلّقًا؛ لا يُخصم المخزون قبل تأكيدك`,
        detailFr: `${pending} import(s) en attente ; aucun stock déduit avant votre confirmation`,
        module: 'overview', count: pending,
      });
    }
  } else {
    const debts = customerDebts(context, { today, overdueDays });
    for (const row of debts.rows.filter((r) => r.overdue > 0)) {
      alerts.push({
        id: `debt-${row.customerId}`, kind: 'overdue-debt', severity: 'danger',
        titleAr: 'دين زبون متأخر', titleFr: 'Dette client en retard',
        detailAr: `${row.name}: المتأخر ${row.overdue} دج من أصل ${row.balance} دج، أقدم فاتورة ${row.oldestDate}`,
        detailFr: `${row.name} : ${row.overdue} DA en retard sur ${row.balance} DA, plus ancienne facture ${row.oldestDate}`,
        module: 'collections', amount: row.overdue,
      });
    }
  }
  const rank = { danger: 0, warning: 1 };
  return alerts.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

// ------------------------------------------------------------------- zakat
/**
 * Zakat estimate on trade wealth held on this poste: available stock at
 * purchase value + customer receivables expected to be recovered + cash
 * entered by the owner, optionally minus supplier debts. Estimate only —
 * the owner (or a scholar/accountant) decides the final base.
 */
export function zakatEstimate(context = {}, {
  cash = 0, rate = 2.5, nisab = 0, deductSupplierDebts = false, today = todayAlgiers(),
} = {}) {
  const stock = stockSummary({
    products: context.products || [], lots: context.lots || [],
    pendingImports: context.pendingImports || [], today,
  });
  const receivables = context.post === 'purchasing' ? 0 : customerDebts(context, { today }).total;
  const supplierBalance = context.post === 'purchasing' ? supplierDebts(context).total : 0;
  const cashAmount = Math.max(0, num(cash));
  const safeRate = Math.min(100, Math.max(0, num(rate)));
  const base = roundMoney(stock.stockValue + receivables + cashAmount
    - (deductSupplierDebts ? supplierBalance : 0));
  const belowNisab = num(nisab) > 0 && base < num(nisab);
  return {
    stockValue: stock.stockValue, receivables, cash: roundMoney(cashAmount),
    supplierDebts: supplierBalance, deductSupplierDebts: Boolean(deductSupplierDebts),
    base, rate: safeRate, nisab: Math.max(0, num(nisab)), belowNisab,
    zakat: belowNisab || base <= 0 ? 0 : roundMoney(base * safeRate / 100),
    estimate: true,
  };
}

// ------------------------------------------------------------------ labels
const CODE39_PATTERNS = {
  0: 'nnnwwnwnn', 1: 'wnnwnnnnw', 2: 'nnwwnnnnw', 3: 'wnwwnnnnn', 4: 'nnnwwnnnw',
  5: 'wnnwwnnnn', 6: 'nnwwwnnnn', 7: 'nnnwnnwnw', 8: 'wnnwnnwnn', 9: 'nnwwnnwnn',
  A: 'wnnnnwnnw', B: 'nnwnnwnnw', C: 'wnwnnwnnn', D: 'nnnnwwnnw', E: 'wnnnwwnnn',
  F: 'nnwnwwnnn', G: 'nnnnnwwnw', H: 'wnnnnwwnn', I: 'nnwnnwwnn', J: 'nnnnwwwnn',
  K: 'wnnnnnnww', L: 'nnwnnnnww', M: 'wnwnnnnwn', N: 'nnnnwnnww', O: 'wnnnwnnwn',
  P: 'nnwnwnnwn', Q: 'nnnnnnwww', R: 'wnnnnnwwn', S: 'nnwnnnwwn', T: 'nnnnwnwwn',
  U: 'wwnnnnnnw', V: 'nwwnnnnnw', W: 'wwwnnnnnn', X: 'nwnnwnnnw', Y: 'wwnnwnnnn',
  Z: 'nwwnwnnnn', '-': 'nwnnnnwnw', '.': 'wwnnnnwnn', ' ': 'nwwnnnwnn',
  $: 'nwnwnwnnn', '/': 'nwnwnnnwn', '+': 'nwnnnwnwn', '%': 'nnnwnwnwn', '*': 'nwnnwnwnn',
};
export function code39Value(value) {
  // '*' is the Code 39 start/stop character and may not appear inside.
  return String(value || '').toUpperCase().split('')
    .map((ch) => (ch !== '*' && CODE39_PATTERNS[ch] ? ch : '-')).join('') || '-';
}
/** Code 39 bars as [{x, width}] in narrow-module units, start/stop included. */
export function code39Bars(value) {
  const text = `*${code39Value(value)}*`;
  const bars = [];
  let x = 0;
  for (const ch of text) {
    const pattern = CODE39_PATTERNS[ch];
    for (let i = 0; i < pattern.length; i += 1) {
      const width = pattern[i] === 'w' ? 3 : 1;
      if (i % 2 === 0) bars.push({ x, width });
      x += width;
    }
    x += 1; // inter-character gap
  }
  return { bars, totalWidth: x - 1, value: code39Value(value) };
}

export function buildLabels(products = [], { copies = 1 } = {}) {
  const count = Math.min(100, Math.max(1, Math.floor(num(copies)) || 1));
  const labels = [];
  for (const raw of products) {
    const product = normalizeProduct(raw);
    if (product.status !== 'active') continue;
    const barcode = String(product.barcode || product.code || '').trim();
    for (let i = 0; i < count; i += 1) {
      labels.push({
        code: product.code, barcode,
        nameAr: product.nameAr, nameFr: product.nameFr,
        unit: product.unit, pack: product.pack,
        price: approvedPriceOf(product),
      });
    }
  }
  return labels;
}

// --------------------------------------------------------------- quick sale
/**
 * Quick order for the sales poste: scanner/keyboard entry, approved prices
 * locked by validateOrderAgainstCatalog exactly like every other order.
 * Creates a normal draft order; stock is still only deducted after
 * administration confirms the pending import.
 */
export function buildQuickOrder({
  customerId, lines = [], catalog = [], orders = [], date = todayAlgiers(), actor, now, makeId,
} = {}) {
  if (!customerId) return { ok: false, errors: [{ error: 'missing-customer' }] };
  const priced = validateOrderAgainstCatalog(lines, catalog);
  if (!priced.ok) return { ok: false, errors: priced.errors };
  const order = {
    id: makeId ? makeId() : newId('order-'),
    number: nextDocumentNumber(orders, 'CMD', date),
    date, customerId,
    lines: priced.lines.map((l) => ({ id: makeId ? makeId() : newId('line-'), ...l })),
    total: priced.total, status: 'draft', source: 'quick-sale',
    createdAt: now || new Date().toISOString(), createdBy: actor?.username || null,
  };
  return { ok: true, order };
}

// ---------------------------------------------------------------- assistant
const normalizeQuestion = (text) => String(text || '')
  .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
  .replace(/[إأآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
  .toLowerCase().normalize('NFD')
  .replace(/[\u0300-\u036f\u064b-\u0652\u0670]/g, '');

function detectPeriod(q) {
  if (/امس|البارح|hier/.test(q)) return 'yesterday';
  if (/اسبوع|semaine/.test(q)) return 'week';
  if (/سنه|عام|annee|an\b/.test(q)) return 'year';
  if (/شهر|mois/.test(q)) return 'month';
  return 'today';
}
export const ASSISTANT_QUESTIONS = [
  { id: 'sales', ar: 'شحال بعت اليوم؟', fr: 'Combien ai-je vendu aujourd’hui ?' },
  { id: 'sales-week', ar: 'مبيعات هذا الأسبوع', fr: 'Ventes de cette semaine' },
  { id: 'profit', ar: 'ما هو الربح الصافي هذا الشهر؟', fr: 'Quel est le résultat net ce mois ?' },
  { id: 'debts', ar: 'من تأخر في الدفع؟', fr: 'Qui est en retard de paiement ?' },
  { id: 'low-stock', ar: 'ما الذي قرب ينفد من المخزون؟', fr: 'Quels produits sont presque en rupture ?' },
  { id: 'expiry', ar: 'ما الذي قرب تنتهي صلاحيته؟', fr: 'Quels lots expirent bientôt ?' },
  { id: 'top-customer', ar: 'من أفضل زبون؟', fr: 'Qui est le meilleur client ?' },
  { id: 'top-product', ar: 'ما أفضل منتج مبيعًا؟', fr: 'Quel est le produit le plus vendu ?' },
  { id: 'expenses', ar: 'كم المصاريف هذا الشهر؟', fr: 'Combien de charges ce mois ?' },
  { id: 'zakat', ar: 'كم الزكاة التقديرية؟', fr: 'Quelle est la zakat estimée ?' },
];

const moneyRow = (ar, fr, value) => ({ labelAr: ar, labelFr: fr, value: roundMoney(value), unit: 'money' });
const countRow = (ar, fr, value) => ({ labelAr: ar, labelFr: fr, value: num(value), unit: 'count' });
const textRow = (ar, fr, valueAr, valueFr) => ({ labelAr: ar, labelFr: fr, valueAr, valueFr, unit: 'text' });

/**
 * Answer one question from local data. Returns a structured answer the UI
 * renders in the chosen language only; unknown questions get the list of
 * supported topics instead of a fabricated reply.
 */
export function answerQuestion(question, context = {}, { today = todayAlgiers() } = {}) {
  const q = normalizeQuestion(question);
  const period = detectPeriod(q);
  const range = periodRange(period, today);
  const periodAr = { today: 'اليوم', yesterday: 'أمس', week: 'آخر 7 أيام', month: 'هذا الشهر', year: 'هذه السنة' }[period];
  const periodFr = { today: 'aujourd’hui', yesterday: 'hier', week: 'les 7 derniers jours', month: 'ce mois', year: 'cette année' }[period];

  if (/زكاه|zakat/.test(q)) {
    const z = zakatEstimate(context, { today });
    return {
      intent: 'zakat',
      titleAr: 'الزكاة التقديرية (2.5%)', titleFr: 'Zakat estimée (2,5 %)',
      rows: [
        moneyRow('قيمة المخزون المتاح', 'Valeur du stock disponible', z.stockValue),
        moneyRow('ديون الزبائن المرجوّة', 'Créances clients récupérables', z.receivables),
        moneyRow('الوعاء التقديري (دون نقد مدخل)', 'Base estimée (sans espèces saisies)', z.base),
        moneyRow('الزكاة التقديرية', 'Zakat estimée', z.zakat),
      ],
      noteAr: 'تقدير محلي من بيانات هذا الجهاز؛ أدخل النقد في قسم الزكاة لإكمال الوعاء.',
      noteFr: 'Estimation locale depuis ce poste ; saisissez les espèces dans le module Zakat pour compléter la base.',
    };
  }
  if (/مصاريف|مصروف|charges|depenses/.test(q)) {
    const summary = expenseSummary(context.expenses || [], { period, today });
    return {
      intent: 'expenses',
      titleAr: `المصاريف — ${periodAr}`, titleFr: `Charges — ${periodFr}`,
      rows: [
        moneyRow('مجموع المصاريف', 'Total des charges', summary.total),
        countRow('عدد المصاريف المسجلة', 'Charges enregistrées', summary.count),
        ...summary.byCategory.slice(0, 4).map((r) => moneyRow(
          expenseCategoryLabel(r.category, 'ar'), expenseCategoryLabel(r.category, 'fr'), r.total,
        )),
      ],
    };
  }
  if (/ربح|صافي|نتيجه|benefice|profit|resultat|marge/.test(q)) {
    const result = netOperatingResult(context, { period, today });
    const rows = result.post === 'purchasing'
      ? [
        moneyRow('الهامش التقديري في المخزون', 'Marge estimée en stock', result.estimatedMargin),
        moneyRow(`مصاريف ${periodAr}`, `Charges ${periodFr}`, result.expenses),
        moneyRow('النتيجة التقديرية', 'Résultat estimé', result.net),
      ]
      : [
        moneyRow(`المفوتر ${periodAr}`, `Facturé ${periodFr}`, result.invoiced),
        moneyRow('إشعارات الخصم', 'Avoirs', result.credits),
        moneyRow('المصاريف', 'Charges', result.expenses + result.cashExpenses),
        moneyRow('النتيجة التشغيلية', 'Résultat d’exploitation', result.net),
      ];
    return {
      intent: 'profit',
      titleAr: `الربح — ${periodAr}`, titleFr: `Résultat — ${periodFr}`,
      rows,
      noteAr: result.post === 'purchasing'
        ? 'هامش تقديري على مخزون هذا الجهاز ناقص المصاريف؛ المبيعات الفعلية في برنامج المبيعات.'
        : 'قبل تكلفة الشراء، لأن قاعدة المشتريات على الجهاز الآخر؛ المصاريف محسوبة كاملة.',
      noteFr: result.post === 'purchasing'
        ? 'Marge estimée sur le stock de ce poste moins les charges ; les ventes réelles sont sur le poste Ventes.'
        : 'Avant coût d’achat, la base achats étant sur l’autre poste ; charges déduites en totalité.',
    };
  }
  if (/دين|ديون|تاخر|متاخر|كريدي|dettes|retard|creances/.test(q)) {
    if (context.post === 'purchasing') {
      const debts = supplierDebts(context);
      return {
        intent: 'supplier-debts',
        titleAr: 'ديون الموردين المستحقة', titleFr: 'Soldes fournisseurs à régler',
        rows: [
          moneyRow('المجموع المستحق للموردين', 'Total dû aux fournisseurs', debts.total),
          ...debts.rows.slice(0, 5).map((r) => moneyRow(r.name, r.name, r.balance)),
        ],
        noteAr: 'ديون الزبائن تظهر في برنامج المبيعات والتوزيع.',
        noteFr: 'Les dettes clients sont sur le poste Ventes & Distribution.',
      };
    }
    const debts = customerDebts(context, { today });
    return {
      intent: 'debts',
      titleAr: 'ديون الزبائن والمتأخرات', titleFr: 'Dettes clients et retards',
      rows: [
        moneyRow('مجموع الديون', 'Total des dettes', debts.total),
        moneyRow('المتأخر أكثر من 30 يومًا', 'En retard de plus de 30 jours', debts.overdueTotal),
        ...debts.rows.filter((r) => r.overdue > 0).slice(0, 5)
          .map((r) => moneyRow(`${r.name} — متأخر`, `${r.name} — retard`, r.overdue)),
      ],
    };
  }
  if (/صلاحيه|انتهاء|تنتهي|peremption|expire|expiration/.test(q)) {
    const stock = stockSummary({
      products: context.products || [], lots: context.lots || [],
      pendingImports: context.pendingImports || [], today,
    });
    return {
      intent: 'expiry',
      titleAr: 'الصلاحية: منتهٍ وقرب الانتهاء', titleFr: 'Péremption : expiré et proche',
      rows: [
        countRow('دفعات منتهية الصلاحية', 'Lots expirés', stock.expiredLots.length),
        countRow('دفعات تنتهي خلال 30 يومًا', 'Lots expirant sous 30 jours', stock.expiringLots.length),
        ...stock.expiringLots.slice(0, 5).map((lot) => textRow(
          lot.name || lot.code, lot.name || lot.code,
          `تنتهي ${lot.expiry} — المتبقي ${num(lot.remaining)}`,
          `expire le ${lot.expiry} — reste ${num(lot.remaining)}`,
        )),
      ],
    };
  }
  if (/مخزون|نفد|ينفد|نقص|rupture|stock faible|stock/.test(q)) {
    const stock = stockSummary({
      products: context.products || [], lots: context.lots || [],
      pendingImports: context.pendingImports || [], today,
    });
    return {
      intent: 'low-stock',
      titleAr: 'المخزون المنخفض والقرب من النفاد', titleFr: 'Stock faible et ruptures proches',
      rows: [
        moneyRow('قيمة المخزون المتاح', 'Valeur du stock disponible', stock.stockValue),
        countRow('منتجات عند الحد الأدنى أو دونه', 'Produits au minimum ou en dessous', stock.lowStock.length),
        ...stock.lowStock.slice(0, 5).map((r) => textRow(
          r.product.nameAr || r.product.code, r.product.nameFr || r.product.code,
          `المتاح ${r.available} — الحد الأدنى ${r.product.minStock}`,
          `disponible ${r.available} — minimum ${r.product.minStock}`,
        )),
      ],
      noteAr: context.post === 'sales' ? 'المخزون المعروض هنا لقطة من الإدارة وليس حجزًا.' : undefined,
      noteFr: context.post === 'sales' ? 'Le stock affiché ici est un instantané de l’administration, pas une réservation.' : undefined,
    };
  }
  if (/افضل زبون|احسن زبون|meilleur client/.test(q)) {
    const totals = new Map();
    for (const invoice of active(context.invoices || [])) {
      const row = totals.get(String(invoice.customerId)) || { total: 0, count: 0 };
      row.total = roundMoney(row.total + num(invoice.total)); row.count += 1;
      totals.set(String(invoice.customerId), row);
    }
    const ranked = [...totals.entries()].sort((a, b) => b[1].total - a[1].total).slice(0, 5);
    const nameOf = (id) => (context.customers || []).find((c) => String(c.id) === id)?.name || id;
    return {
      intent: 'top-customer',
      titleAr: 'أفضل الزبائن بمجموع الفواتير', titleFr: 'Meilleurs clients par total facturé',
      rows: ranked.length
        ? ranked.map(([id, r]) => moneyRow(nameOf(id), nameOf(id), r.total))
        : [textRow('لا فواتير بعد', 'Aucune facture', 'لا بيانات على هذا الجهاز', 'Aucune donnée sur ce poste')],
      noteAr: context.post === 'purchasing' ? 'الزبائن في برنامج المبيعات؛ هذا الجهاز للإدارة والمخزون.' : undefined,
      noteFr: context.post === 'purchasing' ? 'Les clients sont sur le poste Ventes ; ce poste est Administration & Stock.' : undefined,
    };
  }
  if (/افضل منتج|اكثر منتج|meilleur produit|plus vendu/.test(q)) {
    const totals = new Map();
    for (const invoice of active(context.invoices || [])) {
      for (const line of invoice.lines || []) {
        const row = totals.get(String(line.code)) || {
          quantity: 0, revenue: 0, nameAr: line.nameAr || line.name || line.code, nameFr: line.nameFr || line.name || line.code,
        };
        row.quantity = roundMoney(row.quantity + num(line.quantity));
        row.revenue = roundMoney(row.revenue + num(line.quantity) * num(line.price));
        totals.set(String(line.code), row);
      }
    }
    const ranked = [...totals.values()].sort((a, b) => b.quantity - a.quantity).slice(0, 5);
    return {
      intent: 'top-product',
      titleAr: 'أفضل المنتجات مبيعًا بالكمية', titleFr: 'Produits les plus vendus en quantité',
      rows: ranked.length
        ? ranked.map((r) => textRow(r.nameAr, r.nameFr, `${r.quantity} وحدة — ${r.revenue} دج`, `${r.quantity} unités — ${r.revenue} DA`))
        : [textRow('لا مبيعات بعد', 'Aucune vente', 'لا بيانات على هذا الجهاز', 'Aucune donnée sur ce poste')],
    };
  }
  if (/بعت|مبيعات|بيع|vendu|ventes|chiffre/.test(q)) {
    if (context.post === 'purchasing') {
      const confirmed = (context.pendingImports || [])
        .filter((i) => i.status === 'confirmed' && i.kind === 'exchange.report'
          && inRange(i.confirmedAt || i.at || i.date, range));
      return {
        intent: 'sales',
        titleAr: `تقارير المبيعات المستوردة — ${periodAr}`, titleFr: `Rapports de ventes importés — ${periodFr}`,
        rows: [
          moneyRow('مجموع التقارير المؤكدة', 'Total des rapports confirmés', confirmed.reduce((s, i) => s + num(i.total), 0)),
          countRow('عدد التقارير', 'Nombre de rapports', confirmed.length),
        ],
        noteAr: 'المبيعات التفصيلية في برنامج المبيعات والتوزيع.',
        noteFr: 'Le détail des ventes est sur le poste Ventes & Distribution.',
      };
    }
    const invoices = active(context.invoices || []).filter((i) => inRange(i.date || i.createdAt, range));
    const payments = active(context.payments || []).filter((p) => inRange(p.date || p.createdAt, range));
    const orders = (context.orders || []).filter((o) => o.status !== 'cancelled' && inRange(o.date || o.createdAt, range));
    return {
      intent: 'sales',
      titleAr: `المبيعات — ${periodAr}`, titleFr: `Ventes — ${periodFr}`,
      rows: [
        moneyRow('مجموع الفواتير', 'Total facturé', invoices.reduce((s, i) => s + num(i.total), 0)),
        countRow('عدد الفواتير', 'Nombre de factures', invoices.length),
        moneyRow('المحصّل فعليًا', 'Encaissé réellement', payments.reduce((s, p) => s + num(p.amount), 0)),
        countRow('الطلبيات', 'Commandes', orders.length),
      ],
    };
  }
  if (/مورد|fournisseur/.test(q)) {
    const debts = supplierDebts(context);
    return {
      intent: 'suppliers',
      titleAr: 'الموردون والمستحقات', titleFr: 'Fournisseurs et soldes',
      rows: [
        moneyRow('المجموع المستحق للموردين', 'Total dû aux fournisseurs', debts.total),
        ...debts.rows.slice(0, 5).map((r) => moneyRow(r.name, r.name, r.balance)),
      ],
    };
  }
  return {
    intent: 'unknown',
    titleAr: 'لم أفهم السؤال بعد', titleFr: 'Question non comprise',
    rows: [],
    noteAr: 'أنا مساعد محلي يجيب من بيانات هذا الجهاز فقط. جرّب: «شحال بعت اليوم؟»، «من تأخر في الدفع؟»، «ما الذي قرب ينفد؟»، «كم الربح هذا الشهر؟»، «كم المصاريف؟»، «كم الزكاة؟».',
    noteFr: 'Assistant local répondant depuis les données de ce poste uniquement. Essayez : « Combien vendu aujourd’hui ? », « Qui est en retard ? », « Stock faible ? », « Résultat du mois ? », « Charges ? », « Zakat ? ».',
  };
}
