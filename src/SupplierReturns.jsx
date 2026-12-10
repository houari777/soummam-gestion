import { useMemo, useState } from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import { readKey, writeKeys, isCorrupted, localDay, roundQty } from './storage.js';
import { RotateCcw, Save, FileText, AlertTriangle, Package } from 'lucide-react';

const money = n => Number(n || 0).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' DA';

const LOTS_KEY = 'soummam-stock-lots-v1';
const MOVES_KEY = 'soummam-stock-movements-v1';
const RETURNS_KEY = 'soummam-supplier-returns-v1';
const INVOICES_KEY = 'soummam-purchase-invoices-v1';
const SUPPLIERS_KEY = 'soummam-suppliers-v1';

export default function SupplierReturns({language='ar'}) {
  const [invoices, setInvoices] = useState(() => readKey(INVOICES_KEY, []));
  const [suppliers] = useState(() => readKey(SUPPLIERS_KEY, []));
  const [lots, setLots] = useState(() => readKey(LOTS_KEY, []));
  const [movements, setMovements] = useState(() => readKey(MOVES_KEY, []));
  const [returns, setReturns] = useState(() => readKey(RETURNS_KEY, []));
  const [invoiceId, setInvoiceId] = useState('');
  const [date, setDate] = useState(localDay());
  const [reason, setReason] = useState('Produit endommagé');
  const [document, setDocument] = useState('');
  const [notes, setNotes] = useState('');
  const [quantities, setQuantities] = useState({});
  const [notice, setNotice] = useState('اختر فاتورة مستلمة لتسجيل إرجاع المورد. لا يمكن إرجاع كمية أكبر من المخزون المتبقي في الدفعة.');

  const supplier = id => suppliers.find(s => String(s.id) === String(id));
  const selected = invoices.find(i => String(i.id) === invoiceId);
  const invoiceLots = useMemo(() => selected ? lots.filter(l => String(l.invoiceId) === String(selected.id) && Number(l.remaining) > 0) : [], [lots, selected]);
  const lines = invoiceLots.map(l => ({ ...l, quantity: quantities[l.id] ?? '0' }));
  const total = lines.reduce((sum, l) => sum + Number(l.quantity || 0) * Number(l.unitPrice || 0), 0);

  const chooseInvoice = id => { setInvoiceId(id); setQuantities({}); setDocument(''); setNotes(''); };

  const save = () => {
    if (isCorrupted(LOTS_KEY) || isCorrupted(MOVES_KEY) || isCorrupted(RETURNS_KEY)) {
      setNotice('بيانات المخزون أو الإرجاعات تالفة على هذا الجهاز. لم يتم حفظ شيء. راجع الدعم التقني.');
      return;
    }
    if (!selected || selected.status !== 'Réceptionnée') { setNotice('يجب اختيار فاتورة مورد تم استلامها فعلياً.'); return; }
    if (!document.trim()) { setNotice('أدخل رقم وثيقة الإرجاع أو محضر التسليم.'); return; }
    const valid = lines.filter(l => Number(l.quantity) > 0);
    if (!valid.length) { setNotice('أدخل كمية واحدة على الأقل للإرجاع.'); return; }
    if (valid.some(l => !Number.isFinite(Number(l.quantity)) || Number(l.quantity) > Number(l.remaining))) {
      setNotice('إحدى الكميات تتجاوز المتبقي في الدفعة. لم يتم تعديل المخزون.');
      return;
    }

    const id = Date.now(), number = 'RFS-' + String(id).slice(-8);
    const allocations = valid.map(l => ({ lotId: l.id, code: l.code, name: l.name, lot: l.lot || '—', expiry: l.expiry || '', quantity: roundQty(l.quantity), unit: l.unit || 'Carton', unitPrice: Number(l.unitPrice) || 0 }));
    const nextLots = lots.map(l => {
      const line = allocations.find(a => a.lotId === l.id);
      return line ? { ...l, remaining: roundQty(Number(l.remaining) - line.quantity) } : l;
    });
    const record = { id, number, date, invoiceId: selected.id, invoiceNumber: selected.number, supplierId: selected.supplierId, supplierName: supplier(selected.supplierId)?.name || '—', reason, document: document.trim(), notes, allocations, total, status: 'Enregistré', createdAt: new Date().toISOString() };
    const movement = { id: id + 1, type: 'RETOUR_FOURNISSEUR', code: 'MULTI', name: 'Retour fournisseur ' + number, quantity: roundQty(allocations.reduce((s, a) => s + a.quantity, 0)), reason, document: document.trim(), date, notes, policy: 'LOT DIRECT', allocations: allocations.map(a => ({ ...a, quantity: -a.quantity })), createdAt: new Date().toISOString() };
    const nextReturns = [record, ...returns];
    const nextMovements = [movement, ...movements];

    // Lots, movements and the return record are saved together; on failure nothing changes.
    if (!writeKeys([[LOTS_KEY, nextLots], [MOVES_KEY, nextMovements], [RETURNS_KEY, nextReturns]])) {
      setNotice('تعذر حفظ العملية بالكامل. لم يتغير المخزون؛ تحقق من مساحة التخزين.');
      return;
    }
    setLots(nextLots);
    setMovements(nextMovements);
    setReturns(nextReturns);
    setQuantities({}); setDocument(''); setNotes('');
    setNotice('تم تسجيل ' + number + ' وتخفيض الكميات من الدفعات المحددة. القيمة تقديرية ولا تُسجل كتسوية مالية للمورد.');
  };

  return <LanguageBoundary language={language}><div className="returns-wrap">
    <div className="returns-notice"><AlertTriangle size={16}/><span>{notice}</span></div>
    <div className="billing-kpis">
      <div><small>عمليات إرجاع الموردين</small><b>{returns.length}</b></div>
      <div><small>القيمة التقديرية للإرجاع</small><b>{money(returns.reduce((s, r) => s + Number(r.total || 0), 0))}</b></div>
      <div><small>الكميات المعادة</small><b>{returns.reduce((s, r) => s + (r.allocations || []).reduce((n, a) => n + Number(a.quantity || 0), 0), 0).toLocaleString('fr-FR')}</b></div>
      <div><small>الفواتير المستلمة</small><b>{invoices.filter(i => i.status === 'Réceptionnée').length}</b></div>
    </div>
    <section className="purchase-panel">
      <h3><RotateCcw size={17}/> تسجيل إرجاع إلى المورد</h3>
      <p className="moves-help">يُخصم الإرجاع من الدفعات الأصلية فقط. لا يتم إنشاء تسوية مالية أو إشعار دائن للمورد تلقائياً.</p>
      <div className="returns-form-head">
        <label>الفاتورة المستلمة<select value={invoiceId} onChange={e => chooseInvoice(e.target.value)}><option value="">اختر فاتورة مستلمة</option>{invoices.filter(i => i.status === 'Réceptionnée').map(i => <option key={i.id} value={i.id}>{i.number} — {supplier(i.supplierId)?.name || 'مورد'} — {money(i.total)}</option>)}</select></label>
        <label>تاريخ الإرجاع<input type="date" value={date} onChange={e => setDate(e.target.value)}/></label>
        <label>سبب الإرجاع<select value={reason} onChange={e => setReason(e.target.value)}><option>Produit endommagé</option><option>Produit périmé</option><option>Erreur de livraison</option><option>Quantité excédentaire</option><option>Autre</option></select></label>
        <label>رقم وثيقة الإرجاع<input value={document} onChange={e => setDocument(e.target.value)} placeholder="مثال: BR-2026-001"/></label>
      </div>
      {selected && <div className="returns-invoice-info"><b>{selected.number}</b><span>المورد: {supplier(selected.supplierId)?.name || '—'}</span><span>الدفعات المتاحة للإرجاع: {invoiceLots.length}</span></div>}
      {!selected ? <p className="purchase-empty">اختر فاتورة مستلمة لعرض الدفعات التي ما زالت تحتوي على كمية.</p> : !lines.length ? <p className="purchase-empty">لا توجد كميات متبقية في دفعات هذه الفاتورة.</p> :
        <div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>المادة</th><th>رقم الدفعة</th><th>الصلاحية</th><th>المتبقي</th><th>كمية الإرجاع</th><th>السعر</th><th>القيمة</th></tr></thead><tbody>
          {lines.map(l => <tr key={l.id}><td><b>{l.name}</b><small>{l.code}</small></td><td>{l.lot || '—'}</td><td>{l.expiry || '—'}</td><td>{l.remaining} {l.unit}</td><td><input aria-label="كمية الإرجاع" type="number" min="0" max={l.remaining} step="0.01" value={l.quantity} onChange={e => setQuantities(old => ({ ...old, [l.id]: e.target.value }))}/></td><td>{money(l.unitPrice)}</td><td>{money(Number(l.quantity) * Number(l.unitPrice || 0))}</td></tr>)}
        </tbody></table></div>}
      {selected && <><label className="returns-notes">ملاحظات<input value={notes} onChange={e => setNotes(e.target.value)} placeholder="تفاصيل إضافية عن الإرجاع"/></label><div className="returns-total"><b>القيمة التقديرية: {money(total)}</b><button className="purchase-primary" onClick={save}><Save size={14}/> تأكيد الإرجاع وتحديث المخزون</button></div></>}
    </section>
    <section className="purchase-panel"><h3><FileText size={17}/> سجل إرجاعات الموردين</h3>
      {!returns.length ? <p className="purchase-empty">لا توجد إرجاعات موردين مسجلة.</p> : <div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>رقم الإرجاع</th><th>التاريخ</th><th>المورد</th><th>الفاتورة</th><th>الوثيقة</th><th>السبب</th><th>القيمة التقديرية</th><th>الحالة</th></tr></thead><tbody>{returns.map(r => <tr key={r.id}><td><b>{r.number}</b></td><td>{r.date}</td><td>{r.supplierName}</td><td>{r.invoiceNumber}</td><td>{r.document}</td><td>{r.reason}</td><td>{money(r.total)}</td><td>{r.status}</td></tr>)}</tbody></table></div>}
    </section>
    <p className="purchase-footnote"><Package size={13}/> كل إرجاع مرتبط بالفاتورة والدفعة الأصلية ويُسجل في حركات المخزون. احتفظ بوثيقة المورد، ثم عالج التسوية المالية في حساب المورد بشكل منفصل.</p>
  </div></LanguageBoundary>;
}
