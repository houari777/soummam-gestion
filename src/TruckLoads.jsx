import { useMemo, useState } from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import { codeLabel, productDisplayName } from './lib/i18n.js';
import { Truck, Plus, Trash2, Printer, Save, ClipboardCheck, AlertTriangle, PackagePlus } from 'lucide-react';
import { readData as read, writeMany } from './lib/data.js';
import { can } from './lib/access.js';
import { isCancelled } from './lib/phase3.js';
import { normalizeProduct } from './lib/admin.js';
import { CancelDialog, EmptyState } from './components/ui.jsx';
import { formatMoney, roundMoney, todayAlgiers, newId } from './lib/phase5.js';
import { ACTIVITY_LOG_KEY, activityEntry } from './lib/sales.js';
import { buildTruckLoadHtml } from './lib/print-documents.js';
import {
  TRUCK_LOADS_KEY, buildTruckLoad, cancelTruckLoad, settleTruckLoad, truckLoadSummary,
} from './lib/truck-load.js';

const money = formatMoney;

/**
 * Morning: load ALL goods for the seller riding with the truck on one
 * printable voucher (blank sold/remaining columns). Evening: settle the
 * tour — sold quantity per product, remaining comes back, sold value is
 * accounted as cash + customer debts + documented shortage.
 */
export default function TruckLoads({ language = 'ar', actor }) {
  const ar = language === 'ar';
  const tx = (fr, a) => (ar ? a : fr);
  const canWrite = can(actor?.role, 'sales.write');
  const canCancel = can(actor?.role, 'sales.cancel');
  const [loads, setLoads] = useState(() => read(TRUCK_LOADS_KEY, []));
  const [catalog] = useState(() => read('soummam-nomenclature-v1', []));
  const [drivers] = useState(() => read('soummam-sales-drivers-v1', []));
  const [vehicles] = useState(() => read('soummam-sales-vehicles-v1', []));
  const [customers] = useState(() => read('soummam-sales-customers-v1', []));
  const [invoices, setInvoices] = useState(() => read('soummam-sales-invoices-v1', []));
  const [activity, setActivity] = useState(() => read(ACTIVITY_LOG_KEY, []));
  const [notice, setNotice] = useState(tx(
    'Le matin : toutes les marchandises du vendeur sur un seul bon de chargement imprimable. Le soir : règlement de la tournée (vendu / restant / espèces / dettes). Le stock de l’administration n’est déduit qu’après sa confirmation.',
    'صباحًا: كل سلع البائع في وصل تحميل واحد قابل للطباعة. مساءً: تسوية الجولة (المباع / المتبقي / النقد / الديون). لا يُخصم مخزون الإدارة إلا بعد تأكيدها.',
  ));
  const [form, setForm] = useState({ driverId: '', vehicleId: '', date: todayAlgiers() });
  const [lines, setLines] = useState([]);
  const [settlingId, setSettlingId] = useState('');
  const [sold, setSold] = useState({});
  const [cash, setCash] = useState('');
  const [allocations, setAllocations] = useState([]);
  const [shortageReason, setShortageReason] = useState('');
  const [pendingCancel, setPendingCancel] = useState(null);

  const products = useMemo(() => catalog.map(normalizeProduct)
    .filter((p) => p.status === 'active' && p.approvedPrice > 0), [catalog]);
  const productOf = (code) => products.find((p) => p.code === code);
  const loadTotal = roundMoney(lines.reduce((s, l) => s + (Number(l.quantity) || 0) * (productOf(l.code)?.approvedPrice || 0), 0));
  const settling = loads.find((l) => String(l.id) === String(settlingId) && !l.settlement && !isCancelled(l));
  const soldValue = settling
    ? roundMoney(settling.lines.reduce((s, l) => s + (Number(sold[l.code]) || 0) * Number(l.price), 0)) : 0;
  const debtTotal = roundMoney(allocations.reduce((s, a) => s + (Number(a.amount) || 0), 0));
  const shortage = roundMoney(soldValue - (Number(cash) || 0) - debtTotal);

  const printLoad = (load) => {
    const w = window.open('', '_blank');
    if (!w) { setNotice(tx('Autorisez les fenêtres surgissantes pour imprimer le bon.', 'اسمح بالنوافذ المنبثقة لطباعة الوصل.')); return; }
    w.document.write(buildTruckLoadHtml({ load, language })); w.document.close();
  };

  const addAllProducts = () => {
    setLines(products.map((p) => ({ id: newId(), code: p.code, quantity: lines.find((l) => l.code === p.code)?.quantity || '1' })));
    setNotice(tx('Tous les articles actifs sont sur le bon : ajustez les quantités chargées.', 'كل الأصناف النشطة في الوصل: عدّل الكميات المحمّلة.'));
  };
  const addLine = () => setLines((rows) => [...rows, { id: newId(), code: '', quantity: '1' }]);
  const updateLine = (i, key, value) => setLines((rows) => rows.map((r, j) => (i === j ? { ...r, [key]: value } : r)));

  const saveLoad = () => {
    const driver = drivers.find((d) => String(d.id) === String(form.driverId));
    const vehicle = vehicles.find((v) => String(v.id) === String(form.vehicleId));
    const result = buildTruckLoad({
      lines: lines.filter((l) => l.code).map((l) => ({ code: l.code, quantity: Number(l.quantity) })),
      catalog, driver, vehicle, date: form.date, loads, actor,
    });
    if (!result.ok) {
      setNotice(result.error === 'missing-driver' ? tx('Choisissez le vendeur accompagnant (ajoutez-le d’abord dans « Chauffeurs & véhicules »).', 'اختر البائع المرافق (أضفه أولًا من قسم «السائقون والمركبات»).')
        : result.error === 'missing-vehicle' ? tx('Choisissez le véhicule.', 'اختر المركبة.')
          : tx('Ajoutez au moins un article du catalogue avec une quantité supérieure à zéro, au prix approuvé.', 'أضف سلعة واحدة على الأقل من الكتالوج بكمية أكبر من صفر وبالسعر المعتمد.'));
      return;
    }
    const nextActivity = [activityEntry({ type: 'truck-load.created', entity: 'truck-load', entityId: result.load.id, actor, details: { number: result.load.number, total: result.load.total } }), ...activity];
    if (!writeMany([[TRUCK_LOADS_KEY, [result.load, ...loads]], [ACTIVITY_LOG_KEY, nextActivity]], undefined,
      { audit: { action: 'truck-load.created', entity: 'truck-load', entityId: result.load.id, details: { number: result.load.number, driver: result.load.driverName, total: result.load.total } } })) {
      setNotice(tx('Enregistrement local impossible, rien n’a été enregistré.', 'تعذر الحفظ المحلي ولم يُسجَّل شيء.'));
      return;
    }
    setLoads([result.load, ...loads]); setActivity(nextActivity); setLines([]);
    setNotice(tx(`Bon ${result.load.number} créé. Imprimez-le et remettez-le au vendeur avec les marchandises.`, `أُنشئ الوصل ${result.load.number}. اطبعه وسلّمه للبائع مع السلع.`));
    printLoad(result.load);
  };

  const openSettlement = (load) => {
    setSettlingId(String(load.id));
    setSold(Object.fromEntries(load.lines.map((l) => [l.code, ''])));
    setCash(''); setAllocations([]); setShortageReason('');
  };

  const confirmSettlement = () => {
    if (!settling) return;
    const result = settleTruckLoad(settling, {
      soldByCode: Object.fromEntries(Object.entries(sold).map(([code, v]) => [code, Number(v) || 0])),
      cashCollected: Number(cash) || 0,
      debtAllocations: allocations.filter((a) => a.customerId && Number(a.amount) > 0)
        .map((a) => ({ customerId: a.customerId, customerName: customers.find((c) => String(c.id) === String(a.customerId))?.name || '', amount: Number(a.amount) })),
      shortageReason, date: todayAlgiers(), invoices, actor,
    });
    if (!result.ok) {
      setNotice(result.error === 'sold-exceeds-loaded'
        ? tx(`Vendu supérieur au chargé pour ${result.code} (${result.sold} > ${result.loaded}). Corrigez la quantité.`, `المباع أكبر من المحمّل في ${result.code} (${result.sold} > ${result.loaded}). صحّح الكمية.`)
        : result.error === 'over-accounted'
          ? tx('Espèces + dettes dépassent la valeur vendue. Corrigez les montants.', 'النقد + الديون أكبر من قيمة المباع. صحّح المبالغ.')
          : result.error === 'shortage-reason-required'
            ? tx(`Il manque ${money(result.shortage)} : écrivez le motif du manquant pour le documenter.`, `ينقص ${money(result.shortage)}: اكتب سبب النقص لتوثيقه.`)
            : tx('Règlement impossible, vérifiez les quantités et les montants.', 'تعذرت التسوية، تحقق من الكميات والمبالغ.'));
      return;
    }
    const nextLoads = loads.map((l) => (String(l.id) === String(result.load.id) ? result.load : l));
    const nextInvoices = [...result.debtInvoices, ...invoices];
    const nextActivity = [activityEntry({ type: 'truck-load.settled', entity: 'truck-load', entityId: result.load.id, actor, details: { number: result.load.number, soldValue: result.soldValue, cash: result.cash, debtTotal: result.debtTotal } }), ...activity];
    if (!writeMany([[TRUCK_LOADS_KEY, nextLoads], ['soummam-sales-invoices-v1', nextInvoices], [ACTIVITY_LOG_KEY, nextActivity]], undefined,
      { audit: { action: 'truck-load.settled', entity: 'truck-load', entityId: result.load.id, details: { number: result.load.number, soldValue: result.soldValue, returnedValue: result.returnedValue, cash: result.cash, debtTotal: result.debtTotal, shortage: result.shortage } } })) {
      setNotice(tx('Enregistrement local impossible, rien n’a été enregistré.', 'تعذر الحفظ المحلي ولم يُسجَّل شيء.'));
      return;
    }
    setLoads(nextLoads); setInvoices(nextInvoices); setActivity(nextActivity); setSettlingId('');
    setNotice(tx(
      `Tournée ${result.load.number} réglée : vendu ${money(result.soldValue)}, retour ${money(result.returnedValue)}, espèces ${money(result.cash)}, dettes ${money(result.debtTotal)}. Les quantités vendues/retournées partiront vers l’administration en attente de sa confirmation.`,
      `سُوّيت الجولة ${result.load.number}: المباع ${money(result.soldValue)}، المرتجع ${money(result.returnedValue)}، النقد ${money(result.cash)}، الديون ${money(result.debtTotal)}. الكميات المباعة والمرتجعة تصل الإدارة بانتظار تأكيدها.`,
    ));
  };

  const doCancel = (reason) => {
    if (!pendingCancel) return;
    const result = cancelTruckLoad(loads, pendingCancel.id, { reason, actor });
    setPendingCancel(null);
    if (!result.ok) { setNotice(tx('Annulation impossible (bon déjà réglé ou annulé).', 'تعذر الإلغاء (الوصل مسوّى أو ملغى).')); return; }
    if (writeMany([[TRUCK_LOADS_KEY, result.loads]], undefined,
      { audit: { action: 'truck-load.cancelled', entity: 'truck-load', entityId: pendingCancel.id, reason, details: { number: pendingCancel.number } } })) {
      setLoads(result.loads);
      setNotice(tx(`Bon ${pendingCancel.number} annulé avec motif documenté.`, `أُلغي الوصل ${pendingCancel.number} إلغاءً موثقًا.`));
    }
  };

  return <LanguageBoundary language={language}><div className="dispatch-wrap">
    <div className="dispatch-notice"><AlertTriangle size={16} /><span>{notice}</span></div>
    <div className="billing-kpis">
      <div><small>{tx('Bons en tournée', 'وصلات في الجولة')}</small><b>{loads.filter((l) => !l.settlement && !isCancelled(l)).length}</b></div>
      <div><small>{tx('Valeur en tournée', 'قيمة سلع الجولات')}</small><b>{money(loads.filter((l) => !l.settlement && !isCancelled(l)).reduce((s, l) => s + Number(l.total || 0), 0))}</b></div>
      <div><small>{tx('Tournées réglées', 'جولات مسوّاة')}</small><b>{loads.filter((l) => l.settlement).length}</b></div>
      <div><small>{tx('Espèces des tournées', 'نقد الجولات المحصّل')}</small><b>{money(loads.reduce((s, l) => s + Number(l.settlement?.cashCollected || 0), 0))}</b></div>
    </div>

    {canWrite && <section className="purchase-panel">
      <h3><Truck size={17} /> {tx('Charger le vendeur (matin)', 'تحميل البائع (صباحًا)')}</h3>
      <div className="dispatch-form dispatch-order-head">
        <label>{tx('Vendeur accompagnant', 'البائع المرافق')}
          <select value={form.driverId} onChange={(e) => setForm({ ...form, driverId: e.target.value })}>
            <option value="">{tx('Choisir le vendeur', 'اختر البائع')}</option>
            {drivers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select></label>
        <label>{tx('Véhicule', 'المركبة')}
          <select value={form.vehicleId} onChange={(e) => setForm({ ...form, vehicleId: e.target.value })}>
            <option value="">{tx('Choisir le véhicule', 'اختر المركبة')}</option>
            {vehicles.map((v) => <option key={v.id} value={v.id}>{v.registration}{v.label ? ` — ${v.label}` : ''}</option>)}
          </select></label>
        <label>{tx('Date', 'التاريخ')}<input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></label>
        <button className="purchase-secondary" onClick={addAllProducts}><PackagePlus size={14} /> {tx('Tous les articles', 'كل السلع')}</button>
      </div>
      {!drivers.length && <p className="billing-help">{tx('Aucun vendeur enregistré : ajoutez-le d’abord dans « Chauffeurs & véhicules ».', 'لا يوجد بائع مسجل: أضفه أولًا من قسم «السائقون والمركبات».')}</p>}
      {!vehicles.length && <p className="billing-help">{tx('Aucun véhicule enregistré : ajoutez-le d’abord dans « Chauffeurs & véhicules ».', 'لا توجد مركبة مسجلة: أضفها أولًا من قسم «السائقون والمركبات».')}</p>}
      {lines.map((l, i) => <div className="dispatch-line" key={l.id}>
        <select value={l.code} onChange={(e) => updateLine(i, 'code', e.target.value)}>
          <option value="">{tx('Article approuvé', 'سلعة معتمدة')}</option>
          {products.map((p) => <option key={p.id} value={p.code}>{p.code} — {productDisplayName(p, language)} — {p.approvedPrice}</option>)}
        </select>
        <input readOnly value={l.code ? productDisplayName(productOf(l.code), language) : ''} placeholder={tx('Article', 'السلعة')} />
        <input type="number" min="0.01" step="0.01" value={l.quantity} aria-label={tx('Quantité chargée', 'الكمية المحمّلة')} onChange={(e) => updateLine(i, 'quantity', e.target.value)} />
        <input readOnly type="number" value={l.code ? productOf(l.code)?.approvedPrice ?? '' : ''} aria-label={tx('Prix approuvé', 'السعر المعتمد')} />
        <button className="purchase-delete" onClick={() => setLines((rows) => rows.filter((_, j) => j !== i))}><Trash2 size={14} /></button>
      </div>)}
      <div className="purchase-line-footer">
        <button className="purchase-secondary" onClick={addLine}><Plus size={14} /> {tx('Ajouter un article', 'إضافة سلعة')}</button>
        <b>{tx('Valeur du chargement', 'قيمة التحميل')}: {money(loadTotal)}</b>
        <button className="purchase-primary" onClick={saveLoad}><Printer size={14} /> {tx('Créer et imprimer le bon', 'إنشاء الوصل وطباعته')}</button>
      </div>
    </section>}

    {settling && <section className="purchase-panel">
      <h3><ClipboardCheck size={17} /> {tx('Retour de tournée (soir)', 'تسوية نهاية الجولة (مساءً)')} — {settling.number} · {settling.driverName} · {settling.vehicleLabel}</h3>
      <p className="billing-help">{tx('Saisissez la quantité vendue de chaque article ; le restant (retour) se calcule automatiquement.', 'أدخل الكمية المباعة من كل سلعة؛ المتبقي (المرتجع) يُحسب تلقائيًا.')}</p>
      <div className="purchase-table-scroll"><table className="purchase-table">
        <thead><tr><th>{tx('Article', 'السلعة')}</th><th>{tx('Chargé', 'المحمّل')}</th><th>{tx('Vendu', 'المباع')}</th><th>{tx('Restant (retour)', 'المتبقي (مرتجع)')}</th><th>{tx('Prix approuvé', 'السعر المعتمد')}</th><th>{tx('Valeur vendue', 'قيمة المباع')}</th></tr></thead>
        <tbody>{settling.lines.map((l) => {
          const soldQty = Number(sold[l.code]) || 0;
          const over = soldQty > Number(l.quantity);
          return <tr key={l.id}>
            <td><b>{productDisplayName(l, language)}</b><small>{l.code}</small></td>
            <td>{l.quantity}</td>
            <td><input type="number" min="0" max={l.quantity} step="0.01" value={sold[l.code] ?? ''} aria-label={tx('Quantité vendue', 'الكمية المباعة')}
              onChange={(e) => setSold({ ...sold, [l.code]: e.target.value })} style={over ? { borderColor: '#b42318' } : undefined} /></td>
            <td><b>{Math.round((Number(l.quantity) - soldQty) * 100) / 100}</b></td>
            <td>{money(l.price)}</td><td>{money(soldQty * Number(l.price))}</td>
          </tr>;
        })}</tbody>
      </table></div>
      <div className="dispatch-form dispatch-order-head">
        <label>{tx('Espèces encaissées', 'النقد المحصّل')}<input type="number" min="0" step="0.01" value={cash} onChange={(e) => setCash(e.target.value)} /></label>
        <button className="purchase-secondary" onClick={() => setAllocations((rows) => [...rows, { id: newId(), customerId: '', amount: '' }])}>
          <Plus size={14} /> {tx('Dette client', 'دين زبون')}</button>
      </div>
      {allocations.map((a, i) => <div className="dispatch-form dispatch-order-head" key={a.id}>
        <label>{tx('Client débiteur', 'الزبون المدين')}
          <select value={a.customerId} onChange={(e) => setAllocations((rows) => rows.map((r, j) => (i === j ? { ...r, customerId: e.target.value } : r)))}>
            <option value="">{tx('Choisir le client', 'اختر الزبون')}</option>
            {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select></label>
        <label>{tx('Montant de la dette', 'مبلغ الدين')}
          <input type="number" min="0" step="0.01" value={a.amount} onChange={(e) => setAllocations((rows) => rows.map((r, j) => (i === j ? { ...r, amount: e.target.value } : r)))} /></label>
        <button className="purchase-delete" onClick={() => setAllocations((rows) => rows.filter((_, j) => j !== i))}><Trash2 size={14} /></button>
      </div>)}
      <p className="billing-help">
        {tx('Valeur vendue', 'قيمة المباع')}: <b>{money(soldValue)}</b> · {tx('Espèces', 'النقد')}: {money(Number(cash) || 0)} · {tx('Dettes', 'الديون')}: {money(debtTotal)} · {tx('Manquant', 'النقص')}: <b>{money(shortage)}</b>
      </p>
      {shortage > 0 && <label className="returns-notes">{tx('Motif du manquant (obligatoire)', 'سبب النقص (إلزامي)')}
        <input value={shortageReason} onChange={(e) => setShortageReason(e.target.value)} placeholder={tx('Ex. : casse, erreur de caisse…', 'مثال: كسر، خطأ في الصندوق…')} /></label>}
      <div className="purchase-line-footer">
        <button className="purchase-secondary" onClick={() => setSettlingId('')}>{tx('Reporter', 'تأجيل')}</button>
        <button className="purchase-primary" onClick={confirmSettlement}><Save size={14} /> {tx('Confirmer le règlement', 'تأكيد التسوية')}</button>
      </div>
    </section>}

    <section className="purchase-panel">
      <h3><Truck size={17} /> {tx('Bons de chargement', 'وصلات التحميل')}</h3>
      {!loads.length ? <EmptyState>{tx('Aucun bon de chargement enregistré.', 'لا توجد وصلات تحميل مسجلة.')}</EmptyState>
        : <div className="purchase-table-scroll"><table className="purchase-table">
          <thead><tr><th>{tx('Bon', 'الوصل')}</th><th>{tx('Date', 'التاريخ')}</th><th>{tx('Vendeur', 'البائع')}</th><th>{tx('Véhicule', 'المركبة')}</th><th>{tx('Articles', 'السلع')}</th><th>{tx('Valeur chargée', 'قيمة التحميل')}</th><th>{tx('État', 'الحالة')}</th><th>{tx('Actions', 'الإجراءات')}</th></tr></thead>
          <tbody>{loads.map((load) => {
            const summary = truckLoadSummary(load);
            return <tr key={load.id}>
              <td><b>{load.number}</b></td><td>{load.date}</td><td>{load.driverName}</td><td>{load.vehicleLabel}</td>
              <td>{load.lines.length}</td><td>{money(load.total)}</td>
              <td><span className={'purchase-status ' + (isCancelled(load) ? 'cancelled' : load.settlement ? 'done' : 'pending')}>{codeLabel(load.status, language)}</span>
                {load.settlement && <small>{tx('Vendu', 'المباع')} {money(summary.soldValue)} · {tx('Retour', 'المرتجع')} {money(summary.returnedValue)}</small>}
                {isCancelled(load) && <small>{load.cancellationReason}</small>}</td>
              <td><div className="dispatch-actions">
                <button onClick={() => printLoad(load)}><Printer size={13} /> {tx('Imprimer', 'طباعة')}</button>
                {canWrite && !load.settlement && !isCancelled(load) && <button onClick={() => openSettlement(load)}><ClipboardCheck size={13} /> {tx('Régler la tournée', 'تسوية الجولة')}</button>}
                {canCancel && !load.settlement && !isCancelled(load) && <button className="danger-action" onClick={() => setPendingCancel(load)}>{tx('Annulation documentée', 'إلغاء موثق')}</button>}
              </div></td>
            </tr>;
          })}</tbody>
        </table></div>}
    </section>
    <CancelDialog language={language} open={Boolean(pendingCancel)}
      title={tx('Annuler ce bon de chargement ?', 'إلغاء وصل التحميل إلغاءً موثقًا؟')}
      message={tx('Le bon restera dans le registre, marqué annulé avec le motif. Un bon déjà réglé ne peut pas être annulé.', 'سيبقى الوصل في السجل موسومًا ملغى مع السبب. الوصل المسوّى لا يمكن إلغاؤه.')}
      confirmLabel={tx('Confirmer l’annulation', 'تأكيد الإلغاء')} cancelLabel={tx('Retour', 'تراجع')}
      reasonLabel={tx('Motif (obligatoire)', 'سبب الإلغاء (إلزامي)')} reasonPlaceholder={tx('Ex. : tournée annulée / erreur de quantités', 'مثال: أُلغيت الجولة / خطأ في الكميات')}
      onCancel={() => setPendingCancel(null)} onConfirm={doCancel} />
    <div className="purchase-footnote">{tx(
      'Les dettes de tournée deviennent des factures clients ordinaires (section Encaissements & dettes). Les espèces entrent dans la caisse du jour. Les quantités vendues et retournées sont transmises à l’administration comme imports en attente : son stock ne bouge qu’après sa confirmation.',
      'ديون الجولة تصبح فواتير زبائن عادية (قسم التحصيل والديون). النقد يدخل صندوق اليوم. الكميات المباعة والمرتجعة تُرسل إلى الإدارة كاستيرادات معلّقة: لا يتحرك مخزونها إلا بعد تأكيدها.',
    )}</div>
  </div></LanguageBoundary>;
}
