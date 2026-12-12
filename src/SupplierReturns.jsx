import { useMemo, useState } from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import { RotateCcw, Save, FileText, AlertTriangle, Package } from 'lucide-react';
import { returnLinesTotal, validateDocumentDate, normalizeNumber } from './lib/phase2.js';
import {readData as read, writeData, writeMany} from './lib/data.js';
import {can} from './lib/access.js';
import {cancelSupplierReturn,isCancelled} from './lib/phase3.js';
import { CancelDialog, EmptyState } from './components/ui.jsx';
import { formatMoney, todayAlgiers, newId } from './lib/phase5.js';
const today = todayAlgiers;
const money = formatMoney;

export default function SupplierReturns({language='ar',actor}) {
  const canWrite=can(actor?.role,'purchases.write');
  const canCancel=can(actor?.role,'purchases.cancel');
  const [pendingCancel,setPendingCancel]=useState(null);
  const [movements,setMovements]=useState(()=>read('soummam-stock-movements-v1',[]));
  const [invoices] = useState(() => read('soummam-purchase-invoices-v1', []));
  const [suppliers] = useState(() => read('soummam-suppliers-v1', []));
  const [lots, setLots] = useState(() => read('soummam-stock-lots-v1', []));
  const [returns, setReturns] = useState(() => read('soummam-supplier-returns-v1', []));
  const [invoiceId, setInvoiceId] = useState('');
  const [date, setDate] = useState(today());
  const [reason, setReason] = useState('Produit endommagé');
  const [document, setDocument] = useState('');
  const [notes, setNotes] = useState('');
  const [quantities, setQuantities] = useState({});
  const [notice, setNotice] = useState('اختر فاتورة مستلمة لتسجيل إرجاع المورد. لا يمكن إرجاع كمية أكبر من المخزون المتبقي في الدفعة.');

  const supplier = id => suppliers.find(s => String(s.id) === String(id));
  const selected = invoices.find(i => String(i.id) === invoiceId);
  const invoiceLots = useMemo(() => selected ? lots.filter(l => String(l.invoiceId) === String(selected.id) && Number(l.remaining) > 0) : [], [lots, selected]);
  const lines = invoiceLots.map(l => ({ ...l, quantity: quantities[l.id] ?? '0' }));
  const total = returnLinesTotal(lines);

  const persist = (key, value, setter) => {
    if (!writeData(key, value)) { setNotice('تعذر حفظ العملية. تحقق من مساحة التخزين ثم أعد المحاولة.'); return false; }
    setter(value); return true;
  };
  const chooseInvoice = id => { setInvoiceId(id); setQuantities({}); setDocument(''); setNotes(''); };

  const save = () => {
    if (!selected || selected.status !== 'Réceptionnée') { setNotice('يجب اختيار فاتورة مورد تم استلامها فعلياً.'); return; }
    if (!document.trim()) { setNotice('أدخل رقم وثيقة الإرجاع أو محضر التسليم.'); return; }
    if (returns.some(r => normalizeNumber(r.document) === normalizeNumber(document))) { setNotice('رقم وثيقة الإرجاع مسجل مسبقاً.'); return; }
    if (validateDocumentDate(date, { today: today() }) || date < selected.date) { setNotice('تاريخ الإرجاع يجب أن يكون بعد تاريخ الفاتورة ولا يكون في المستقبل.'); return; }
    if (lines.some(l => Number(l.quantity) < 0 || !Number.isFinite(Number(l.quantity)))) { setNotice('كميات الإرجاع لا يمكن أن تكون سالبة.'); return; }
    const valid = lines.filter(l => Number(l.quantity) > 0);
    if (!valid.length) { setNotice('أدخل كمية واحدة على الأقل للإرجاع.'); return; }
    if (valid.some(l => !Number.isFinite(Number(l.quantity)) || Number(l.quantity) > Number(l.remaining))) { setNotice('إحدى الكميات تتجاوز المتبقي في الدفعة. لم يتم تعديل المخزون.'); return; }

    const id = newId(), number = 'RFS-' + newId().replace(/-/g,'').slice(-8).toUpperCase();
    const allocations = valid.map(l => ({ lotId: l.id, code: l.code, name: l.name, lot: l.lot || '—', expiry: l.expiry || '', quantity: Number(l.quantity), unit: l.unit || 'Carton', unitPrice: Number(l.unitPrice) || 0 }));
    const nextLots = lots.map(l => { const line = allocations.find(a => a.lotId === l.id); return line ? { ...l, remaining: Number(l.remaining) - line.quantity } : l; });
    const record = { id, number, date, invoiceId: selected.id, invoiceNumber: selected.number, supplierId: selected.supplierId, supplierName: supplier(selected.supplierId)?.name || '—', reason, document: document.trim(), notes, allocations, total, status: 'Enregistré', createdAt: new Date().toISOString() };
    const movement = { id: newId(), type: 'RETOUR_FOURNISSEUR', code: 'MULTI', name: 'Retour fournisseur ' + number, quantity: allocations.reduce((s, a) => s + a.quantity, 0), reason, document: document.trim(), date, notes, policy: 'LOT DIRECT', allocations: allocations.map(a => ({ ...a, quantity: -a.quantity })), createdAt: new Date().toISOString() };
    const oldMovements = movements;
    const writes = [
      ['soummam-stock-lots-v1', nextLots],
      ['soummam-supplier-returns-v1', [record, ...returns]],
      ['soummam-stock-movements-v1', [movement, ...oldMovements]]
    ];
    if (!writeMany(writes, undefined, {audit:{action:'supplier-return.created',entity:'supplier-return',entityId:id,details:{number,document:record.document,total}}})) {
      setNotice('تعذر حفظ العملية بالكامل. تم التراجع عن التغييرات المحلية؛ تحقق من مساحة التخزين.');
      return;
    }
    setLots(nextLots);
    setReturns([record, ...returns]);
    setMovements([movement, ...oldMovements]);
    setQuantities({}); setDocument(''); setNotes('');
    setNotice('تم تسجيل ' + number + ' وتخفيض الكميات من الدفعات المحددة. القيمة تقديرية ولا تُسجل كتسوية مالية للمورد.');
  };

  const doCancelReturn=reason=>{
    if(!pendingCancel)return;
    const result=cancelSupplierReturn(returns,lots,movements,pendingCancel.id,{reason,actor});
    if(!result.ok){setNotice('تعذر إلغاء إرجاع المورد.');setPendingCancel(null);return;}
    const saved=writeMany([
      ['soummam-supplier-returns-v1',result.returns],
      ['soummam-stock-lots-v1',result.lots],
      ['soummam-stock-movements-v1',result.movements],
    ],undefined,{audit:{action:'supplier-return.cancelled',entity:'supplier-return',entityId:pendingCancel.id,reason,details:{number:pendingCancel.number,total:pendingCancel.total}}});
    if(!saved){setNotice('تعذر حفظ الإلغاء، ولم تتغير الدفعات. تحقق من مساحة التخزين.');setPendingCancel(null);return;}
    setReturns(result.returns);setLots(result.lots);setMovements(result.movements);
    setNotice('أُلغي إرجاع المورد إلغاءً موثقًا: عادت الكميات إلى دفعاتها الأصلية مع قيد عكس في الحركات.');
    setPendingCancel(null);
  };

  return <LanguageBoundary language={language}><div className="returns-wrap">
    <div className="returns-notice"><AlertTriangle size={16}/><span>{notice}</span></div>
    <div className="billing-kpis">
      <div><small>عمليات إرجاع الموردين النشطة</small><b>{returns.filter(r=>!isCancelled(r)).length}</b></div>
      <div><small>القيمة التقديرية للإرجاع</small><b>{money(returns.filter(r=>!isCancelled(r)).reduce((s, r) => s + Number(r.total || 0), 0))}</b></div>
      <div><small>الكميات المعادة</small><b>{returns.filter(r=>!isCancelled(r)).reduce((s, r) => s + (r.allocations || []).reduce((n, a) => n + Number(a.quantity || 0), 0), 0).toLocaleString('fr-FR')}</b></div>
      <div><small>الفواتير المستلمة</small><b>{invoices.filter(i => i.status === 'Réceptionnée').length}</b></div>
    </div>
    {canWrite&&<section className="purchase-panel">
      <h3><RotateCcw size={17}/> تسجيل إرجاع إلى المورد</h3>
      <p className="moves-help">يُخصم الإرجاع من الدفعات الأصلية فقط. لا يتم إنشاء تسوية مالية أو إشعار دائن للمورد تلقائياً.</p>
      <div className="returns-form-head">
        <label>الفاتورة المستلمة<select value={invoiceId} onChange={e => chooseInvoice(e.target.value)}><option value="">اختر فاتورة مستلمة</option>{invoices.filter(i => i.status === 'Réceptionnée').map(i => <option key={i.id} value={i.id}>{i.number} — {supplier(i.supplierId)?.name || 'مورد'} — {money(i.total)}</option>)}</select></label>
        <label>تاريخ الإرجاع<input type="date" value={date} onChange={e => setDate(e.target.value)}/></label>
        <label>سبب الإرجاع<select value={reason} onChange={e => setReason(e.target.value)}><option>Produit endommagé</option><option>Produit périmé</option><option>Erreur de livraison</option><option>Quantité excédentaire</option><option>Autre</option></select></label>
        <label>رقم وثيقة الإرجاع<input value={document} onChange={e => setDocument(e.target.value)} placeholder="مثال: BR-2026-001"/></label>
      </div>
      {selected && <div className="returns-invoice-info"><b>{selected.number}</b><span>المورد: {supplier(selected.supplierId)?.name || '—'}</span><span>الدفعات المتاحة للإرجاع: {invoiceLots.length}</span></div>}
      {!selected ? <EmptyState>اختر فاتورة مستلمة لعرض الدفعات التي ما زالت تحتوي على كمية.</EmptyState> : !lines.length ? <EmptyState>لا توجد كميات متبقية في دفعات هذه الفاتورة.</EmptyState> :
        <div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>المادة</th><th>رقم الدفعة</th><th>الصلاحية</th><th>المتبقي</th><th>كمية الإرجاع</th><th>السعر</th><th>القيمة</th></tr></thead><tbody>
          {lines.map(l => <tr key={l.id}><td><b>{l.name}</b><small>{l.code}</small></td><td>{l.lot || '—'}</td><td>{l.expiry || '—'}</td><td>{l.remaining} {l.unit}</td><td><input aria-label="كمية الإرجاع" type="number" min="0" max={l.remaining} step="0.01" value={l.quantity} onChange={e => setQuantities(old => ({ ...old, [l.id]: e.target.value }))}/></td><td>{money(l.unitPrice)}</td><td>{money(Number(l.quantity) * Number(l.unitPrice || 0))}</td></tr>)}
        </tbody></table></div>}
      {selected && <><label className="returns-notes">ملاحظات<input value={notes} onChange={e => setNotes(e.target.value)} placeholder="تفاصيل إضافية عن الإرجاع"/></label><div className="returns-total"><b>القيمة التقديرية: {money(total)}</b><button className="purchase-primary" onClick={save}><Save size={14}/> تأكيد الإرجاع وتحديث المخزون</button></div></>}
    </section>}
    <section className="purchase-panel"><h3><FileText size={17}/> سجل إرجاعات الموردين</h3>
      {!returns.length ? <EmptyState>لا توجد إرجاعات موردين مسجلة.</EmptyState> : <div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>رقم الإرجاع</th><th>التاريخ</th><th>المورد</th><th>الفاتورة</th><th>الوثيقة</th><th>السبب</th><th>القيمة التقديرية</th><th>الحالة</th><th>إجراء</th></tr></thead><tbody>{returns.map(r => <tr key={r.id}><td><b>{r.number}</b></td><td>{r.date}</td><td>{r.supplierName}</td><td>{r.invoiceNumber}</td><td>{r.document}</td><td>{r.reason}</td><td>{money(r.total)}</td><td>{isCancelled(r)?<><span className="purchase-status cancelled">Annulé</span><small>سبب الإلغاء: {r.cancellationReason}</small></>:r.status}</td><td>{canCancel&&!isCancelled(r)?<button className="billing-action danger-action" onClick={()=>setPendingCancel(r)}>إلغاء موثق</button>:'—'}</td></tr>)}</tbody></table></div>}
    </section>
    <CancelDialog language={language} open={Boolean(pendingCancel)} title="إلغاء إرجاع مورد إلغاءً موثقًا؟" message="ستعود الكميات إلى دفعاتها الأصلية ويُضاف قيد عكس في حركات المخزون، ويبقى الإرجاع ظاهرًا موسومًا ملغى مع السبب. لا يُحذف أي سجل." confirmLabel="تأكيد إلغاء الإرجاع" cancelLabel="تراجع" reasonLabel="سبب الإلغاء (إلزامي)" reasonPlaceholder="مثال: إرجاع مسجل بالخطأ / وثيقة خاطئة" onCancel={()=>setPendingCancel(null)} onConfirm={doCancelReturn}/>
    <p className="purchase-footnote"><Package size={13}/> كل إرجاع مرتبط بالفاتورة والدفعة الأصلية ويُسجل في حركات المخزون. احتفظ بوثيقة المورد، ثم عالج التسوية المالية في حساب المورد بشكل منفصل.</p>
  </div></LanguageBoundary>;
}