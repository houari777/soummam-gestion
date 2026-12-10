import { useEffect, useMemo, useState } from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import { RotateCcw, Save, FileText, AlertTriangle, Package } from 'lucide-react';
const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const today = () => new Date().toISOString().slice(0, 10);
const money = n => Number(n || 0).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' DA';

export default function SupplierReturns({language='ar'}) {
  const ar=language==='ar';
  const tx=(fr,arabic)=>ar?arabic:fr;
  const [invoices] = useState(() => read('soummam-purchase-invoices-v1', []));
  const [suppliers, setSuppliers] = useState(() => read('soummam-suppliers-v1', []));
  const [lots, setLots] = useState([]);
  const [returns, setReturns] = useState([]);
  const [invoiceId, setInvoiceId] = useState('');
  const [date, setDate] = useState(today());
  const [reason, setReason] = useState('Produit endommagé');
  const [document, setDocument] = useState('');
  const [notes, setNotes] = useState('');
  const [quantities, setQuantities] = useState({});
  const [notice, setNotice] = useState(tx('Choisissez une facture réceptionnée pour enregistrer un retour fournisseur.','اختر فاتورة مستلمة لتسجيل إرجاع المورد.'));
  const [busy,setBusy] = useState(false);

  const supplier = id => suppliers.find(s => String(s.id) === String(id));
  const selected = invoices.find(i => String(i.id) === invoiceId);
  const reload = async () => {
    const api=window.soummamDesktop?.inventory;
    if(!api) throw new Error('Le retour fournisseur nécessite SOUMMAM Desktop et sa base SQLite.');
    await api.migrateLegacyLots();
    const [stock,history,people]=await Promise.all([api.lots(5000),api.supplierReturns(500),window.soummamDesktop.suppliers?.list?.()||Promise.resolve(suppliers)]);
    setLots(stock);
    setReturns(history);
    setSuppliers(people);
  };
  useEffect(()=>{let alive=true;(async()=>{try{const api=window.soummamDesktop?.inventory;if(!api)throw new Error('Base SQLite indisponible');await api.migrateLegacyLots();const [stock,history,people]=await Promise.all([api.lots(5000),api.supplierReturns(500),window.soummamDesktop.suppliers?.list?.()||Promise.resolve(suppliers)]);if(alive){setLots(stock);setReturns(history);setSuppliers(people)}}catch(error){if(alive)setNotice(tx('Erreur de chargement : ','تعذر تحميل البيانات: ')+String(error?.message||error))}})();return()=>{alive=false}},[]);
  const invoiceLots = useMemo(() => selected ? lots.filter(l => (String(l.invoiceNumber)===('PUR-'+selected.number)||String(l.invoiceNumber)===String(selected.number)) && Number(l.remaining)>0) : [], [lots, selected]);
  const lines = invoiceLots.map(l => ({ ...l, quantity: quantities[l.id] ?? '0' }));
  const total = lines.reduce((sum, l) => sum + Number(l.quantity || 0) * Number(l.unitPrice || 0), 0);
  const chooseInvoice = id => { setInvoiceId(id); setQuantities({}); setDocument(''); setNotes(''); };

  const save = async () => {
    if(busy)return;
    if (!selected || selected.status !== 'Réceptionnée') { setNotice(tx('La facture doit avoir été réceptionnée.','يجب اختيار فاتورة تم استلامها فعلياً.')); return; }
    if (!document.trim()) { setNotice(tx('Saisissez le numéro du document de retour fournisseur.','أدخل رقم وثيقة الإرجاع أو محضر التسليم.')); return; }
    const valid = lines.filter(l => Number(l.quantity) > 0);
    if (!valid.length) { setNotice(tx('Saisissez au moins une quantité à retourner.','أدخل كمية واحدة على الأقل للإرجاع.')); return; }
    if (valid.some(l => !Number.isFinite(Number(l.quantity)) || Number(l.quantity) > Number(l.remaining))) { setNotice(tx('Une quantité dépasse le stock restant du lot.','إحدى الكميات تتجاوز المتبقي في الدفعة.')); return; }
    const supplierName=selected.supplierName||supplier(selected.supplierId)?.name||'—';
    const documentNumber='SUP-RET-'+document.trim();
    setBusy(true);
    try {
      const result=await window.soummamDesktop.inventory.returnToSupplier({
        documentNumber,documentDate:date,invoiceNumber:selected.number,supplierId:String(selected.supplierId||''),
        supplierName,reason,externalDocument:document.trim(),notes,
        lines:valid.map(l=>({lotId:l.id,quantity:Number(l.quantity)}))
      });
      await reload();
      setQuantities({});setDocument('');setNotes('');
      setNotice(result.alreadyReturned?tx('Ce document a déjà été enregistré : aucune seconde déduction.','هذه الوثيقة مسجلة مسبقاً، لم يتم خصم الكمية مرة ثانية.') : tx('Retour enregistré dans SQLite. Le stock et le journal immuable ont été mis à jour.','تم تسجيل الإرجاع في SQLite وتحديث المخزون وسجل الحركات غير القابل للمحو.'));
    } catch(error) {
      setNotice(tx('Échec du retour : ','فشل تسجيل الإرجاع: ')+String(error?.message||error));
    } finally {setBusy(false)}
  };

  return <LanguageBoundary language={language}><div className="returns-wrap">
    <div className="returns-notice"><AlertTriangle size={16}/><span>{notice}</span></div>
    <div className="billing-kpis">
      <div><small>{tx('Retours fournisseurs','عمليات إرجاع الموردين')}</small><b>{returns.length}</b></div>
      <div><small>{tx('Valeur au coût d’achat','القيمة بسعر الشراء')}</small><b>{money(returns.reduce((s,r)=>s+Number(r.total||0),0))}</b></div>
      <div><small>{tx('Quantités retournées','الكميات المعادة')}</small><b>{returns.reduce((s,r)=>(s+(r.allocations||[]).reduce((n,a)=>n+Number(a.quantity||0),0)),0).toLocaleString('fr-FR')}</b></div>
      <div><small>{tx('Factures réceptionnées','الفواتير المستلمة')}</small><b>{invoices.filter(i=>i.status==='Réceptionnée').length}</b></div>
    </div>
    <section className="purchase-panel">
      <h3><RotateCcw size={17}/> {tx('Retourner des articles au fournisseur','تسجيل إرجاع إلى المورد')}</h3>
      <p className="moves-help">{tx('Le retour diminue uniquement les lots d’origine. Aucun avoir fournisseur ni règlement n’est généré automatiquement.','يُخصم الإرجاع من الدفعات الأصلية فقط. لا يتم إنشاء إشعار دائن أو تسوية مالية تلقائياً.')}</p>
      <div className="returns-form-head">
        <label>{tx('Facture réceptionnée','الفاتورة المستلمة')}<select value={invoiceId} onChange={e=>chooseInvoice(e.target.value)}><option value="">{tx('Choisir une facture','اختر فاتورة مستلمة')}</option>{invoices.filter(i=>i.status==='Réceptionnée').map(i=><option key={i.id} value={i.id}>{i.number} — {i.supplierName||supplier(i.supplierId)?.name||'Fournisseur'} — {money(i.total)}</option>)}</select></label>
        <label>{tx('Date du retour','تاريخ الإرجاع')}<input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label>
        <label>{tx('Motif','سبب الإرجاع')}<select value={reason} onChange={e=>setReason(e.target.value)}><option>Produit endommagé</option><option>Produit périmé</option><option>Erreur de livraison</option><option>Quantité excédentaire</option><option>Autre</option></select></label>
        <label>{tx('Document fournisseur','رقم وثيقة الإرجاع')}<input value={document} onChange={e=>setDocument(e.target.value)} placeholder="BR-2026-001"/></label>
      </div>
      {selected&&<div className="returns-invoice-info"><b>{selected.number}</b><span>{tx('Fournisseur : ','المورد: ')}{selected.supplierName||supplier(selected.supplierId)?.name||'—'}</span><span>{tx('Lots disponibles : ','الدفعات المتاحة: ')}{invoiceLots.length}</span></div>}
      {!selected?<p className="purchase-empty">{tx('Choisissez une facture réceptionnée pour afficher ses lots.','اختر فاتورة مستلمة لعرض دفعاتها.')}</p>:!lines.length?<p className="purchase-empty">{tx('Aucune quantité restante pour cette facture.','لا توجد كميات متبقية في دفعات هذه الفاتورة.')}</p>:
        <div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>{tx('Article','المادة')}</th><th>{tx('Lot','الدفعة')}</th><th>{tx('Expiration','الصلاحية')}</th><th>{tx('Reste','المتبقي')}</th><th>{tx('Quantité retournée','كمية الإرجاع')}</th><th>{tx('Coût unitaire','تكلفة الوحدة')}</th><th>{tx('Valeur','القيمة')}</th></tr></thead><tbody>
          {lines.map(l=><tr key={l.id}><td><b>{l.name}</b><small>{l.code}</small></td><td>{l.lot||'—'}</td><td>{l.expiry||'—'}</td><td>{l.remaining} {l.unit}</td><td><input aria-label="Return quantity" type="number" min="0" max={l.remaining} step="0.01" value={l.quantity} onChange={e=>setQuantities(old=>({...old,[l.id]:e.target.value}))}/></td><td>{money(l.unitPrice)}</td><td>{money(Number(l.quantity)*Number(l.unitPrice||0))}</td></tr>)}
        </tbody></table></div>}
      {selected&&<><label className="returns-notes">{tx('Notes','ملاحظات')}<input value={notes} onChange={e=>setNotes(e.target.value)} placeholder={tx('Détails complémentaires','تفاصيل إضافية عن الإرجاع')}/></label><div className="returns-total"><b>{tx('Valeur au coût : ','القيمة بسعر التكلفة: ')}{money(total)}</b><button className="purchase-primary" disabled={busy} onClick={save}><Save size={14}/>{busy?tx('Enregistrement…','جارٍ التسجيل…'):tx('Confirmer le retour et le stock','تأكيد الإرجاع وتحديث المخزون')}</button></div></>}
    </section>
    <section className="purchase-panel"><h3><FileText size={17}/> {tx('Historique des retours fournisseurs','سجل إرجاعات الموردين')}</h3>
      {!returns.length?<p className="purchase-empty">{tx('Aucun retour enregistré.','لا توجد إرجاعات مسجلة.')}</p>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>{tx('N° retour','رقم الإرجاع')}</th><th>{tx('Date','التاريخ')}</th><th>{tx('Fournisseur','المورد')}</th><th>{tx('Facture','الفاتورة')}</th><th>{tx('Document','الوثيقة')}</th><th>{tx('Motif','السبب')}</th><th>{tx('Valeur','القيمة')}</th><th>{tx('État','الحالة')}</th></tr></thead><tbody>{returns.map(r=><tr key={r.id}><td><b>{r.number}</b></td><td>{r.date}</td><td>{r.supplierName}</td><td>{r.invoiceNumber}</td><td>{r.externalDocument}</td><td>{r.reason}</td><td>{money(r.total)}</td><td>{r.status}</td></tr>)}</tbody></table></div>}
    </section>
    <p className="purchase-footnote"><Package size={13}/> {tx('Chaque retour est relié à la facture et aux lots d’origine. La régularisation financière du fournisseur reste une opération séparée.','كل إرجاع مرتبط بالفاتورة والدفعة الأصلية. تتم التسوية المالية لحساب المورد بشكل منفصل.')}</p>
  </div></LanguageBoundary>;
}
