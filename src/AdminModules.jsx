import { useMemo, useState } from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import { codeLabel } from './lib/i18n.js';
import { AlertTriangle, BarChart3, Boxes, CheckCircle2, Download, FileSpreadsheet, FileText, Hourglass, Printer, ShieldCheck, ShoppingBag, TrendingUp, Wallet, Warehouse, XCircle } from 'lucide-react';
import { readData as read, readObject, recordAudit, writeData, writeMany } from './lib/data.js';
import { XLSX_MIME, buildCsv, buildReportHtml, buildXlsx, downloadBytes, downloadText, savePdfReport } from './lib/export.js';
import { can } from './lib/access.js';
import { EmptyState } from './components/ui.jsx';
import { formatMoney, newId, todayAlgiers } from './lib/phase5.js';
import {
  ADMIN_SETTINGS_KEY, DEFAULT_ADMIN_SETTINGS, EXCHANGE_LOG_KEY, PENDING_IMPORTS_KEY,
  PRICE_HISTORY_KEY, SUPPLIER_PAYMENTS_KEY, adminDashboard, adminReportRows,
  confirmPendingImport, markDamaged, rejectPendingImport,
  supplierStatement, transferStock, validateSupplierPayment,
} from './lib/admin.js';
import { EXPENSES_KEY, expenseSummary, netOperatingResult } from './lib/insights.js';

const money = formatMoney;
function loadAdminData() {
  return {
    'soummam-nomenclature-v1': read('soummam-nomenclature-v1', []),
    'soummam-suppliers-v1': read('soummam-suppliers-v1', []),
    'soummam-purchase-invoices-v1': read('soummam-purchase-invoices-v1', []),
    'soummam-stock-lots-v1': read('soummam-stock-lots-v1', []),
    'soummam-stock-movements-v1': read('soummam-stock-movements-v1', []),
    'soummam-supplier-returns-v1': read('soummam-supplier-returns-v1', []),
    [PENDING_IMPORTS_KEY]: read(PENDING_IMPORTS_KEY, []),
    [EXCHANGE_LOG_KEY]: read(EXCHANGE_LOG_KEY, []),
    [SUPPLIER_PAYMENTS_KEY]: read(SUPPLIER_PAYMENTS_KEY, []),
    [PRICE_HISTORY_KEY]: read(PRICE_HISTORY_KEY, []),
    [ADMIN_SETTINGS_KEY]: { ...DEFAULT_ADMIN_SETTINGS, ...readObject(ADMIN_SETTINGS_KEY, {}) },
    [EXPENSES_KEY]: read(EXPENSES_KEY, []),
  };
}

export function AdminDashboard({ language = 'ar', actor }) {
  const ar = language === 'ar';
  const tx = (fr, arText) => (ar ? arText : fr);
  const [data, setData] = useState(loadAdminData);
  const [notice, setNotice] = useState(tx('Le stock affiché côté ventes n’est pas une réservation. Aucune déduction sans confirmation ici.', 'المخزون المعروض في المبيعات ليس حجزًا. لا خصم دون تأكيد هنا.'));
  const stats = useMemo(() => adminDashboard(data), [data]);
  const canWrite = can(actor?.role, 'purchases.write');
  const maxTop = Math.max(1, ...stats.topMoving.map((r) => r.quantity));
  const refresh = () => setData(loadAdminData());
  const confirm = (item) => {
    const result = confirmPendingImport({
      pendingImports: data[PENDING_IMPORTS_KEY], lots: data['soummam-stock-lots-v1'],
      movements: data['soummam-stock-movements-v1'], importId: item.id,
      policy: stats.policy, actor,
    });
    if (!result.ok) { setNotice(tx(`Confirmation refusée : ${codeLabel(result.error, 'fr')} ${result.code || ''}`, `رُفض التأكيد: ${codeLabel(result.error, 'ar')} ${result.code || ''}`)); return; }
    const log = [{ id: newId('exchange-'), direction: 'admin-confirmation', type: item.kind, recordId: item.sourceRecordId, at: new Date().toISOString(), actorUsername: actor?.username, result: 'confirmed', policy: stats.policy }, ...data[EXCHANGE_LOG_KEY]];
    if (!writeMany([
      [PENDING_IMPORTS_KEY, result.pendingImports],
      ['soummam-stock-lots-v1', result.lots],
      ['soummam-stock-movements-v1', result.movements],
      [EXCHANGE_LOG_KEY, log],
    ], undefined, { audit: { action: 'exchange.import-confirmed', entity: 'pending-import', entityId: item.id, details: { kind: item.kind, policy: stats.policy } } })) {
      setNotice(tx('Échec de sauvegarde, rien confirmé.', 'تعذر الحفظ، لم يُؤكد شيء.')); return;
    }
    refresh(); setNotice(tx('Import confirmé et stock mis à jour.', 'تم تأكيد الاستيراد وتحديث المخزون.'));
  };
  const reject = (item) => {
    const reason = window.prompt(tx('Motif du rejet (obligatoire)', 'سبب الرفض (إلزامي)'));
    if (!reason) return;
    const result = rejectPendingImport({ pendingImports: data[PENDING_IMPORTS_KEY], importId: item.id, reason, actor });
    if (result.ok && writeData(PENDING_IMPORTS_KEY, result.pendingImports, undefined, { audit: { action: 'exchange.import-rejected', entity: 'pending-import', entityId: item.id, reason } })) refresh();
  };
  const setPolicy = (policy) => {
    const settings = { ...data[ADMIN_SETTINGS_KEY], allocationPolicy: policy };
    if (writeData(ADMIN_SETTINGS_KEY, settings, undefined, { audit: { action: 'admin.allocation-policy', entity: 'settings', details: { policy } } })) refresh();
  };
  const pending = data[PENDING_IMPORTS_KEY].filter((i) => i.status === 'pending');
  return <LanguageBoundary language={language}><div className="admin-wrap">
    <div className="purchase-notice"><ShieldCheck size={16}/>{notice}</div>
    <section className="admin-hero">
      <div><span className="brand-placeholder" aria-label="SOUMMAM">SOUMMAM</span><h2>{tx('Administration & Stock', 'الإدارة والمخزون')}</h2><p>{tx('Catalogue, prix approuvés, lots et confirmations d’échange.', 'الكتالوج والأسعار المعتمدة والدفعات وتأكيدات التبادل.')}</p></div>
      <label>{tx('Politique de sortie', 'سياسة الصرف')}<select value={stats.policy} disabled={!canWrite} onChange={(e) => setPolicy(e.target.value)}><option>FEFO</option><option>FIFO</option></select></label>
    </section>
    <section className="stats-grid">
      {[
        [tx('Achats réceptionnés', 'المشتريات المستلمة'), money(stats.purchasesTotal), ShoppingBag, 'tone-primary'],
        [tx('Valeur du stock', 'قيمة المخزون'), money(stats.stock.stockValue), Wallet, 'tone-info'],
        [tx('Unités disponibles', 'الوحدات المتاحة'), stats.stock.availableUnits, Boxes, 'tone-mint'],
        [tx('En attente de confirmation', 'بانتظار التأكيد'), stats.pendingImports, Hourglass, 'tone-warning'],
        [tx('Stock faible', 'نقص المخزون'), stats.stock.lowStock.length, AlertTriangle, 'tone-danger'],
        [tx('Péremption proche', 'قرب انتهاء الصلاحية'), stats.stock.expiringLots.length, Hourglass, 'tone-warning'],
        [tx('Ventes importées confirmées', 'المبيعات المستوردة المؤكدة'), money(stats.importedSalesTotal), TrendingUp, 'tone-primary'],
        [tx('Réservé en attente (non déduit)', 'محجوز معلّق (غير مخصوم)'), stats.stock.reservedUnits, Warehouse, 'tone-info'],
      ].map(([label, value, icon, tone]) => { const KpiIcon = icon; return <article className={`stat-card ${tone}`} key={label}><span className="stat-icon"><KpiIcon size={19}/></span><div className="stat-label">{label}</div><div className="stat-value">{value}</div></article>; })}
    </section>
    <section className="purchase-panel"><h3><BarChart3 size={17}/>{tx('Produits les plus mouvementés', 'المنتجات الأكثر حركة')}</h3>
      {!stats.topMoving.length ? <EmptyState>{tx('Aucun mouvement.', 'لا حركات بعد.')}</EmptyState> : stats.topMoving.map((row) => <div className="admin-bar-row" key={row.code}><b>{row.code}</b><span><i style={{ width: `${Math.max(4, row.quantity / maxTop * 100)}%` }}/></span><em>{row.quantity}</em></div>)}
    </section>
    <section className="purchase-panel"><h3>{tx('Imports ventes en attente', 'استيرادات المبيعات المعلّقة')}</h3>
      {!pending.length ? <EmptyState>{tx('Aucun import en attente.', 'لا استيرادات معلّقة.')}</EmptyState> : <div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>{tx('Type', 'النوع')}</th><th>{tx('Document', 'الوثيقة')}</th><th>{tx('Lignes', 'السطور')}</th><th>{tx('Total', 'الإجمالي')}</th><th>{tx('Action', 'الإجراء')}</th></tr></thead><tbody>
        {pending.map((item) => <tr key={item.id}><td>{codeLabel(item.kind, language)}</td><td>{item.sourceNumber || item.sourceRecordId}</td><td>{(item.lines || []).map((l) => `${l.code}×${l.quantity}`).join(', ')}</td><td>{money(item.total)}</td><td>{canWrite && <><button className="purchase-primary" onClick={() => confirm(item)}><CheckCircle2 size={14}/>{tx('Confirmer', 'تأكيد')}</button> <button className="danger-action" onClick={() => reject(item)}><XCircle size={14}/>{tx('Rejeter', 'رفض')}</button></>}</td></tr>)}
      </tbody></table></div>}
    </section>
  </div></LanguageBoundary>;
}

export function AdminOperations({ language = 'ar', actor }) {
  const ar = language === 'ar'; const tx = (fr, a) => (ar ? a : fr);
  const [data, setData] = useState(loadAdminData);
  const [notice, setNotice] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [payment, setPayment] = useState({ amount: '', date: todayAlgiers(), method: 'Espèces', reference: '' });
  const [stockForm, setStockForm] = useState({ lotId: '', quantity: '1', toLocation: '', reason: '', document: '' });
  const canWrite = can(actor?.role, 'purchases.write');
  const statement = supplierId ? supplierStatement({ supplierId, invoices: data['soummam-purchase-invoices-v1'], payments: data[SUPPLIER_PAYMENTS_KEY], returns: data['soummam-supplier-returns-v1'] }) : null;
  const refresh = () => setData(loadAdminData());
  const savePayment = () => {
    const candidate = { ...payment, supplierId, amount: Number(payment.amount) };
    const errors = validateSupplierPayment({ payment: candidate, payments: data[SUPPLIER_PAYMENTS_KEY], balance: statement?.balance });
    if (errors.length) { setNotice(errors.map((e) => codeLabel(e, language)).join('، ')); return; }
    const next = [{ ...candidate, id: newId('supplier-payment-'), createdAt: new Date().toISOString(), createdBy: actor?.username }, ...data[SUPPLIER_PAYMENTS_KEY]];
    if (writeData(SUPPLIER_PAYMENTS_KEY, next, undefined, { audit: { action: 'supplier.payment', entity: 'supplier', entityId: supplierId, details: { amount: candidate.amount, reference: candidate.reference } } })) { refresh(); setNotice(tx('Paiement enregistré.', 'تم تسجيل الدفعة.')); }
  };
  const stockAction = (kind) => {
    const args = { lots: data['soummam-stock-lots-v1'], movements: data['soummam-stock-movements-v1'], lotId: stockForm.lotId, quantity: Number(stockForm.quantity), toLocation: stockForm.toLocation, reason: stockForm.reason, document: stockForm.document, actor };
    const result = kind === 'transfer' ? transferStock(args) : markDamaged(args);
    if (!result.ok) { setNotice(codeLabel(result.error, language)); return; }
    if (writeMany([['soummam-stock-lots-v1', result.lots], ['soummam-stock-movements-v1', result.movements]], undefined, { audit: { action: kind === 'transfer' ? 'stock.transfer' : 'stock.damaged', entity: 'stock-lot', entityId: stockForm.lotId } })) { refresh(); setNotice(tx('Opération enregistrée.', 'تم تسجيل العملية.')); }
  };
  return <LanguageBoundary language={language}><div className="admin-wrap">
    {notice && <div className="purchase-notice">{notice}</div>}
    <section className="purchase-panel"><h3>{tx('Relevé fournisseur et paiements', 'كشف المورد والمدفوعات')}</h3>
      <div className="purchase-fields">
        <label>{tx('Fournisseur', 'المورد')}<select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}><option value="">{tx('Choisir', 'اختر')}</option>{data['soummam-suppliers-v1'].map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label>{tx('Montant', 'المبلغ')}<input type="number" min="0" step="0.01" value={payment.amount} onChange={(e) => setPayment({ ...payment, amount: e.target.value })}/></label>
        <label>{tx('Date', 'التاريخ')}<input type="date" value={payment.date} onChange={(e) => setPayment({ ...payment, date: e.target.value })}/></label>
        <label>{tx('Référence', 'المرجع')}<input value={payment.reference} onChange={(e) => setPayment({ ...payment, reference: e.target.value })}/></label>
        {canWrite && <button className="purchase-primary" onClick={savePayment}>{tx('Enregistrer le paiement', 'تسجيل الدفعة')}</button>}
      </div>
      {statement && <p><b>{tx('Facturé', 'المفوتر')}:</b> {money(statement.invoiced)} · <b>{tx('Payé', 'المدفوع')}:</b> {money(statement.paid)} · <b>{tx('Retours', 'المرتجعات')}:</b> {money(statement.returned)} · <b>{tx('Solde', 'الرصيد')}:</b> {money(statement.balance)}</p>}
    </section>
    <section className="purchase-panel"><h3>{tx('Transfert interne / avarie', 'تحويل داخلي / تالف')}</h3>
      <div className="purchase-fields">
        <label>{tx('Lot', 'الدفعة')}<select value={stockForm.lotId} onChange={(e) => setStockForm({ ...stockForm, lotId: e.target.value })}><option value="">{tx('Choisir', 'اختر')}</option>{data['soummam-stock-lots-v1'].filter((l) => Number(l.remaining) > 0).map((l) => <option key={l.id} value={l.id}>{l.code} · {l.lot} · {l.remaining}</option>)}</select></label>
        <label>{tx('Quantité', 'الكمية')}<input type="number" min="0.01" step="0.01" value={stockForm.quantity} onChange={(e) => setStockForm({ ...stockForm, quantity: e.target.value })}/></label>
        <label>{tx('Destination', 'الوجهة')}<input value={stockForm.toLocation} onChange={(e) => setStockForm({ ...stockForm, toLocation: e.target.value })}/></label>
        <label>{tx('Motif avarie', 'سبب التلف')}<input value={stockForm.reason} onChange={(e) => setStockForm({ ...stockForm, reason: e.target.value })}/></label>
        <label>{tx('Document', 'الوثيقة')}<input value={stockForm.document} onChange={(e) => setStockForm({ ...stockForm, document: e.target.value })}/></label>
        {canWrite && <><button className="purchase-primary" onClick={() => stockAction('transfer')}>{tx('Transférer', 'تحويل')}</button><button className="danger-action" onClick={() => stockAction('damage')}>{tx('Marquer avarié', 'تسجيل تالف')}</button></>}
      </div>
    </section>
    <section className="purchase-panel"><h3>{tx('Historique des prix', 'سجل الأسعار')}</h3>
      {!data[PRICE_HISTORY_KEY].length ? <EmptyState>{tx('Aucun changement de prix.', 'لا تغييرات أسعار بعد.')}</EmptyState> : <div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>{tx('Date', 'التاريخ')}</th><th>Code</th><th>{tx('Ancien', 'القديم')}</th><th>{tx('Nouveau', 'الجديد')}</th><th>{tx('Type', 'النوع')}</th><th>{tx('Par', 'بواسطة')}</th></tr></thead><tbody>{data[PRICE_HISTORY_KEY].map((h) => <tr key={h.id}><td>{String(h.at).slice(0, 10)}</td><td>{h.code}</td><td>{money(h.previousPrice)}</td><td>{money(h.newPrice)}</td><td>{h.kind === 'purchase' ? tx('Achat', 'شراء') + (h.invoiceNumber ? ' · ' + h.invoiceNumber : '') : tx('Vente approuvé', 'بيع معتمد')}</td><td>{h.actorUsername || '—'}</td></tr>)}</tbody></table></div>}
    </section>
  </div></LanguageBoundary>;
}

export function AdminReports({ language = 'ar', actor }) {
  const ar = language === 'ar'; const tx = (fr, a) => (ar ? a : fr);
  const [kind, setKind] = useState('purchases');
  const [notice, setNotice] = useState('');
  const [exporting, setExporting] = useState(false);
  const data = useMemo(loadAdminData, []);
  const rows = adminReportRows(kind, data, { language });
  const canExport = can(actor?.role, 'export.sensitive');
  const headers = {
    purchases: [tx('Facture', 'الفاتورة'), tx('Date', 'التاريخ'), tx('Fournisseur', 'المورد'), tx('État', 'الحالة'), tx('Total', 'الإجمالي')],
    stock: [tx('Code', 'الرمز'), tx('Produit', 'المنتج'), tx('Disponible', 'المتاح'), tx('Réservé en attente', 'محجوز بانتظار التأكيد'), tx('Quarantaine', 'الحجر'), tx('Avarié', 'تالف'), tx('Valeur', 'القيمة')],
    expiry: [tx('Code', 'الرمز'), tx('Produit', 'المنتج'), tx('Lot', 'الدفعة'), tx('Expiration', 'انتهاء الصلاحية'), tx('Reste', 'المتبقي')],
    suppliers: [tx('Fournisseur', 'المورد'), tx('Téléphone', 'الهاتف'), tx('Facturé', 'المفوتر'), tx('Payé', 'المدفوع'), tx('Retours', 'المرتجعات'), tx('Solde', 'الرصيد')],
    'estimated-profit': [tx('Code', 'الرمز'), tx('Produit', 'المنتج'), tx('Quantité', 'الكمية'), tx('Prix achat', 'سعر الشراء'), tx('Prix approuvé', 'السعر المعتمد'), tx('Profit estimé', 'الربح التقديري')],
  }[kind];
  const kindLabel = {
    purchases: tx('Achats', 'المشتريات'), stock: tx('Stock', 'المخزون'),
    expiry: tx('Péremption', 'الصلاحية'), suppliers: tx('Fournisseurs', 'الموردون'),
    'estimated-profit': tx('Profit estimé', 'الأرباح التقديرية'),
  }[kind];
  const title = `${tx('Rapport Administration & Stock', 'تقرير الإدارة والمخزون')} — ${kindLabel}`;
  const auditExport = (format) => recordAudit({
    action: 'export.sensitive', entity: 'admin-report',
    details: { kind, format, rows: rows.length },
  });
  const exportCsv = () => {
    if (!canExport) return;
    auditExport('csv');
    downloadText(`soummam-admin-${kind}-${todayAlgiers()}.csv`, buildCsv([headers, ...rows]), 'text/csv;charset=utf-8');
  };
  const exportXlsx = () => {
    if (!canExport) return;
    try {
      const bytes = buildXlsx({ sheetName: kindLabel, title, headers, rows, rtl: ar });
      auditExport('xlsx');
      downloadBytes(`soummam-admin-${kind}-${todayAlgiers()}.xlsx`, bytes, XLSX_MIME);
      setNotice(tx('Fichier Excel (.xlsx) exporté.', 'تم تصدير ملف Excel ‏(.xlsx).'));
    } catch {
      setNotice(tx('Échec de l’export Excel.', 'تعذر تصدير ملف Excel.'));
    }
  };
  const exportPdf = async () => {
    if (!canExport || exporting) return;
    setExporting(true);
    try {
      const html = buildReportHtml({
        title, language, generatedAt: todayAlgiers(), headers, rows,
        subtitle: tx('Administration & Stock — données de ce poste uniquement.', 'الإدارة والمخزون — بيانات هذا الجهاز فقط.'),
      });
      const result = await savePdfReport({
        html, reportKind: `admin-${kind}`,
        fileName: `soummam-admin-${kind}-${todayAlgiers()}.pdf`,
        orientation: headers.length > 6 ? 'landscape' : 'portrait',
      });
      if (result.ok) {
        // Desktop PDF is audited in the main process; the browser
        // print fallback is audited here.
        if (result.method === 'print-fallback') auditExport('pdf-print');
        setNotice(result.method === 'desktop-pdf'
          ? tx(`PDF enregistré : ${result.fileName}`, `تم حفظ PDF: ${result.fileName}`)
          : tx('Fenêtre d’impression ouverte : choisissez « Enregistrer au format PDF ».', 'فُتحت نافذة الطباعة: اختر «حفظ بتنسيق PDF».'));
      } else if (!result.canceled) {
        setNotice(result.error === 'export-not-allowed'
          ? tx('Export réservé au propriétaire.', 'التصدير مخصص للمالك فقط.')
          : tx('Échec de l’export PDF.', 'تعذر تصدير PDF.'));
      }
    } catch {
      setNotice(tx('Échec de l’export PDF : rapport trop volumineux.', 'تعذر تصدير PDF: التقرير كبير جدًا.'));
    } finally {
      setExporting(false);
    }
  };
  return <LanguageBoundary language={language}><div className="admin-wrap"><section className="purchase-panel">
    <div className="purchase-list-head"><h3>{tx('Rapports Administration & Stock', 'تقارير الإدارة والمخزون')}</h3><div>
      <select value={kind} onChange={(e) => setKind(e.target.value)}>
        <option value="purchases">{tx('Achats', 'المشتريات')}</option><option value="stock">{tx('Stock', 'المخزون')}</option>
        <option value="expiry">{tx('Péremption', 'الصلاحية')}</option><option value="suppliers">{tx('Fournisseurs', 'الموردون')}</option>
        <option value="estimated-profit">{tx('Profit estimé', 'الأرباح التقديرية')}</option>
      </select>
      <button className="purchase-secondary" onClick={() => window.print()}><Printer size={14}/>{tx('Imprimer', 'طباعة')}</button>
      {canExport && <button className="purchase-secondary" onClick={exportPdf} disabled={exporting}><FileText size={14}/>PDF</button>}
      {canExport && <button className="purchase-secondary" onClick={exportXlsx}><FileSpreadsheet size={14}/>Excel XLSX</button>}
      {canExport && <button className="purchase-secondary" onClick={exportCsv}><Download size={14}/>CSV</button>}
    </div></div>
    {notice && <div className="purchase-notice">{notice}</div>}
    {(() => { const net = netOperatingResult({ post: 'purchasing', products: data['soummam-nomenclature-v1'], lots: data['soummam-stock-lots-v1'], expenses: data[EXPENSES_KEY] }, { period: 'month' });
      const charges = expenseSummary(data[EXPENSES_KEY], { period: 'month' });
      return <div className="stats-grid insights-kpis">
        <article className="stat-card tone-info"><div className="stat-label">{tx('Marge estimée en stock', 'الهامش التقديري في المخزون')}</div><div className="stat-value">{money(net.estimatedMargin)}</div></article>
        <article className="stat-card tone-warning"><div className="stat-label">{tx('Charges du mois', 'مصاريف هذا الشهر')}</div><div className="stat-value">{money(charges.total)}</div></article>
        <article className="stat-card tone-primary"><div className="stat-label">{tx('Résultat estimé après charges', 'النتيجة التقديرية بعد المصاريف')}</div><div className="stat-value">{money(net.net)}</div></article>
      </div>; })()}
    {!rows.length ? <EmptyState>{tx('Aucune donnée.', 'لا بيانات.')}</EmptyState> : <div className="purchase-table-scroll"><table className="purchase-table"><thead><tr>{headers.map((h) => <th key={h}>{h}</th>)}</tr></thead><tbody>{rows.map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j}>{cell}</td>)}</tr>)}</tbody></table></div>}
  </section></div></LanguageBoundary>;
}
