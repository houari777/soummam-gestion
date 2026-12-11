import {useMemo,useState} from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import {RotateCcw,Plus,Save,FileText,AlertTriangle,CheckCircle2} from 'lucide-react';
import {escapeHtml} from './lib/phase1.js';
import {creditNoteSplit,returnLinesTotal,validateDocumentDate} from './lib/phase2.js';
import {readData as read, writeMany} from './lib/data.js';
import {can} from './lib/access.js';
import {cancelCustomerReturn,isCancelled} from './lib/phase3.js';
import { CancelDialog, EmptyState } from './components/ui.jsx';
import { formatMoney, todayAlgiers, newId } from './lib/phase5.js';
const today = todayAlgiers;
const money = formatMoney;
export default function SalesReturns({language='ar',actor}){
 const canWrite=can(actor?.role,'sales.write');
 const canCancel=can(actor?.role,'sales.cancel');
 const [pendingCancel,setPendingCancel]=useState(null);
 const [invoices]=useState(()=>read('soummam-sales-invoices-v1',[]));
 const [customers]=useState(()=>read('soummam-sales-customers-v1',[]));
 const [payments]=useState(()=>read('soummam-sales-payments-v1',[]));
 const [returns,setReturns]=useState(()=>read('soummam-sales-returns-v1',[]));
 const [creditNotes,setCreditNotes]=useState(()=>read('soummam-sales-credit-notes-v1',[]));
 const [invoiceId,setInvoiceId]=useState('');
 const [reason,setReason]=useState('Produit endommagé');
 const [date,setDate]=useState(today());
 const [notes,setNotes]=useState('');
 const [lines,setLines]=useState([]);
 const [notice,setNotice]=useState('كل عملية إرجاع مرتبطة بفاتورة. المنتجات المرتجعة لا تعود تلقائياً إلى المخزون.');
 const customer=id=>customers.find(c=>String(c.id)===String(id));
 const persistPair=(entries,audit)=>{
  if(!writeMany(entries.map(([key,value])=>[key,value]),undefined,audit?{audit}:{}))return false;
  entries.forEach(([,value,setter])=>setter(value));
  return true;
 };
 const selected=invoices.find(i=>String(i.id)===invoiceId);
 const alreadyReturned=(invId,lineIndex)=>returns.filter(r=>String(r.invoiceId)===String(invId)&&!isCancelled(r)).reduce((sum,r)=>sum+(r.lines||[]).filter(l=>l.lineIndex===lineIndex).reduce((n,l)=>n+Number(l.quantity||0),0),0);
 const setInvoice=id=>{setInvoiceId(id);const inv=invoices.find(i=>String(i.id)===id);setLines((inv?.lines||[]).map((l,index)=>({lineIndex:index,code:l.code,name:l.name,unitPrice:Number(l.price)||0,soldQty:Number(l.quantity)||0,returnedQty:alreadyReturned(inv.id,index),quantity:'0',condition:'À contrôler'})));};
 const update=(index,key,value)=>setLines(old=>old.map((l,i)=>i===index?{...l,[key]:value}:l));
 const amount=returnLinesTotal(lines);
 const paid=selected?payments.filter(p=>String(p.invoiceId)===String(selected.id)&&!isCancelled(p)).reduce((s,p)=>s+Number(p.amount||0),0):0;
 const previousCredits=selected?creditNotes.filter(c=>String(c.invoiceId)===String(selected.id)&&!isCancelled(c)).reduce((s,c)=>s+Number(c.total||0),0):0;
 const invoiceBalance=selected?Math.max(0,Number(selected.total||0)-paid-previousCredits):0;
 const save=()=>{
  if(!selected){setNotice('اختر الفاتورة الأصلية أولاً.');return}
  if(validateDocumentDate(date,{today:today()})||date<selected.date){setNotice('تاريخ الإرجاع يجب أن يكون بعد تاريخ الفاتورة ولا يكون في المستقبل.');return}
  if(lines.some(l=>Number(l.quantity)<0||!Number.isFinite(Number(l.quantity)))){setNotice('كميات الإرجاع لا يمكن أن تكون سالبة.');return}
  const valid=lines.filter(l=>Number(l.quantity)>0);
  if(!valid.length){setNotice('حدد كمية واحدة على الأقل للإرجاع.');return}
  if(valid.some(l=>Number(l.quantity)>Number(l.soldQty)-Number(l.returnedQty))){setNotice('كمية الإرجاع تتجاوز الكمية المباعة المتبقية لأحد المنتجات.');return}
  if(amount<=0){setNotice('قيمة الإرجاع غير صحيحة.');return}
  const split=creditNoteSplit(amount,invoiceBalance);
  const id=newId(),number='RET-'+newId().replace(/-/g,'').slice(-8).toUpperCase(),creditNumber='AV-'+newId().replace(/-/g,'').slice(-8).toUpperCase();
  const ret={id,number,date,invoiceId:selected.id,invoiceNumber:selected.number,customerId:selected.customerId,reason,notes,lines:valid.map(l=>({...l,quantity:Number(l.quantity)})),total:amount,creditAmount:split.creditAmount,refundDue:split.refundDue,createdAt:new Date().toISOString(),status:'Enregistré'};
  const credit={id:newId(),number:creditNumber,returnId:id,invoiceId:selected.id,invoiceNumber:selected.number,customerId:selected.customerId,date,total:split.creditAmount,returnAmount:amount,refundDue:split.refundDue,refundStatus:split.refundDue>0?'À rembourser':'—',reason,createdAt:new Date().toISOString()};
  const saved=persistPair([
   ['soummam-sales-returns-v1',[ret,...returns],setReturns],
   ['soummam-sales-credit-notes-v1',[credit,...creditNotes],setCreditNotes],
  ],{action:'customer-return.created',entity:'customer-return',entityId:id,details:{number,invoiceNumber:selected.number,total:amount,creditAmount:split.creditAmount,refundDue:split.refundDue}});
  if(!saved){setNotice('تعذر حفظ الإرجاع وإشعار الدائن، ولم تُسجَّل أي عملية. تحقق من مساحة التخزين ثم أعد المحاولة.');return}
  setLines((selected.lines||[]).map((l,index)=>({lineIndex:index,code:l.code,name:l.name,unitPrice:Number(l.price)||0,soldQty:Number(l.quantity)||0,returnedQty:alreadyReturned(selected.id,index)+Number(valid.find(x=>x.lineIndex===index)?.quantity||0),quantity:'0',condition:'À contrôler'})));
  setNotice('تم تسجيل الإرجاع وإنشاء إشعار دائن '+creditNumber+' بقيمة '+money(split.creditAmount)+(split.refundDue>0?'، مع مبلغ مستحق للزبون (يُردّ له) قدره '+money(split.refundDue)+' لأن الإرجاع تجاوز رصيد الفاتورة.':'.'));
  setNotes('');
 };
 const doCancelReturn=reason=>{
  if(!pendingCancel)return;
  const result=cancelCustomerReturn(returns,creditNotes,pendingCancel.id,{reason,actor});
  if(!result.ok){setNotice('تعذر إلغاء الإرجاع.');setPendingCancel(null);return}
  const saved=writeMany([
   ['soummam-sales-returns-v1',result.returns],
   ['soummam-sales-credit-notes-v1',result.creditNotes],
  ],undefined,{audit:{action:'customer-return.cancelled',entity:'customer-return',entityId:pendingCancel.id,reason,details:{number:pendingCancel.number,total:pendingCancel.total}}});
  if(!saved){setNotice('تعذر حفظ الإلغاء، ولم يتغير شيء. تحقق من مساحة التخزين.');setPendingCancel(null);return}
  setReturns(result.returns);setCreditNotes(result.creditNotes);
  setNotice('أُلغي الإرجاع وإشعار الدائن إلغاءً موثقًا: عاد الرصيد إلى الفاتورة وبقي السجلان ظاهرين.');
  setPendingCancel(null);
 };
 const printCredit=credit=>{const r=returns.find(x=>x.id===credit.returnId);if(!r)return;const c=customer(credit.customerId);const html='<html><head><meta charset="utf-8"><title>'+escapeHtml(credit.number)+'</title><style>body{font-family:Arial;padding:35px;color:#12242f}header{display:flex;justify-content:space-between;border-bottom:2px solid #0a2a44;padding-bottom:15px}h1{color:#0a2a44}table{width:100%;border-collapse:collapse;margin-top:25px}td,th{border:1px solid #dce8f0;padding:10px;text-align:left}th{background:#e1f0fa}.total{text-align:right;font-size:18px;font-weight:bold;margin-top:20px}.foot{margin-top:60px;display:flex;justify-content:space-between}</style></head><body><header><div><h2>SOUMMAM GESTION</h2><small>Avoir client</small></div><div><h1>AVOIR</h1><b>'+escapeHtml(credit.number)+'</b></div></header><p><b>Client :</b> '+escapeHtml(c?.name||'—')+'<br><b>Facture :</b> '+escapeHtml(credit.invoiceNumber)+'<br><b>Date :</b> '+escapeHtml(credit.date)+'<br><b>Motif :</b> '+escapeHtml(credit.reason)+'</p><table><thead><tr><th>Code</th><th>Désignation</th><th>Qté retournée</th><th>Prix unitaire</th><th>Montant</th></tr></thead><tbody>'+r.lines.map(l=>'<tr><td>'+escapeHtml(l.code)+'</td><td>'+escapeHtml(l.name)+'</td><td>'+escapeHtml(l.quantity)+'</td><td>'+escapeHtml(money(l.unitPrice))+'</td><td>'+escapeHtml(money(l.quantity*l.unitPrice))+'</td></tr>').join('')+'</tbody></table>'+(credit.refundDue>0?'<div class="total">Avoir sur facture : '+escapeHtml(money(credit.total))+'<br>À rembourser au client : '+escapeHtml(money(credit.refundDue))+'</div>':'<div class="total">Total avoir : '+escapeHtml(money(credit.total))+'</div>')+'<div class="foot"><span>Signature client</span><span>Cachet et signature</span></div><script>window.onload=()=>window.print()</script></body></html>';const w=window.open('','_blank');if(!w){setNotice('اسمح بالنوافذ المنبثقة لطباعة إشعار الدائن.');return}w.document.write(html);w.document.close();};
 return <LanguageBoundary language={language}><div className="returns-wrap">
  <div className="returns-notice"><AlertTriangle size={16}/><span>{notice}</span></div>
  <div className="billing-kpis"><div><small>عمليات الإرجاع النشطة</small><b>{returns.filter(r=>!isCancelled(r)).length}</b></div><div><small>إجمالي الإرجاعات النشطة</small><b>{money(returns.filter(r=>!isCancelled(r)).reduce((s,r)=>s+Number(r.total||0),0))}</b></div><div><small>إشعارات الدائن النشطة</small><b>{creditNotes.filter(c=>!isCancelled(c)).length}</b></div><div><small>المنتجات المعادة</small><b>{returns.filter(r=>!isCancelled(r)).reduce((s,r)=>s+r.lines.length,0)}</b></div></div>
  {canWrite&&<section className="purchase-panel"><h3><RotateCcw size={17}/> تسجيل إرجاع زبون</h3><div className="returns-form-head"><label>الفاتورة الأصلية<select value={invoiceId} onChange={e=>setInvoice(e.target.value)}><option value="">اختر فاتورة</option>{invoices.filter(i=>!isCancelled(i)).map(i=><option key={i.id} value={i.id}>{i.number} — {customer(i.customerId)?.name||'زبون'} — {money(i.total)}</option>)}</select></label><label>تاريخ الإرجاع<input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label><label>سبب الإرجاع<select value={reason} onChange={e=>setReason(e.target.value)}><option>Produit endommagé</option><option>Produit périmé</option><option>Erreur de commande</option><option>Quantité excédentaire</option><option>Autre</option></select></label></div>
  {selected&&<><div className="returns-invoice-info"><b>{selected.number}</b><span>الزبون: {customer(selected.customerId)?.name||'—'}</span><span>المتبقي بعد التحصيلات والإرجاعات السابقة: {money(invoiceBalance)}</span></div><div className="purchase-table-scroll"><table className="purchase-table returns-table"><thead><tr><th>المادة</th><th>المباع</th><th>سبق إرجاعه</th><th>الكمية الحالية</th><th>حالة المنتج</th><th>المبلغ</th></tr></thead><tbody>{lines.map((l,i)=><tr key={l.lineIndex}><td><b>{l.name}</b><small>{l.code}</small></td><td>{l.soldQty}</td><td>{l.returnedQty}</td><td><input aria-label="كمية الإرجاع" type="number" min="0" max={Math.max(0,l.soldQty-l.returnedQty)} step="0.01" value={l.quantity} onChange={e=>update(i,'quantity',e.target.value)}/></td><td><select value={l.condition} onChange={e=>update(i,'condition',e.target.value)}><option>À contrôler</option><option>Intact</option><option>Endommagé</option><option>Périmé</option></select></td><td>{money(Number(l.quantity)*l.unitPrice)}</td></tr>)}</tbody></table></div><label className="returns-notes">ملاحظات<input value={notes} onChange={e=>setNotes(e.target.value)} placeholder="تفاصيل إضافية عن الإرجاع"/></label><div className="returns-total"><b>قيمة الإرجاع: {money(amount)}{amount>invoiceBalance?' · إشعار دائن: '+money(invoiceBalance)+' · مستحق للزبون: '+money(amount-invoiceBalance):''}</b><button className="purchase-primary" onClick={save}><Save size={14}/> تسجيل الإرجاع وإنشاء Avoir</button></div></>}
  {!selected&&<EmptyState>اختر فاتورة لعرض المنتجات والكميات المتاحة للإرجاع.</EmptyState>}</section>}
  <section className="purchase-panel"><h3><FileText size={17}/> سجل الإرجاعات وإشعارات الدائن</h3>{!returns.length?<EmptyState>لا توجد إرجاعات مسجلة.</EmptyState>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>رقم الإرجاع</th><th>التاريخ</th><th>الزبون</th><th>الفاتورة</th><th>السبب</th><th>المبلغ</th><th>إشعار الدائن</th><th>الحالة / إجراء</th></tr></thead><tbody>{returns.map(r=>{const credit=creditNotes.find(c=>c.returnId===r.id);return <tr key={r.id}><td><b>{r.number}</b></td><td>{r.date}</td><td>{customer(r.customerId)?.name||'—'}</td><td>{r.invoiceNumber}</td><td>{r.reason}</td><td>{money(r.total)}</td><td>{credit?<><button className="billing-action" onClick={()=>printCredit(credit)}><FileText size={13}/>{credit.number} · طباعة</button>{credit.refundDue>0&&<small>مستحق للزبون: {money(credit.refundDue)}</small>}</>:'—'}</td><td>{isCancelled(r)?<><span className="purchase-status cancelled">Annulé</span><small>سبب الإلغاء: {r.cancellationReason}</small></>:canCancel?<button className="billing-action danger-action" onClick={()=>setPendingCancel(r)}>إلغاء موثق</button>:'—'}</td></tr>})}</tbody></table></div>}</section>
  <CancelDialog language={language} open={Boolean(pendingCancel)} title="إلغاء إرجاع زبون إلغاءً موثقًا؟" message="سيُلغى الإرجاع وإشعار الدائن معًا، ويعود الرصيد إلى الفاتورة وتصبح الكميات قابلة للإرجاع مجددًا. يبقى السجلان ظاهرين موسومين ملغيين مع السبب." confirmLabel="تأكيد إلغاء الإرجاع" cancelLabel="تراجع" reasonLabel="سبب الإلغاء (إلزامي)" reasonPlaceholder="مثال: إرجاع مسجل بالخطأ / فاتورة خاطئة" onCancel={()=>setPendingCancel(null)} onConfirm={doCancelReturn}/>
  <p className="purchase-footnote">إشعار الدائن يخفض الرصيد المستحق على الفاتورة. المنتجات المرتجعة تبقى في سجل المرتجعات ولا تضاف تلقائياً إلى المخزون؛ يجب فحصها فعلياً وتحديد صلاحيتها قبل أي إعادة إدخال للمخزون.</p>
 </div></LanguageBoundary>;
}