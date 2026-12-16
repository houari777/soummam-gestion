import { useMemo, useRef, useState } from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import {
  AlertTriangle, Barcode, BellRing, Bot, Calculator, CheckCircle2, HandCoins,
  Minus, Plus, Printer, ReceiptText, Search, Send, ShoppingCart, Trash2, Zap,
} from 'lucide-react';
import { readData as read, writeData, writeMany } from './lib/data.js';
import { can } from './lib/access.js';
import { getCurrentPost } from './lib/post.js';
import { escapeHtml } from './lib/phase1.js';
import { formatMoney, todayAlgiers } from './lib/phase5.js';
import { normalizeProduct } from './lib/admin.js';
import { ACTIVITY_LOG_KEY, activityEntry } from './lib/sales.js';
import { CancelDialog, EmptyState } from './components/ui.jsx';
import {
  ASSISTANT_QUESTIONS, EXPENSES_KEY, EXPENSE_CATEGORIES, answerQuestion,
  buildExpense, buildLabels, buildQuickOrder, cancelExpense, code39Bars,
  computeAlerts, expenseCategoryLabel, expenseSummary, netOperatingResult,
  validateExpense, zakatEstimate,
} from './lib/insights.js';

const money = formatMoney;

/** Every collection the insights screens need, from this poste only. */
export function loadInsightsContext() {
  return {
    post: getCurrentPost(),
    products: read('soummam-nomenclature-v1', []),
    lots: read('soummam-stock-lots-v1', []),
    customers: read('soummam-sales-customers-v1', []),
    invoices: read('soummam-sales-invoices-v1', []),
    payments: read('soummam-sales-payments-v1', []),
    creditNotes: read('soummam-sales-credit-notes-v1', []),
    orders: read('soummam-sales-orders-v1', []),
    cashExpenses: read('soummam-cash-expenses-v1', []),
    suppliers: read('soummam-suppliers-v1', []),
    purchaseInvoices: read('soummam-purchase-invoices-v1', []),
    supplierPayments: read('soummam-supplier-payments-v1', []),
    supplierReturns: read('soummam-supplier-returns-v1', []),
    pendingImports: read('soummam-admin-pending-imports-v1', []),
    expenses: read(EXPENSES_KEY, []),
  };
}
export function currentAlertCount() {
  try { return computeAlerts(loadInsightsContext()).length; } catch { return 0; }
}

const productName = (p, ar) => (ar ? (p.nameAr || p.nameFr || p.code) : (p.nameFr || p.nameAr || p.code));

// ------------------------------------------------------------- assistant
export function AssistantModule({ language = 'ar' }) {
  const ar = language === 'ar';
  const tx = (fr, a) => (ar ? a : fr);
  const [question, setQuestion] = useState('');
  const [history, setHistory] = useState([]);
  const ask = (text) => {
    const q = String(text || '').trim();
    if (!q) return;
    const answer = answerQuestion(q, loadInsightsContext());
    setHistory((h) => [{ q, answer }, ...h].slice(0, 10));
    setQuestion('');
  };
  const renderValue = (row) => (row.unit === 'money'
    ? money(row.value)
    : row.unit === 'text' ? (ar ? row.valueAr : row.valueFr) : row.value);
  return <LanguageBoundary language={language}><div className="admin-wrap">
    <div className="purchase-notice"><Bot size={16}/>{tx(
      'Assistant local : il répond depuis les données de ce poste uniquement, sans internet ni IA cloud. Les chiffres sont ceux de votre base locale.',
      'مساعد محلي: يجيب من بيانات هذا الجهاز فقط، دون إنترنت ودون ذكاء اصطناعي سحابي. الأرقام من قاعدة بياناتك المحلية.',
    )}</div>
    <section className="purchase-panel assistant-panel">
      <h3><Bot size={17}/>{tx('Demandez au programme', 'اسأل البرنامج')}</h3>
      <div className="assistant-chips">
        {ASSISTANT_QUESTIONS.map((item) => <button key={item.id} type="button" className="assistant-chip"
          onClick={() => ask(ar ? item.ar : item.fr)}>{ar ? item.ar : item.fr}</button>)}
      </div>
      <form className="assistant-ask" onSubmit={(e) => { e.preventDefault(); ask(question); }}>
        <input value={question} onChange={(e) => setQuestion(e.target.value)}
          placeholder={tx('Ex. : combien vendu aujourd’hui ? qui est en retard ? stock faible ?', 'مثال: شحال بعت اليوم؟ من تأخر في الدفع؟ ما الذي قرب ينفد؟')}
          aria-label={tx('Votre question', 'سؤالك')}/>
        <button type="submit" className="purchase-primary"><Send size={15}/>{tx('Demander', 'اسأل')}</button>
      </form>
      {!history.length && <EmptyState>{tx('Posez une question ou touchez un exemple ci-dessus.', 'اطرح سؤالًا أو اضغط أحد الأمثلة أعلاه.')}</EmptyState>}
      {history.map((entry, i) => <article className="assistant-answer" key={`${entry.q}-${i}`}>
        <p className="assistant-question">{entry.q}</p>
        <h4>{ar ? entry.answer.titleAr : entry.answer.titleFr}</h4>
        {entry.answer.rows.length > 0 && <dl className="assistant-rows">
          {entry.answer.rows.map((row, j) => <div key={j}>
            <dt>{ar ? row.labelAr : row.labelFr}</dt><dd>{renderValue(row)}</dd>
          </div>)}
        </dl>}
        {(ar ? entry.answer.noteAr : entry.answer.noteFr) &&
          <p className="assistant-note">{ar ? entry.answer.noteAr : entry.answer.noteFr}</p>}
      </article>)}
    </section>
  </div></LanguageBoundary>;
}

// ---------------------------------------------------------------- alerts
export function AlertsModule({ language = 'ar', onNavigate }) {
  const ar = language === 'ar';
  const tx = (fr, a) => (ar ? a : fr);
  const [refreshKey, setRefreshKey] = useState(0);
  const alerts = useMemo(() => computeAlerts(loadInsightsContext()), [refreshKey]);
  const danger = alerts.filter((a) => a.severity === 'danger');
  const warning = alerts.filter((a) => a.severity === 'warning');
  const group = (title, rows, tone) => rows.length > 0 && <section className="purchase-panel" key={tone}>
    <h3><AlertTriangle size={17}/>{title} ({rows.length})</h3>
    <ul className="alert-list">
      {rows.map((alert) => <li key={alert.id} className={`alert-item alert-${alert.severity}`}>
        <div><b>{ar ? alert.titleAr : alert.titleFr}</b><span>{ar ? alert.detailAr : alert.detailFr}</span></div>
        {onNavigate && <button type="button" className="purchase-secondary"
          onClick={() => onNavigate(alert.module)}>{tx('Ouvrir', 'فتح القسم')}</button>}
      </li>)}
    </ul>
  </section>;
  return <LanguageBoundary language={language}><div className="admin-wrap">
    <div className="purchase-notice"><BellRing size={16}/>{tx(
      'Alertes calculées depuis les données locales de ce poste : stock faible, péremption, dettes en retard et soldes fournisseurs.',
      'تنبيهات محسوبة من بيانات هذا الجهاز المحلية: مخزون منخفض، قرب انتهاء الصلاحية، ديون متأخرة وأرصدة موردين مستحقة.',
    )}<button type="button" className="purchase-secondary" onClick={() => setRefreshKey((k) => k + 1)}>{tx('Actualiser', 'تحديث')}</button></div>
    {!alerts.length && <section className="purchase-panel">
      <EmptyState>{tx('Aucune alerte : stock, péremption et dettes sont sous contrôle.', 'لا تنبيهات: المخزون والصلاحية والديون تحت السيطرة.')}</EmptyState>
    </section>}
    {group(tx('Urgent', 'عاجل'), danger, 'danger')}
    {group(tx('À surveiller', 'للمتابعة'), warning, 'warning')}
  </div></LanguageBoundary>;
}

// -------------------------------------------------------------- expenses
export function ExpensesModule({ language = 'ar', actor }) {
  const ar = language === 'ar';
  const tx = (fr, a) => (ar ? a : fr);
  const [context, setContext] = useState(loadInsightsContext);
  const [period, setPeriod] = useState('month');
  const [notice, setNotice] = useState('');
  const [form, setForm] = useState({ category: 'fuel', label: '', amount: '', date: todayAlgiers(), method: 'Espèces', reference: '' });
  const [cancelling, setCancelling] = useState(null);
  const canWrite = can(actor?.role, 'expenses.write');
  const summary = useMemo(() => expenseSummary(context.expenses, { period }), [context, period]);
  const result = useMemo(() => netOperatingResult(context, { period }), [context, period]);
  const refresh = () => setContext(loadInsightsContext());
  const save = () => {
    const candidate = { ...form, amount: Number(form.amount) };
    const errors = validateExpense({ expense: candidate });
    if (errors.length) {
      setNotice(tx('Vérifiez la catégorie, le libellé, le montant et la date.', 'تحقق من الصنف والبيان والمبلغ والتاريخ.'));
      return;
    }
    const built = buildExpense({ expense: candidate, actor });
    if (writeData(EXPENSES_KEY, [built.expense, ...context.expenses], undefined, {
      audit: { action: 'expense.created', entity: 'expense', entityId: built.expense.id, details: { category: built.expense.category, amount: built.expense.amount } },
    })) {
      refresh();
      setForm({ ...form, label: '', amount: '', reference: '' });
      setNotice(tx('Charge enregistrée ; elle est déduite du résultat net.', 'تم تسجيل المصروف؛ يُخصم من النتيجة الصافية.'));
    }
  };
  const cancel = (reason) => {
    const outcome = cancelExpense({ expenses: context.expenses, expenseId: cancelling.id, reason, actor });
    setCancelling(null);
    if (outcome.ok && writeData(EXPENSES_KEY, outcome.expenses, undefined, {
      audit: { action: 'expense.cancelled', entity: 'expense', entityId: cancelling.id, reason },
    })) { refresh(); setNotice(tx('Charge annulée (documentée, conservée dans l’historique).', 'أُلغي المصروف (موثق، ويبقى في السجل).')); }
  };
  const maxCategory = Math.max(1, ...summary.byCategory.map((r) => r.total));
  const periodLabel = {
    today: tx('Aujourd’hui', 'اليوم'), week: tx('7 derniers jours', 'آخر 7 أيام'),
    month: tx('Ce mois', 'هذا الشهر'), year: tx('Cette année', 'هذه السنة'),
  }[period];
  return <LanguageBoundary language={language}><div className="admin-wrap">
    {notice && <div className="purchase-notice"><CheckCircle2 size={16}/>{notice}</div>}
    <section className="purchase-panel">
      <div className="purchase-list-head"><h3><ReceiptText size={17}/>{tx('Charges d’exploitation', 'مصاريف التشغيل')}</h3>
        <select value={period} onChange={(e) => setPeriod(e.target.value)} aria-label={tx('Période', 'الفترة')}>
          <option value="today">{tx('Aujourd’hui', 'اليوم')}</option>
          <option value="week">{tx('7 derniers jours', 'آخر 7 أيام')}</option>
          <option value="month">{tx('Ce mois', 'هذا الشهر')}</option>
          <option value="year">{tx('Cette année', 'هذه السنة')}</option>
        </select></div>
      <div className="stats-grid insights-kpis">
        <article className="stat-card tone-warning"><div className="stat-label">{tx('Charges', 'المصاريف')} — {periodLabel}</div><div className="stat-value">{money(summary.total)}</div></article>
        {result.post === 'sales' ? <>
          <article className="stat-card tone-info"><div className="stat-label">{tx('Facturé', 'المفوتر')} — {periodLabel}</div><div className="stat-value">{money(result.invoiced)}</div></article>
          <article className="stat-card tone-primary"><div className="stat-label">{tx('Résultat net d’exploitation*', 'النتيجة الصافية التشغيلية*')}</div><div className="stat-value">{money(result.net)}</div></article>
        </> : <>
          <article className="stat-card tone-info"><div className="stat-label">{tx('Marge estimée en stock', 'الهامش التقديري في المخزون')}</div><div className="stat-value">{money(result.estimatedMargin)}</div></article>
          <article className="stat-card tone-primary"><div className="stat-label">{tx('Résultat estimé après charges', 'النتيجة التقديرية بعد المصاريف')}</div><div className="stat-value">{money(result.net)}</div></article>
        </>}
      </div>
      <p className="assistant-note">{result.post === 'sales'
        ? tx('* Facturé − avoirs − charges − dépenses de caisse, avant coût d’achat (base achats sur l’autre poste). Les charges saisies ici ne sont pas les dépenses de caisse du jour.',
          '* المفوتر − إشعارات الخصم − المصاريف − مصاريف الصندوق، قبل تكلفة الشراء (قاعدة المشتريات على الجهاز الآخر). المصاريف هنا غير مصاريف صندوق اليوم.')
        : tx('Marge estimée du stock de ce poste moins les charges de la période ; les ventes réelles sont sur le poste Ventes.',
          'الهامش التقديري لمخزون هذا الجهاز ناقص مصاريف الفترة؛ المبيعات الفعلية في برنامج المبيعات.')}</p>
      {summary.byCategory.map((row) => <div className="admin-bar-row" key={row.category}>
        <b>{expenseCategoryLabel(row.category, language)}</b>
        <span><i style={{ width: `${Math.max(4, row.total / maxCategory * 100)}%` }}/></span>
        <em>{money(row.total)}</em>
      </div>)}
    </section>
    {canWrite && <section className="purchase-panel">
      <h3>{tx('Nouvelle charge', 'مصروف جديد')}</h3>
      <div className="purchase-fields">
        <label>{tx('Catégorie', 'الصنف')}<select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
          {EXPENSE_CATEGORIES.map((c) => <option key={c.id} value={c.id}>{ar ? c.ar : c.fr}</option>)}
        </select></label>
        <label>{tx('Libellé', 'البيان')}<input value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} placeholder={tx('Ex. : carburant camion', 'مثال: وقود الشاحنة')}/></label>
        <label>{tx('Montant (DA)', 'المبلغ (دج)')}<input type="number" min="0" step="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })}/></label>
        <label>{tx('Date', 'التاريخ')}<input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })}/></label>
        <label>{tx('Référence', 'المرجع')}<input value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })}/></label>
        <button type="button" className="purchase-primary" onClick={save}><Plus size={15}/>{tx('Enregistrer la charge', 'تسجيل المصروف')}</button>
      </div>
    </section>}
    <section className="purchase-panel">
      <h3>{tx('Historique des charges', 'سجل المصاريف')}</h3>
      {!context.expenses.length ? <EmptyState>{tx('Aucune charge enregistrée.', 'لا مصاريف مسجلة بعد.')}</EmptyState>
        : <div className="purchase-table-scroll"><table className="purchase-table">
          <thead><tr><th>{tx('Date', 'التاريخ')}</th><th>{tx('Catégorie', 'الصنف')}</th><th>{tx('Libellé', 'البيان')}</th><th>{tx('Montant', 'المبلغ')}</th><th>{tx('Par', 'بواسطة')}</th><th>{tx('État', 'الحالة')}</th><th>{tx('Action', 'الإجراء')}</th></tr></thead>
          <tbody>{context.expenses.map((expense) => <tr key={expense.id} className={expense.cancelledAt ? 'row-cancelled' : ''}>
            <td>{expense.date}</td><td>{expenseCategoryLabel(expense.category, language)}</td>
            <td>{expense.label}{expense.cancellationReason ? ` — ${expense.cancellationReason}` : ''}</td>
            <td>{money(expense.amount)}</td><td>{expense.createdBy || '—'}</td>
            <td>{expense.cancelledAt ? tx('Annulée', 'ملغاة') : tx('Active', 'سارية')}</td>
            <td>{canWrite && !expense.cancelledAt && <button type="button" className="danger-action" onClick={() => setCancelling(expense)}>{tx('Annuler', 'إلغاء موثق')}</button>}</td>
          </tr>)}</tbody></table></div>}
    </section>
    <CancelDialog open={Boolean(cancelling)} language={language}
      title={tx('Annuler cette charge ?', 'إلغاء هذا المصروف؟')}
      message={cancelling ? `${cancelling.label} — ${money(cancelling.amount)}` : ''}
      confirmLabel={tx('Annuler la charge', 'إلغاء المصروف')}
      onCancel={() => setCancelling(null)} onConfirm={cancel}/>
  </div></LanguageBoundary>;
}

// ----------------------------------------------------------------- zakat
export function ZakatModule({ language = 'ar' }) {
  const ar = language === 'ar';
  const tx = (fr, a) => (ar ? a : fr);
  const [context] = useState(loadInsightsContext);
  const [cash, setCash] = useState('');
  const [rate, setRate] = useState('2.5');
  const [nisab, setNisab] = useState('');
  const [deduct, setDeduct] = useState(false);
  const z = useMemo(() => zakatEstimate(context, {
    cash: Number(cash) || 0, rate: Number(rate) || 0,
    nisab: Number(nisab) || 0, deductSupplierDebts: deduct,
  }), [context, cash, rate, nisab, deduct]);
  const rows = [
    [tx('Valeur du stock disponible (prix d’achat)', 'قيمة المخزون المتاح (بسعر الشراء)'), z.stockValue],
    [tx('Créances clients récupérables', 'ديون الزبائن المرجوّة'), z.receivables],
    [tx('Espèces et banque saisies', 'النقد والبنك المدخل'), z.cash],
    ...(z.deductSupplierDebts ? [[tx('Moins : soldes fournisseurs', 'ناقص: أرصدة الموردين المستحقة'), -z.supplierDebts]] : []),
    [tx('Base estimée', 'الوعاء التقديري'), z.base],
  ];
  return <LanguageBoundary language={language}><div className="admin-wrap">
    <div className="purchase-notice"><HandCoins size={16}/>{tx(
      'Estimation locale : stock + créances récupérables + espèces saisies. Vérifiez la base finale avec un comptable ou un savant ; le programme ne tranche pas à votre place.',
      'تقدير محلي: المخزون + الديون المرجوّة + النقد المدخل. تحقق من الوعاء النهائي مع محاسب أو عالم؛ البرنامج لا يفتي مكانك.',
    )}</div>
    <section className="purchase-panel">
      <h3><Calculator size={17}/>{tx('Calculateur de zakat (estimation)', 'حاسبة الزكاة (تقديرية)')}</h3>
      <div className="purchase-fields">
        <label>{tx('Espèces / banque (DA)', 'النقد / البنك (دج)')}<input type="number" min="0" step="0.01" value={cash} onChange={(e) => setCash(e.target.value)}/></label>
        <label>{tx('Taux (%)', 'النسبة (%)')}<input type="number" min="0" max="100" step="0.1" value={rate} onChange={(e) => setRate(e.target.value)}/></label>
        <label>{tx('Nisab (DA, optionnel)', 'النصاب (دج، اختياري)')}<input type="number" min="0" step="0.01" value={nisab} onChange={(e) => setNisab(e.target.value)}/></label>
        {context.post === 'purchasing' && <label className="insights-check">
          <input type="checkbox" checked={deduct} onChange={(e) => setDeduct(e.target.checked)}/>
          {tx(`Déduire les soldes fournisseurs (${money(z.supplierDebts)})`, `خصم أرصدة الموردين المستحقة (${money(z.supplierDebts)})`)}
        </label>}
      </div>
      <dl className="assistant-rows zakat-rows">
        {rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{money(value)}</dd></div>)}
      </dl>
      <div className="zakat-result">
        <span>{tx('Zakat estimée', 'الزكاة التقديرية')} ({z.rate}%)</span>
        <strong>{money(z.zakat)}</strong>
        {z.belowNisab && <small>{tx('Base inférieure au nisab saisi : aucune zakat estimée.', 'الوعاء دون النصاب المدخل: لا زكاة تقديرية.')}</small>}
        {context.post === 'purchasing' && <small>{tx('Les créances clients sont sur le poste Ventes ; ajoutez-les ici via les espèces si besoin.', 'ديون الزبائن في برنامج المبيعات؛ أضفها هنا ضمن النقد عند الحاجة.')}</small>}
        {context.post === 'sales' && <small>{tx('Le stock affiché est l’instantané de l’administration.', 'المخزون المعروض لقطة من الإدارة.')}</small>}
      </div>
    </section>
  </div></LanguageBoundary>;
}

// ---------------------------------------------------------------- labels
function BarcodeSvg({ value }) {
  const { bars, totalWidth } = code39Bars(value);
  return <svg className="barcode-svg" viewBox={`0 0 ${totalWidth} 40`} preserveAspectRatio="none" aria-hidden="true">
    {bars.map((bar, i) => <rect key={i} x={bar.x} y="0" width={bar.width} height="40" fill="#111"/>)}
  </svg>;
}
export function LabelsModule({ language = 'ar' }) {
  const ar = language === 'ar';
  const tx = (fr, a) => (ar ? a : fr);
  const [context] = useState(loadInsightsContext);
  const products = useMemo(() => context.products.map(normalizeProduct).filter((p) => p.status === 'active'), [context]);
  const [selected, setSelected] = useState(() => new Set(products.map((p) => String(p.id))));
  const [copies, setCopies] = useState('1');
  const [notice, setNotice] = useState('');
  const labels = useMemo(
    () => buildLabels(products.filter((p) => selected.has(String(p.id))), { copies: Number(copies) || 1 }),
    [products, selected, copies],
  );
  const toggle = (id) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const print = () => {
    const w = window.open('', '_blank');
    if (!w) {
      setNotice(tx('Autorisez les fenêtres surgissantes pour imprimer les étiquettes.', 'اسمح بالنوافذ المنبثقة لطباعة الملصقات.'));
      return;
    }
    const cells = labels.map((label) => {
      const { bars, totalWidth } = code39Bars(label.barcode);
      const rects = bars.map((b) => `<rect x="${b.x}" y="0" width="${b.width}" height="40" fill="#111"/>`).join('');
      return `<div class="label"><b>${escapeHtml(ar ? label.nameAr : label.nameFr)}</b>
        <span>${escapeHtml(label.code)} · ${escapeHtml(label.unit)}${label.pack ? ` · ${escapeHtml(label.pack)}` : ''}</span>
        <svg viewBox="0 0 ${totalWidth} 40" preserveAspectRatio="none">${rects}</svg>
        <small dir="ltr">${escapeHtml(label.barcode)}</small>
        <strong>${escapeHtml(money(label.price))}</strong></div>`;
    }).join('');
    w.document.write(`<!doctype html><html lang="${language}" dir="${ar ? 'rtl' : 'ltr'}"><head><meta charset="utf-8">
      <title>${escapeHtml(tx('Étiquettes produits', 'ملصقات المنتجات'))}</title><style>
      body{font-family:Tahoma,Arial,sans-serif;margin:10mm}.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:4mm}
      .label{border:1px solid #999;border-radius:3mm;padding:3mm;display:flex;flex-direction:column;gap:1mm;break-inside:avoid}
      .label svg{width:100%;height:12mm}.label strong{font-size:16pt}.label span,.label small{color:#444;font-size:9pt}
      </style></head><body><div class="grid">${cells}</div><script>window.print()</script></body></html>`);
    w.document.close();
  };
  return <LanguageBoundary language={language}><div className="admin-wrap">
    {notice && <div className="purchase-notice">{notice}</div>}
    <section className="purchase-panel">
      <div className="purchase-list-head"><h3><Barcode size={17}/>{tx('Étiquettes codes-barres', 'ملصقات الباركود')}</h3>
        <div className="labels-actions">
          <label>{tx('Copies', 'النسخ')}<input type="number" min="1" max="100" value={copies} onChange={(e) => setCopies(e.target.value)}/></label>
          <button type="button" className="purchase-primary" disabled={!labels.length} onClick={print}>
            <Printer size={15}/>{tx('Imprimer', 'طباعة')} ({labels.length})
          </button>
        </div></div>
      <p className="assistant-note">{tx(
        'Nom, prix approuvé et code-barres (Code 39) de chaque produit actif. Le prix imprimé est le prix approuvé par l’administration.',
        'الاسم والسعر المعتمد والباركود (Code 39) لكل منتج نشط. السعر المطبوع هو السعر المعتمد من الإدارة.',
      )}</p>
      {!products.length ? <EmptyState>{tx('Aucun produit actif au catalogue.', 'لا منتجات نشطة في الكتالوج.')}</EmptyState> : <>
        <div className="labels-picker">
          {products.map((p) => <label key={p.id} className="insights-check">
            <input type="checkbox" checked={selected.has(String(p.id))} onChange={() => toggle(String(p.id))}/>
            {productName(p, ar)} · {p.code}
          </label>)}
        </div>
        <div className="labels-grid">
          {labels.slice(0, 60).map((label, i) => <div className="product-label" key={`${label.code}-${i}`}>
            <b>{ar ? label.nameAr : label.nameFr}</b>
            <span>{label.code} · {label.unit}{label.pack ? ` · ${label.pack}` : ''}</span>
            <BarcodeSvg value={label.barcode}/>
            <small dir="ltr">{label.barcode}</small>
            <strong>{money(label.price)}</strong>
          </div>)}
        </div>
        {labels.length > 60 && <p className="assistant-note">{tx(
          `Aperçu des 60 premières étiquettes ; l’impression contient les ${labels.length}.`,
          `معاينة أول 60 ملصقًا؛ الطباعة تشمل كل ${labels.length}.`,
        )}</p>}
      </>}
    </section>
  </div></LanguageBoundary>;
}

// ------------------------------------------------------------- quick sale
export function QuickSaleModule({ language = 'ar', actor }) {
  const ar = language === 'ar';
  const tx = (fr, a) => (ar ? a : fr);
  const [context, setContext] = useState(loadInsightsContext);
  const [query, setQuery] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [cart, setCart] = useState([]); // [{code, quantity}]
  const [notice, setNotice] = useState('');
  const searchRef = useRef(null);
  const canWrite = can(actor?.role, 'sales.write');
  const products = useMemo(() => context.products.map(normalizeProduct)
    .filter((p) => p.status === 'active' && p.approvedPrice > 0), [context]);
  const stockOf = (code) => context.lots
    .filter((l) => l.code === code && !l.quarantined && !l.damaged)
    .reduce((s, l) => s + Math.max(0, Number(l.remaining) || 0), 0);
  const visible = products.filter((p) => {
    const q = query.trim().toLowerCase();
    return !q || [p.code, p.barcode, p.nameAr, p.nameFr].some((v) => String(v || '').toLowerCase().includes(q));
  }).slice(0, 24);
  const add = (product) => setCart((prev) => {
    const existing = prev.find((l) => l.code === product.code);
    return existing
      ? prev.map((l) => (l.code === product.code ? { ...l, quantity: l.quantity + 1 } : l))
      : [...prev, { code: product.code, quantity: 1 }];
  });
  const scanSubmit = (event) => {
    event.preventDefault();
    const wanted = query.trim().toLowerCase();
    const exact = products.find((p) => String(p.code).toLowerCase() === wanted
      || String(p.barcode || '').trim() === query.trim());
    if (exact) { add(exact); setQuery(''); setNotice(''); }
    else setNotice(tx('Code introuvable au catalogue approuvé.', 'الرمز غير موجود في الكتالوج المعتمد.'));
    searchRef.current?.focus();
  };
  const setQty = (code, quantity) => setCart((prev) => (quantity <= 0
    ? prev.filter((l) => l.code !== code)
    : prev.map((l) => (l.code === code ? { ...l, quantity } : l))));
  const total = cart.reduce((sum, line) => {
    const product = products.find((p) => p.code === line.code);
    return sum + (product ? product.approvedPrice * line.quantity : 0);
  }, 0);
  const create = () => {
    const result = buildQuickOrder({
      customerId, lines: cart, catalog: context.products, orders: context.orders, actor,
    });
    if (!result.ok) {
      setNotice(tx(
        'Commande refusée : choisissez un client et des produits du catalogue approuvé.',
        'رُفض الطلب: اختر زبونًا ومنتجات من الكتالوج المعتمد.',
      ));
      return;
    }
    const activity = [activityEntry({
      type: 'order.created', entity: 'order', entityId: result.order.id, actor,
      details: { number: result.order.number, source: 'quick-sale' },
    }), ...read(ACTIVITY_LOG_KEY, [])];
    if (writeMany([
      ['soummam-sales-orders-v1', [result.order, ...context.orders]],
      [ACTIVITY_LOG_KEY, activity],
    ], undefined, { audit: { action: 'order.quick-created', entity: 'order', entityId: result.order.id, details: { number: result.order.number, total: result.order.total } } })) {
      setCart([]);
      setContext(loadInsightsContext());
      setNotice(tx(
        `Commande ${result.order.number} créée (${money(result.order.total)}). Le stock ne sera déduit qu’après confirmation de l’administration.`,
        `أُنشئ الطلب ${result.order.number} (${money(result.order.total)}). لن يُخصم المخزون إلا بعد تأكيد الإدارة.`,
      ));
      searchRef.current?.focus();
    }
  };
  return <LanguageBoundary language={language}><div className="admin-wrap">
    {notice && <div className="purchase-notice"><Zap size={16}/>{notice}</div>}
    <section className="purchase-panel">
      <h3><Zap size={17}/>{tx('Commande rapide', 'طلب سريع')}</h3>
      <p className="assistant-note">{tx(
        'Scannez le code-barres (douchette en mode clavier) ou touchez un produit. Prix approuvés verrouillés, comme toutes les commandes.',
        'امسح الباركود بالسكانير (كلوحة مفاتيح) أو اضغط منتجًا. الأسعار المعتمدة مقفلة كما في كل الطلبيات.',
      )}</p>
      <form className="quick-search" onSubmit={scanSubmit}>
        <Search size={16}/>
        <input ref={searchRef} autoFocus value={query} onChange={(e) => setQuery(e.target.value)}
          placeholder={tx('Code-barres, code ou nom du produit…', 'الباركود أو رمز المنتج أو اسمه…')}
          aria-label={tx('Recherche produit', 'بحث منتج')}/>
        <button type="submit" className="purchase-secondary">{tx('Ajouter', 'إضافة')}</button>
      </form>
      {!visible.length ? <EmptyState>{tx('Aucun produit approuvé ne correspond.', 'لا منتج معتمد مطابق.')}</EmptyState>
        : <div className="quick-grid">
          {visible.map((p) => <button key={p.id} type="button" className="quick-product" disabled={!canWrite} onClick={() => add(p)}>
            <b>{productName(p, ar)}</b>
            <span>{p.code} · {tx('stock affiché', 'المخزون المعروض')} {stockOf(p.code)}</span>
            <strong>{money(p.approvedPrice)}</strong>
          </button>)}
        </div>}
    </section>
    <section className="purchase-panel">
      <h3><ShoppingCart size={17}/>{tx('Panier', 'السلة')} — {money(total)}</h3>
      {!cart.length ? <EmptyState>{tx('Panier vide : scannez ou touchez un produit.', 'السلة فارغة: امسح أو اضغط منتجًا.')}</EmptyState>
        : <ul className="quick-cart">
          {cart.map((line) => {
            const product = products.find((p) => p.code === line.code);
            if (!product) return null;
            return <li key={line.code}>
              <div><b>{productName(product, ar)}</b><span>{money(product.approvedPrice)} × {line.quantity} = {money(product.approvedPrice * line.quantity)}</span></div>
              <div className="quick-qty">
                <button type="button" aria-label={tx('Diminuer', 'إنقاص')} onClick={() => setQty(line.code, line.quantity - 1)}><Minus size={15}/></button>
                <input type="number" min="0" step="1" value={line.quantity} aria-label={tx('Quantité', 'الكمية')}
                  onChange={(e) => setQty(line.code, Number(e.target.value) || 0)}/>
                <button type="button" aria-label={tx('Augmenter', 'زيادة')} onClick={() => setQty(line.code, line.quantity + 1)}><Plus size={15}/></button>
                <button type="button" className="danger-action" aria-label={tx('Retirer', 'حذف')} onClick={() => setQty(line.code, 0)}><Trash2 size={15}/></button>
              </div>
            </li>;
          })}
        </ul>}
      <div className="purchase-fields quick-checkout">
        <label>{tx('Client', 'الزبون')}<select value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
          <option value="">{tx('Choisir le client', 'اختر الزبون')}</option>
          {context.customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select></label>
        {canWrite && <button type="button" className="purchase-primary" disabled={!cart.length || !customerId} onClick={create}>
          <CheckCircle2 size={15}/>{tx('Créer la commande', 'إنشاء الطلب')} — {money(total)}
        </button>}
      </div>
    </section>
  </div></LanguageBoundary>;
}
