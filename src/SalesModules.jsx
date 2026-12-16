import { useMemo, useState } from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import { codeLabel } from './lib/i18n.js';
import { Printer, Search, Wallet } from 'lucide-react';
import { productImageOf } from './lib/admin.js';
import { readData as read, writeData, writeMany } from './lib/data.js';
import { can } from './lib/access.js';
import { EmptyState } from './components/ui.jsx';
import { formatMoney, newId, todayAlgiers } from './lib/phase5.js';
import {
  ACTIVITY_LOG_KEY, CASH_EXPENSES_KEY, CASH_SESSIONS_KEY, RECEIPT_VOUCHERS_KEY,
  VEHICLE_CHANGES_KEY, WHATSAPP_ANALYSES_KEY, activityEntry, buildReceiptVoucher,
  buildVehicleChange, cashSummary, closeCashSession, customerStatement,
  nextDocumentNumber, openCashSession, orderFromWhatsAppAnalysis, parseWhatsAppOrder,
} from './lib/sales.js';
import { TRUCK_LOADS_KEY, tourCashOn } from './lib/truck-load.js';

const money = formatMoney;
const load = () => ({
  customers: read('soummam-sales-customers-v1', []), orders: read('soummam-sales-orders-v1', []),
  invoices: read('soummam-sales-invoices-v1', []), payments: read('soummam-sales-payments-v1', []),
  creditNotes: read('soummam-sales-credit-notes-v1', []), returns: read('soummam-sales-returns-v1', []),
  drivers: read('soummam-sales-drivers-v1', []), vehicles: read('soummam-sales-vehicles-v1', []),
  routes: read('soummam-delivery-routes-v1', []), catalog: read('soummam-nomenclature-v1', []),
  vouchers: read(RECEIPT_VOUCHERS_KEY, []), sessions: read(CASH_SESSIONS_KEY, []),
  expenses: read(CASH_EXPENSES_KEY, []), vehicleChanges: read(VEHICLE_CHANGES_KEY, []),
  analyses: read(WHATSAPP_ANALYSES_KEY, []), activity: read(ACTIVITY_LOG_KEY, []),
  truckLoads: read(TRUCK_LOADS_KEY, []),
});

export function SalesOperations({ language = 'ar', actor }) {
  const ar = language === 'ar'; const tx = (fr, a) => (ar ? a : fr);
  const [data, setData] = useState(load);
  const [notice, setNotice] = useState(tx('Le stock affiché est une image de l’administration, pas une réservation.', 'المخزون المعروض صورة من الإدارة، وليس حجزًا.'));
  const [catalogSearch, setCatalogSearch] = useState('');
  const [voucherForm, setVoucherForm] = useState({ invoiceId: '', receivedBy: '', amount: '', date: todayAlgiers(), method: 'Espèces' });
  const [cashForm, setCashForm] = useState({ opening: '0', counted: '', expenseAmount: '', expenseLabel: '' });
  const [vehicleForm, setVehicleForm] = useState({ routeId: '', oldVehicleId: '', newVehicleId: '', driverId: '', reason: '' });
  const canWrite = can(actor?.role, 'sales.write');
  const refresh = () => setData(load());
  const todaySession = data.sessions.find((s) => s.date === todayAlgiers());
  const summary = todaySession ? cashSummary({ session: todaySession, payments: data.payments, expenses: data.expenses, vouchers: data.vouchers, tourCash: tourCashOn(data.truckLoads, todaySession.date) }) : null;
  const withActivity = (type, entity, entityId, details = {}) => [activityEntry({ type, entity, entityId, actor, details }), ...data.activity];
  const createVoucher = () => {
    const invoice = data.invoices.find((i) => String(i.id) === String(voucherForm.invoiceId));
    const order = data.orders.find((o) => String(o.id) === String(invoice?.orderId));
    const result = buildReceiptVoucher({ order, invoice, receivedBy: voucherForm.receivedBy, amount: Number(voucherForm.amount), date: voucherForm.date, method: voucherForm.method, actor, vouchers: data.vouchers });
    if (!result.ok) { setNotice(codeLabel(result.error, language)); return; }
    if (writeMany([[RECEIPT_VOUCHERS_KEY, [result.voucher, ...data.vouchers]], [ACTIVITY_LOG_KEY, withActivity('receipt.created', 'receipt-voucher', result.voucher.id, { number: result.voucher.number })]], undefined, { audit: { action: 'receipt.created', entity: 'receipt-voucher', entityId: result.voucher.id } })) { refresh(); setNotice(tx('Bon de réception créé.', 'تم إنشاء وصل الاستلام.')); }
  };
  const openCash = () => {
    const result = openCashSession({ sessions: data.sessions, date: todayAlgiers(), openingBalance: Number(cashForm.opening), actor });
    if (!result.ok) { setNotice(codeLabel(result.error, language)); return; }
    if (writeData(CASH_SESSIONS_KEY, [result.session, ...data.sessions], undefined, { audit: { action: 'cash.opened', entity: 'cash-session', entityId: result.session.id } })) refresh();
  };
  const addExpense = () => {
    if (!todaySession || todaySession.status !== 'open' || !(Number(cashForm.expenseAmount) > 0) || !cashForm.expenseLabel.trim()) { setNotice(tx('Caisse fermée ou dépense invalide.', 'الصندوق مغلق أو المصروف غير صالح.')); return; }
    const expense = { id: newId('expense-'), date: todayAlgiers(), amount: Number(cashForm.expenseAmount), label: cashForm.expenseLabel.trim(), createdAt: new Date().toISOString(), createdBy: actor?.username };
    if (writeData(CASH_EXPENSES_KEY, [expense, ...data.expenses], undefined, { audit: { action: 'cash.expense', entity: 'cash-expense', entityId: expense.id } })) refresh();
  };
  const closeCash = () => {
    const result = closeCashSession({ session: todaySession, countedBalance: Number(cashForm.counted), payments: data.payments, expenses: data.expenses, vouchers: data.vouchers, tourCash: tourCashOn(data.truckLoads, todaySession.date), actor });
    if (!result.ok) { setNotice(codeLabel(result.error, language)); return; }
    if (writeData(CASH_SESSIONS_KEY, data.sessions.map((s) => s.id === result.session.id ? result.session : s), undefined, { audit: { action: 'cash.closed', entity: 'cash-session', entityId: result.session.id, details: { difference: result.session.difference } } })) { refresh(); setNotice(`${tx('Écart', 'الفرق')}: ${money(result.session.difference)}`); }
  };
  const changeVehicle = () => {
    const route = data.routes.find((r) => String(r.id) === String(vehicleForm.routeId));
    const result = buildVehicleChange({ route, oldVehicle: data.vehicles.find((v) => String(v.id) === String(vehicleForm.oldVehicleId)), newVehicle: data.vehicles.find((v) => String(v.id) === String(vehicleForm.newVehicleId)), driver: data.drivers.find((d) => String(d.id) === String(vehicleForm.driverId)), reason: vehicleForm.reason, actor });
    if (!result.ok) { setNotice(codeLabel(result.error, language)); return; }
    const routes = route ? data.routes.map((r) => r.id === route.id ? { ...r, vehicleId: result.change.newVehicleId, vehicleChangeIds: [...(r.vehicleChangeIds || []), result.change.id] } : r) : data.routes;
    if (writeMany([[VEHICLE_CHANGES_KEY, [result.change, ...data.vehicleChanges]], ['soummam-delivery-routes-v1', routes], [ACTIVITY_LOG_KEY, withActivity('vehicle.changed', 'vehicle', result.change.newVehicleId, { oldVehicleId: result.change.oldVehicleId })]], undefined, { audit: { action: 'vehicle.changed', entity: 'vehicle-change', entityId: result.change.id, reason: result.change.reason } })) { refresh(); setNotice(tx('Changement de véhicule documenté.', 'تم توثيق تغيير المركبة.')); }
  };
  const catalogQuery = catalogSearch.trim().toLowerCase();
  const filteredCatalog = (data.catalog || []).filter((p) => !catalogQuery
    || [p.code, p.barcode, p.name, p.nameAr, p.nameFr, p.category].join(' ').toLowerCase().includes(catalogQuery));
  return <LanguageBoundary language={language}><div className="admin-wrap">
    <div className="purchase-notice">{notice}</div>
    <section className="purchase-panel"><h3>{tx('Catalogue approuvé (lecture seule)', 'الكتالوج المعتمد (للقراءة فقط)')}</h3>
      <p>{tx('Articles, prix approuvés et images locales viennent de l’administration par l’échange ; ils ne peuvent pas être modifiés sur ce poste.', 'المنتجات والأسعار المعتمدة والصور المحلية تأتي من الإدارة عبر التبادل؛ لا يمكن تعديلها على هذا الجهاز.')}</p>
      <div className="nom-search sales-catalog-search"><Search size={17}/><input value={catalogSearch} onChange={(e) => setCatalogSearch(e.target.value)} placeholder={tx('Code, désignation, code-barres…', 'الرمز أو التسمية أو الرمز الشريطي…')}/></div>
      {!filteredCatalog.length ? <EmptyState>{data.catalog?.length ? tx('Aucun article correspondant.', 'لا توجد منتجات مطابقة.') : tx('Catalogue pas encore reçu de l’administration.', 'لم يصل الكتالوج من الإدارة بعد.')}</EmptyState>
        : <div className="sales-catalog-grid">{filteredCatalog.slice(0, 60).map((p) => { const src = productImageOf(p); const price = p.approvedPrice ?? p.referencePrice; return <article className="sales-catalog-card" key={p.id || p.code}>
          {src ? <img className="product-thumb large" src={src} alt={p.nameAr || p.nameFr || p.name || p.code} loading="lazy"/> : <span className="product-thumb-placeholder large">{tx('Sans image', 'بدون صورة')}</span>}
          <div><b data-no-translate>{ar ? (p.nameAr || p.name) : (p.nameFr || p.name)}</b><small>{p.code}{p.barcode ? ` · ${p.barcode}` : ''}</small>
          <small>{price ? money(price) : tx('Prix non approuvé', 'سعر غير معتمد')}{p.status === 'inactive' ? ` · ${tx('Inactif', 'غير نشط')}` : ''}</small></div>
        </article>; })}</div>}
      {filteredCatalog.length > 60 && <p>{tx(`${filteredCatalog.length} articles : affinez la recherche (60 affichés).`, `${filteredCatalog.length} منتجًا: ضيّق البحث (تُعرض 60).`)}</p>}
    </section>
    <section className="purchase-panel"><h3>{tx('Bon de réception', 'وصل الاستلام')}</h3><div className="purchase-fields">
      <label>{tx('Facture', 'الفاتورة')}<select value={voucherForm.invoiceId} onChange={(e) => setVoucherForm({ ...voucherForm, invoiceId: e.target.value })}><option value="">{tx('Choisir', 'اختر')}</option>{data.invoices.map((i) => <option key={i.id} value={i.id}>{i.number} · {money(i.total)}</option>)}</select></label>
      <label>{tx('Reçu par', 'المستلم')}<input value={voucherForm.receivedBy} onChange={(e) => setVoucherForm({ ...voucherForm, receivedBy: e.target.value })}/></label>
      <label>{tx('Montant', 'المبلغ')}<input type="number" min="0" step="0.01" value={voucherForm.amount} onChange={(e) => setVoucherForm({ ...voucherForm, amount: e.target.value })}/></label>
      <label>{tx('Date', 'التاريخ')}<input type="date" value={voucherForm.date} onChange={(e) => setVoucherForm({ ...voucherForm, date: e.target.value })}/></label>
      {canWrite && <button className="purchase-primary" onClick={createVoucher}>{tx('Créer le bon', 'إنشاء الوصل')}</button>}
      <button className="purchase-secondary" onClick={() => window.print()}><Printer size={14}/>{tx('Imprimer', 'طباعة')}</button>
    </div>
    {!data.vouchers.length ? <EmptyState>{tx('Aucun bon.', 'لا وصولات بعد.')}</EmptyState> : <div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>{tx('Bon', 'الوصل')}</th><th>{tx('Commande', 'الطلبية')}</th><th>{tx('Facture', 'الفاتورة')}</th><th>{tx('Reçu par', 'المستلم')}</th><th>{tx('Montant', 'المبلغ')}</th><th>{tx('Date', 'التاريخ')}</th></tr></thead><tbody>{data.vouchers.map((v) => <tr key={v.id}><td>{v.number}</td><td>{v.orderNumber}</td><td>{v.invoiceNumber}</td><td>{v.receivedBy}</td><td>{money(v.amount)}</td><td>{v.date}</td></tr>)}</tbody></table></div>}
    </section>
    <section className="purchase-panel"><h3><Wallet size={17}/>{tx('Caisse du jour', 'صندوق اليوم')}</h3>
      {summary && <p>{tx('Ouverture', 'الافتتاح')}: {money(summary.opening)} · {tx('Recettes', 'المقبوضات')}: {money(summary.receipts)} · {tx('Espèces des tournées', 'نقد الجولات')}: {money(summary.tourCash)} · {tx('Dépenses', 'المصروفات')}: {money(summary.expenses)} · {tx('Théorique', 'النظري')}: <b>{money(summary.theoretical)}</b> · {tx('État', 'الحالة')}: {codeLabel(todaySession.status, language)}</p>}
      <div className="purchase-fields">
        <label>{tx('Fond d’ouverture', 'رصيد الفتح')}<input type="number" min="0" step="0.01" value={cashForm.opening} onChange={(e) => setCashForm({ ...cashForm, opening: e.target.value })}/></label>
        {canWrite && <button className="purchase-primary" onClick={openCash}>{tx('Ouvrir', 'فتح الصندوق')}</button>}
        <label>{tx('Dépense', 'مصروف')}<input value={cashForm.expenseLabel} onChange={(e) => setCashForm({ ...cashForm, expenseLabel: e.target.value })}/></label>
        <label>{tx('Montant dépense', 'مبلغ المصروف')}<input type="number" min="0" step="0.01" value={cashForm.expenseAmount} onChange={(e) => setCashForm({ ...cashForm, expenseAmount: e.target.value })}/></label>
        {canWrite && <button className="purchase-secondary" onClick={addExpense}>{tx('Ajouter dépense', 'إضافة مصروف')}</button>}
        <label>{tx('Compté', 'المعدود فعليًا')}<input type="number" min="0" step="0.01" value={cashForm.counted} onChange={(e) => setCashForm({ ...cashForm, counted: e.target.value })}/></label>
        {canWrite && <button className="danger-action" onClick={closeCash}>{tx('Fermer et rapprocher', 'إغلاق وتسوية')}</button>}
      </div>
    </section>
    <section className="purchase-panel"><h3>{tx('Changement de véhicule du matin', 'تغيير مركبة الصباح')}</h3><div className="purchase-fields">
      <label>{tx('Tournée', 'الجولة')}<select value={vehicleForm.routeId} onChange={(e) => setVehicleForm({ ...vehicleForm, routeId: e.target.value })}><option value="">—</option>{data.routes.map((r) => <option key={r.id} value={r.id}>{r.number || r.id} · {r.date}</option>)}</select></label>
      <label>{tx('Ancien véhicule', 'المركبة القديمة')}<select value={vehicleForm.oldVehicleId} onChange={(e) => setVehicleForm({ ...vehicleForm, oldVehicleId: e.target.value })}><option value="">—</option>{data.vehicles.map((v) => <option key={v.id} value={v.id}>{v.registration}</option>)}</select></label>
      <label>{tx('Nouveau véhicule', 'المركبة الجديدة')}<select value={vehicleForm.newVehicleId} onChange={(e) => setVehicleForm({ ...vehicleForm, newVehicleId: e.target.value })}><option value="">—</option>{data.vehicles.map((v) => <option key={v.id} value={v.id}>{v.registration}</option>)}</select></label>
      <label>{tx('Chauffeur', 'السائق')}<select value={vehicleForm.driverId} onChange={(e) => setVehicleForm({ ...vehicleForm, driverId: e.target.value })}><option value="">—</option>{data.drivers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
      <label>{tx('Motif', 'السبب')}<input value={vehicleForm.reason} onChange={(e) => setVehicleForm({ ...vehicleForm, reason: e.target.value })}/></label>
      {canWrite && <button className="purchase-primary" onClick={changeVehicle}>{tx('Documenter', 'توثيق التغيير')}</button>}
    </div>
    {data.vehicleChanges.map((c) => <p key={c.id}>{c.date} · {c.oldVehicleLabel} → {c.newVehicleLabel} · {c.driverName} · {c.reason}</p>)}
    </section>
    <section className="purchase-panel"><h3>{tx('Activité commerciale', 'سجل النشاط التجاري')}</h3>
      {!data.activity.length ? <EmptyState>{tx('Aucune activité enregistrée ici.', 'لا نشاط مسجل هنا بعد.')}</EmptyState> : data.activity.slice(0, 100).map((a) => <p key={a.id}>{String(a.at).slice(0, 16).replace('T', ' ')} · {codeLabel(a.type, language)} · {codeLabel(a.entity, language)} · {a.actorUsername || '—'}</p>)}
    </section>
  </div></LanguageBoundary>;
}

export function WhatsAppOrderAnalysis({ language = 'ar', actor }) {
  const ar = language === 'ar'; const tx = (fr, a) => (ar ? a : fr);
  const [data, setData] = useState(load);
  const [customerId, setCustomerId] = useState('');
  const [text, setText] = useState('');
  const [analysis, setAnalysis] = useState(null);
  const [notice, setNotice] = useState(tx('Collez un message reçu, analysez, puis confirmez chaque ligne. Aucune API WhatsApp.', 'الصق رسالة واردة، حلّلها، ثم أكد كل سطر. لا توجد واجهة WhatsApp آلية.'));
  const canWrite = can(actor?.role, 'sales.write');
  const analyze = () => {
    const parsed = parseWhatsAppOrder(text, data.catalog);
    const record = { id: newId('whatsapp-analysis-'), customerId, originalText: text, lines: parsed.lines, status: 'analyzed', createdAt: new Date().toISOString(), createdBy: actor?.username };
    if (canWrite && writeData(WHATSAPP_ANALYSES_KEY, [record, ...data.analyses], undefined, { audit: { action: 'whatsapp.analyzed', entity: 'whatsapp-analysis', entityId: record.id } })) setData(load());
    setAnalysis(record);
  };
  const toggleLine = (index) => setAnalysis({ ...analysis, lines: analysis.lines.map((l, i) => i === index ? { ...l, confirmed: !l.confirmed } : l) });
  const createOrder = () => {
    const result = orderFromWhatsAppAnalysis({ analysis, customerId, number: nextDocumentNumber(data.orders, 'CMD'), date: todayAlgiers(), actor });
    if (!result.ok) { setNotice(codeLabel(result.error, language)); return; }
    const savedAnalysis = { ...analysis, status: 'order-created', orderId: result.order.id };
    if (writeMany([
      ['soummam-sales-orders-v1', [result.order, ...data.orders]],
      [WHATSAPP_ANALYSES_KEY, [savedAnalysis, ...data.analyses.filter((a) => a.id !== analysis.id)]],
      [ACTIVITY_LOG_KEY, [activityEntry({ type: 'order.created.whatsapp', entity: 'sales-order', entityId: result.order.id, actor }), ...data.activity]],
    ], undefined, { audit: { action: 'order.created.whatsapp', entity: 'sales-order', entityId: result.order.id } })) { setData(load()); setNotice(tx(`Commande ${result.order.number} créée en brouillon.`, `أُنشئت الطلبية ${result.order.number} كمسودة.`)); }
  };
  return <LanguageBoundary language={language}><div className="admin-wrap">
    <div className="purchase-notice">{notice}</div>
    <section className="purchase-panel"><h3>{tx('Analyser un message WhatsApp collé', 'تحليل رسالة WhatsApp ملصقة')}</h3>
      <div className="purchase-fields"><label>{tx('Client', 'الزبون')}<select value={customerId} onChange={(e) => setCustomerId(e.target.value)}><option value="">{tx('Choisir', 'اختر')}</option>{data.customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label></div>
      <textarea className="wa-message" rows="8" value={text} onChange={(e) => setText(e.target.value)} placeholder={tx('Exemple: Lait 1L x 10', 'مثال: حليب 1 لتر × ١٠')}/>
      {canWrite && <button className="purchase-primary" onClick={analyze}>{tx('Analyser et conserver l’original', 'تحليل وحفظ الأصل')}</button>}
      {analysis && <div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>{tx('Ligne originale', 'السطر الأصلي')}</th><th>Code</th><th>{tx('Quantité', 'الكمية')}</th><th>{tx('Prix approuvé', 'السعر المعتمد')}</th><th>{tx('État', 'الحالة')}</th><th>{tx('Confirmée', 'مؤكدة')}</th></tr></thead><tbody>
        {analysis.lines.map((line, i) => <tr key={i}><td>{line.raw}</td><td>{line.code || '—'}</td><td>{line.quantity}</td><td>{line.price ? money(line.price) : '—'}</td><td>{codeLabel(line.status, language)}</td><td><input type="checkbox" disabled={line.status !== 'matched'} checked={Boolean(line.confirmed)} onChange={() => toggleLine(i)}/></td></tr>)}
      </tbody></table></div>}
      {canWrite && analysis && <button className="purchase-primary" onClick={createOrder}>{tx('Créer la commande après confirmation de toutes les lignes', 'إنشاء الطلبية بعد تأكيد كل الأسطر')}</button>}
    </section>
    <section className="purchase-panel"><h3>{tx('Analyses conservées sur ce poste', 'التحليلات المحفوظة على هذا الجهاز')}</h3>
      {data.analyses.map((a) => <p key={a.id}>{String(a.createdAt).slice(0, 16).replace('T', ' ')} · {codeLabel(a.status, language)} · {(a.lines || []).length} {tx('lignes', 'سطور')}</p>)}
    </section>
  </div></LanguageBoundary>;
}

export function CustomerStatements({ language = 'ar' }) {
  const ar = language === 'ar'; const tx = (fr, a) => (ar ? a : fr);
  const data = useMemo(load, []);
  return <LanguageBoundary language={language}><section className="purchase-panel"><h3>{tx('Clients, zones et relevés', 'الزبائن والمناطق وكشوف الحساب')}</h3>
    <div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>{tx('Client', 'الزبون')}</th><th>{tx('Zone', 'المنطقة')}</th><th>{tx('Registre de commerce', 'السجل التجاري')}</th><th>{tx('Facturé', 'المفوتر')}</th><th>{tx('Payé', 'المدفوع')}</th><th>{tx('Solde', 'الرصيد')}</th></tr></thead><tbody>
      {data.customers.map((c) => { const s = customerStatement({ customerId: c.id, invoices: data.invoices, payments: data.payments, creditNotes: data.creditNotes, returns: data.returns }); return <tr key={c.id}><td>{c.name}</td><td>{c.zone || c.region || '—'}</td><td>{c.tradeRegister || c.rc || '—'}</td><td>{money(s.invoiced)}</td><td>{money(s.paid)}</td><td><b>{money(s.balance)}</b></td></tr>; })}
    </tbody></table></div>
  </section></LanguageBoundary>;
}
