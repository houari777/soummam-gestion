import {useState} from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import {readKey,writeKeys,isCorrupted,localDay} from './storage.js';
import {RotateCcw,Save,FileText,AlertTriangle} from 'lucide-react';

const money=n=>Number(n||0).toLocaleString('fr-FR',{minimumFractionDigits:2,maximumFractionDigits:2})+' DA';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const RETURNS_KEY='soummam-sales-returns-v1';
const CREDITS_KEY='soummam-sales-credit-notes-v1';

export default function SalesReturns({language='ar'}){
 const [invoices]=useState(()=>readKey('soummam-sales-invoices-v1',[]));
 const [customers]=useState(()=>readKey('soummam-sales-customers-v1',[]));
 const [payments]=useState(()=>readKey('soummam-sales-payments-v1',[]));
 const [returns,setReturns]=useState(()=>readKey(RETURNS_KEY,[]));
 const [creditNotes,setCreditNotes]=useState(()=>readKey(CREDITS_KEY,[]));
 const [invoiceId,setInvoiceId]=useState('');
 const [reason,setReason]=useState('Produit endommagé');
 const [date,setDate]=useState(localDay());
 const [notes,setNotes]=useState('');
 const [lines,setLines]=useState([]);
 const [notice,setNotice]=useState('كل عملية إرجاع مرتبطة بفاتورة. المنتجات المرتجعة لا تعود تلقائياً إلى المخزون.');

 const customer=id=>customers.find(c=>String(c.id)===String(id));
 const selected=invoices.find(i=>String(i.id)===invoiceId);
 const alreadyReturned=(invId,lineIndex)=>returns.filter(r=>String(r.invoiceId)===String(invId)).reduce((sum,r)=>sum+(r.lines||[]).filter(l=>l.lineIndex===lineIndex).reduce((n,l)=>n+Number(l.quantity||0),0),0);
 const setInvoice=id=>{
  setInvoiceId(id);
  const inv=invoices.find(i=>String(i.id)===id);
  setLines((inv?.lines||[]).map((l,index)=>({lineIndex:index,code:l.code,name:l.name,unitPrice:Number(l.price)||0,soldQty:Number(l.quantity)||0,returnedQty:inv?alreadyReturned(inv.id,index):0,quantity:'0',condition:'À contrôler'})));
 };
 const update=(index,key,value)=>setLines(old=>old.map((l,i)=>i===index?{...l,[key]:value}:l));
 const amount=lines.reduce((s,l)=>s+Number(l.quantity||0)*l.unitPrice,0);
 const paid=selected?payments.filter(p=>String(p.invoiceId)===String(selected.id)).reduce((s,p)=>s+Number(p.amount||0),0):0;
 const previousCredits=selected?creditNotes.filter(c=>String(c.invoiceId)===String(selected.id)).reduce((s,c)=>s+Number(c.total||0),0):0;
 const invoiceBalance=selected?Math.max(0,Number(selected.total||0)-paid-previousCredits):0;
 const overpaid=selected?Math.max(0,paid+previousCredits-Number(selected.total||0)):0;

 const save=()=>{
  if(!selected){setNotice('اختر الفاتورة الأصلية أولاً.');return}
  if(isCorrupted(RETURNS_KEY)||isCorrupted(CREDITS_KEY)){setNotice('بيانات الإرجاعات تالفة على هذا الجهاز. لم يتم حفظ شيء. راجع الدعم التقني.');return}
  const valid=lines.filter(l=>Number(l.quantity)>0);
  if(!valid.length){setNotice('حدد كمية واحدة على الأقل للإرجاع.');return}
  if(valid.some(l=>Number(l.quantity)>Number(l.soldQty)-Number(l.returnedQty))){setNotice('كمية الإرجاع تتجاوز الكمية المباعة المتبقية لأحد المنتجات.');return}
  if(amount<=0){setNotice('قيمة الإرجاع غير صحيحة.');return}

  const id=Date.now(),number='RET-'+String(id).slice(-8),creditNumber='AV-'+String(id).slice(-8);
  const ret={id,number,date,invoiceId:selected.id,invoiceNumber:selected.number,customerId:selected.customerId,reason,notes,lines:valid.map(l=>({...l,quantity:Number(l.quantity)})),total:amount,createdAt:new Date().toISOString(),status:'Enregistré'};
  const credit={id:id+1,number:creditNumber,returnId:id,invoiceId:selected.id,invoiceNumber:selected.number,customerId:selected.customerId,date,total:amount,reason,createdAt:new Date().toISOString()};
  const nextReturns=[ret,...returns],nextCredits=[credit,...creditNotes];

  // Return and credit note are saved together; if one fails, neither is kept.
  if(!writeKeys([[RETURNS_KEY,nextReturns],[CREDITS_KEY,nextCredits]])){
   setNotice('تعذر حفظ الإرجاع وإشعار الدائن معاً. لم يتم تغيير شيء. تحقق من مساحة التخزين.');return;
  }
  setReturns(nextReturns);setCreditNotes(nextCredits);
  setLines((selected.lines||[]).map((l,index)=>({lineIndex:index,code:l.code,name:l.name,unitPrice:Number(l.price)||0,soldQty:Number(l.quantity)||0,returnedQty:alreadyReturned(selected.id,index)+Number(valid.find(x=>x.lineIndex===index)?.quantity||0),quantity:'0',condition:'À contrôler'})));
  const refundNote=amount>invoiceBalance?' المبلغ يتجاوز الرصيد المستحق؛ يلزم ردّ الفرق للزبون يدوياً.':'';
  setNotice('تم تسجيل الإرجاع وإنشاء إشعار دائن '+creditNumber+' بقيمة '+money(amount)+'.'+refundNote);
  setNotes('');
 };

 const printCredit=credit=>{
  const r=returns.find(x=>x.id===credit.returnId);if(!r)return;
  const c=customer(credit.customerId);
  const rows=r.lines.map(l=>'<tr><td>'+esc(l.code)+'</td><td>'+esc(l.name)+'</td><td>'+esc(l.quantity)+'</td><td>'+money(l.unitPrice)+'</td><td>'+money(l.quantity*l.unitPrice)+'</td></tr>').join('');
  const html='<html><head><meta charset="utf-8"><title>'+esc(credit.number)+'</title><style>body{font-family:Arial;padding:35px;color:#25372b}header{display:flex;justify-content:space-between;border-bottom:2px solid #365c42;padding-bottom:15px}h1{color:#365c42}table{width:100%;border-collapse:collapse;margin-top:25px}td,th{border:1px solid #ddd;padding:10px;text-align:left}th{background:#eef3eb}.total{text-align:right;font-size:18px;font-weight:bold;margin-top:20px}.foot{margin-top:60px;display:flex;justify-content:space-between}</style></head><body><header><div><h2>SOUMMAM GESTION</h2><small>Avoir client</small></div><div><h1>AVOIR</h1><b>'+esc(credit.number)+'</b></div></header><p><b>Client :</b> '+esc(c?.name||'—')+'<br><b>Facture :</b> '+esc(credit.invoiceNumber)+'<br><b>Date :</b> '+esc(credit.date)+'<br><b>Motif :</b> '+esc(credit.reason)+'</p><table><thead><tr><th>Code</th><th>Désignation</th><th>Qté retournée</th><th>Prix unitaire</th><th>Montant</th></tr></thead><tbody>'+rows+'</tbody></table><div class="total">Total avoir : '+money(credit.total)+'</div><div class="foot"><span>Signature client</span><span>Cachet et signature</span></div><script>window.onload=()=>window.print()</script></body></html>';
  const w=window.open('','_blank');if(!w){setNotice('اسمح بالنوافذ المنبثقة لطباعة إشعار الدائن.');return}
  w.document.write(html);w.document.close();
 };

 return <LanguageBoundary language={language}><div className="returns-wrap">
  <div className="returns-notice"><AlertTriangle size={16}/><span>{notice}</span></div>
  <div className="billing-kpis"><div><small>عمليات الإرجاع</small><b>{returns.length}</b></div><div><small>إجمالي الإرجاعات</small><b>{money(returns.reduce((s,r)=>s+Number(r.total||0),0))}</b></div><div><small>إشعارات الدائن</small><b>{creditNotes.length}</b></div><div><small>المنتجات المعادة</small><b>{returns.reduce((s,r)=>s+r.lines.length,0)}</b></div></div>
  <section className="purchase-panel"><h3><RotateCcw size={17}/> تسجيل إرجاع زبون</h3><div className="returns-form-head"><label>الفاتورة الأصلية<select value={invoiceId} onChange={e=>setInvoice(e.target.value)}><option value="">اختر فاتورة</option>{invoices.map(i=><option key={i.id} value={i.id}>{i.number} — {customer(i.customerId)?.name||'زبون'} — {money(i.total)}</option>)}</select></label><label>تاريخ الإرجاع<input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label><label>سبب الإرجاع<select value={reason} onChange={e=>setReason(e.target.value)}><option>Produit endommagé</option><option>Produit périmé</option><option>Erreur de commande</option><option>Quantité excédentaire</option><option>Autre</option></select></label></div>
  {selected&&<><div className="returns-invoice-info"><b>{selected.number}</b><span>الزبون: {customer(selected.customerId)?.name||'—'}</span><span>المتبقي بعد التحصيلات والإرجاعات السابقة: {money(invoiceBalance)}</span>{overpaid>0&&<span>مدفوع زائداً: {money(overpaid)}</span>}</div><div className="purchase-table-scroll"><table className="purchase-table returns-table"><thead><tr><th>المادة</th><th>المباع</th><th>سبق إرجاعه</th><th>الكمية الحالية</th><th>حالة المنتج</th><th>المبلغ</th></tr></thead><tbody>{lines.map((l,i)=><tr key={l.lineIndex}><td><b>{l.name}</b><small>{l.code}</small></td><td>{l.soldQty}</td><td>{l.returnedQty}</td><td><input aria-label="كمية الإرجاع" type="number" min="0" max={Math.max(0,l.soldQty-l.returnedQty)} step="0.01" value={l.quantity} onChange={e=>update(i,'quantity',e.target.value)}/></td><td><select value={l.condition} onChange={e=>update(i,'condition',e.target.value)}><option>À contrôler</option><option>Intact</option><option>Endommagé</option><option>Périmé</option></select></td><td>{money(Number(l.quantity)*l.unitPrice)}</td></tr>)}</tbody></table></div><label className="returns-notes">ملاحظات<input value={notes} onChange={e=>setNotes(e.target.value)} placeholder="تفاصيل إضافية عن الإرجاع"/></label><div className="returns-total"><b>قيمة الإرجاع: {money(amount)}</b><button className="purchase-primary" onClick={save}><Save size={14}/> تسجيل الإرجاع وإنشاء Avoir</button></div></>}
  {!selected&&<p className="purchase-empty">اختر فاتورة لعرض المنتجات والكميات المتاحة للإرجاع.</p>}</section>
  <section className="purchase-panel"><h3><FileText size={17}/> سجل الإرجاعات وإشعارات الدائن</h3>{!returns.length?<p className="purchase-empty">لا توجد إرجاعات مسجلة.</p>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>رقم الإرجاع</th><th>التاريخ</th><th>الزبون</th><th>الفاتورة</th><th>السبب</th><th>المبلغ</th><th>إشعار الدائن</th></tr></thead><tbody>{returns.map(r=>{const credit=creditNotes.find(c=>c.returnId===r.id);return <tr key={r.id}><td><b>{r.number}</b></td><td>{r.date}</td><td>{customer(r.customerId)?.name||'—'}</td><td>{r.invoiceNumber}</td><td>{r.reason}</td><td>{money(r.total)}</td><td>{credit?<button className="billing-action" onClick={()=>printCredit(credit)}><FileText size={13}/>{credit.number} · طباعة</button>:'—'}</td></tr>})}</tbody></table></div>}</section>
  <p className="purchase-footnote">إشعار الدائن يخفض الرصيد المستحق على الفاتورة. المنتجات المرتجعة تبقى في سجل المرتجعات ولا تضاف تلقائياً إلى المخزون؛ يجب فحصها فعلياً وتحديد صلاحيتها قبل أي إعادة إدخال للمخزون.</p>
 </div></LanguageBoundary>;
}
