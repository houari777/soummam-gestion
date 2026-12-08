import {useEffect,useMemo,useState} from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import {FileText,Printer,Plus,Save,Wallet,Receipt,Truck,CheckCircle2,AlertTriangle} from 'lucide-react';
const read=(k,f)=>{try{return JSON.parse(localStorage.getItem(k))??f}catch{return f}};
const today=()=>new Date().toISOString().slice(0,10);
const money=n=>Number(n||0).toLocaleString('fr-FR',{minimumFractionDigits:2,maximumFractionDigits:2})+' DA';
export default function SalesBilling({mode='Factures',language='ar'}){
 const [orders]=useState(()=>read('soummam-sales-orders-v1',[]));
 const [customers]=useState(()=>read('soummam-sales-customers-v1',[]));
 const [invoices,setInvoices]=useState(()=>read('soummam-sales-invoices-v1',[]));
 const [payments,setPayments]=useState(()=>read('soummam-sales-payments-v1',[]));
 const [creditNotes]=useState(()=>read('soummam-sales-credit-notes-v1',[]));
 const [creditApplications,setCreditApplications]=useState(()=>read('soummam-sales-credit-applications-v1',[]));
 const [application,setApplication]=useState({creditNoteId:'',targetInvoiceId:'',amount:'',date:today(),reference:'',notes:''});
 const [ledgerCustomerId,setLedgerCustomerId]=useState('');
 const [ledgerFrom,setLedgerFrom]=useState(new Date(new Date().getFullYear(),0,1).toISOString().slice(0,10));
 const [ledgerTo,setLedgerTo]=useState(today());
 const [selected,setSelected]=useState('');
 const [pay,setPay]=useState({amount:'',date:today(),method:'Espèces',reference:'',notes:''});
 const [cashSession,setCashSession]=useState(null);
 const [cashEntries,setCashEntries]=useState([]);
 const [openingCash,setOpeningCash]=useState('0');
 const [countedCash,setCountedCash]=useState('');
 const [cashNote,setCashNote]=useState('');
 const [cashReportDate,setCashReportDate]=useState(today());
 const [cashLoading,setCashLoading]=useState(false);
 useEffect(()=>{let active=true;const api=window.soummamDesktop?.cash;if(!api)return;
  Promise.all([api.currentSession(),api.listEntries(2000)]).then(([session,entries])=>{if(!active)return;setCashSession(session);setCashEntries(Array.isArray(entries)?entries:[]);})
   .catch(error=>{if(active)setNotice('تعذر تحميل دفتر الصندوق: '+String(error.message||error));});
  return()=>{active=false}},[]);
 const openCashSession=async()=>{const api=window.soummamDesktop?.cash;if(!api){setNotice('فتح الصندوق يتطلب تطبيق المبيعات المكتبي.');return}
  const amount=Number(openingCash);if(!Number.isFinite(amount)||amount<0){setNotice('أدخل رصيد افتتاحي صحيحاً.');return}
  setCashLoading(true);try{const result=await api.openSession({requestId:globalThis.crypto?.randomUUID?.()||String(Date.now()),openingAmount:amount,actorId:'sales-operator'});setCashSession(result);setNotice(result.alreadyOpen?'هناك صندوق مفتوح بالفعل.':'تم فتح الصندوق وتسجيل الرصيد الافتتاحي.');}
  catch(error){setNotice('تعذر فتح الصندوق: '+String(error.message||error));}finally{setCashLoading(false)}};
 const closeCashSession=async()=>{const api=window.soummamDesktop?.cash,amount=Number(countedCash);if(!api||!cashSession)return;
  if(!Number.isFinite(amount)||amount<0){setNotice('أدخل النقد الفعلي عند الإغلاق.');return}
  setCashLoading(true);try{const result=await api.closeSession({countedAmount:amount,actorId:'sales-operator',note:cashNote});setCashSession(null);setCountedCash('');setCashNote('');setNotice('أُغلق الصندوق. المتوقع: '+money(result.expectedMinor/100)+' · الفعلي: '+money(result.countedMinor/100)+' · الفرق: '+money(result.differenceMinor/100));}
  catch(error){setNotice('تعذر إغلاق الصندوق: '+String(error.message||error));}finally{setCashLoading(false)}};
 const correctCashEntry=async payment=>{const api=window.soummamDesktop?.cash;if(!api)return;
  const reason=window.prompt('سبب تصحيح قيد التحصيل دون حركة نقدية (لن يُسجل ردّ أموال):');if(!reason||reason.trim().length<3)return;
  if(!window.confirm('تأكيد تصحيح القيد فقط؟ لن يتغير النقد الفعلي في الصندوق. إذا أُعيد المال فعلياً فاستعمل إجراء رد نقدي.'))return;
  try{const result=await api.correctCollection({requestId:globalThis.crypto?.randomUUID?.()||String(Date.now()),entryId:String(payment.id),reason:reason.trim()});
   setPayments(result.payments||[]);setCashEntries(result.entries||[]);setNotice('تم تصحيح قيد التحصيل دون تغيير النقد الفعلي، وحُفظ القيد الأصلي.');}
  catch(error){setNotice('تعذر تصحيح التحصيل: '+String(error.message||error));}};
 const refundCashEntry=async payment=>{const api=window.soummamDesktop?.cash;if(!api)return;
  if(payment.method!=='Espèces'){setNotice('ردّ الأموال النقدي متاح للتحصيلات النقدية فقط.');return}
  const reason=window.prompt('سبب ردّ المبلغ النقدي للزبون:');if(!reason||reason.trim().length<3)return;
  if(!window.confirm('هل تم تسليم المبلغ النقدي فعلياً إلى الزبون؟ لا تؤكد إلا بعد تسليم المال.'))return;
  try{const result=await api.reverseCollection({requestId:globalThis.crypto?.randomUUID?.()||String(Date.now()),entryId:String(payment.id),reason:reason.trim(),cashReturned:true});
   setPayments(result.payments||[]);setCashEntries(result.entries||[]);setNotice('تم تسجيل ردّ نقدي فعلي بقيد مستقل، وسيُخصم من النقد المتوقع بالصندوق.');}
  catch(error){setNotice('تعذر تسجيل ردّ المبلغ: '+String(error.message||error));}};
 const [notice,setNotice]=useState('الفواتير والتحصيلات تحفظ محلياً على حاسوب المبيعات.');
 const [search,setSearch]=useState('');
 const customer=id=>customers.find(c=>String(c.id)===String(id));
 const persist=(key,value,setter)=>{setter(value);try{localStorage.setItem(key,JSON.stringify(value));setNotice('تم حفظ العملية على هذا الحاسوب.')}catch{setNotice('تعذر حفظ البيانات محلياً.')}};
 const invoiceForOrder=id=>invoices.find(i=>i.orderId===id);
 const paidFor=invoiceId=>payments.filter(p=>p.invoiceId===invoiceId).reduce((s,p)=>s+Number(p.amount||0),0);
 const creditNotesFor=invoiceId=>creditNotes.filter(c=>String(c.invoiceId)===String(invoiceId));
 const sourceCreditOffset=credit=>{const source=invoices.find(i=>String(i.id)===String(credit.invoiceId));if(!source)return 0;let remaining=Math.max(0,Number(source.total||0)-paidFor(source.id));const ordered=[...creditNotesFor(source.id)].sort((a,b)=>String(a.createdAt||a.date||a.id).localeCompare(String(b.createdAt||b.date||b.id)));for(const note of ordered){const offset=Math.min(Number(note.total||0),remaining);if(String(note.id)===String(credit.id))return Math.max(0,offset);remaining-=offset;}return 0;};
 const creditedFor=invoiceId=>creditNotesFor(invoiceId).reduce((sum,c)=>sum+sourceCreditOffset(c),0);
 const appliedToInvoice=invoiceId=>creditApplications.filter(a=>String(a.targetInvoiceId)===String(invoiceId)).reduce((sum,a)=>sum+Number(a.amount||0),0);
 const appliedFromCredit=creditId=>creditApplications.filter(a=>String(a.creditNoteId)===String(creditId)).reduce((sum,a)=>sum+Number(a.amount||0),0);
 const availableCredit=credit=>Math.max(0,Number(credit.total||0)-sourceCreditOffset(credit)-appliedFromCredit(credit.id));
 const balance=i=>Math.max(0,Number(i.total||0)-paidFor(i.id)-creditedFor(i.id)-appliedToInvoice(i.id));
 const applyCredit=()=>{
  const credit=creditNotes.find(c=>String(c.id)===String(application.creditNoteId));
  const target=invoices.find(i=>String(i.id)===String(application.targetInvoiceId));
  const amount=Number(application.amount);
  if(!credit||!target){setNotice('اختر إشعار الدائن والفاتورة المستفيدة.');return}
  if(String(credit.customerId)!==String(target.customerId)||String(credit.invoiceId)===String(target.id)){setNotice('يجب أن تكون الفاتورة لذات الزبون وأن تكون مختلفة عن الفاتورة الأصلية.');return}
  if(String(target.date||'')<String(credit.date||'')){setNotice('لا يمكن تطبيق إشعار الدائن على فاتورة أقدم من تاريخ إصداره.');return}
  const available=availableCredit(credit),due=balance(target);
  if(!Number.isFinite(amount)||amount<=0||amount>available||amount>due){setNotice('المبلغ يتجاوز الرصيد الدائن المتاح أو دين الفاتورة. المتاح: '+money(available)+' · المستحق: '+money(due));return}
  const entry={id:globalThis.crypto?.randomUUID?.()||String(Date.now()),creditNoteId:credit.id,creditNumber:credit.number,sourceInvoiceId:credit.invoiceId,targetInvoiceId:target.id,targetInvoiceNumber:target.number,customerId:credit.customerId,amount,date:application.date,reference:application.reference,notes:application.notes,createdAt:new Date().toISOString()};
  if(creditApplications.some(a=>String(a.id)===String(entry.id))){setNotice('هذه العملية مسجلة مسبقاً.');return}
  persist('soummam-sales-credit-applications-v1',[entry,...creditApplications],setCreditApplications);
  setApplication({creditNoteId:'',targetInvoiceId:'',amount:'',date:today(),reference:'',notes:''});
 };
 const issueInvoice=order=>{
  if(invoiceForOrder(order.id)){setNotice('تم إصدار فاتورة لهذه الطلبية من قبل.');return}
  const invoice={id:Date.now(),number:'FAC-'+String(order.number),orderId:order.id,orderNumber:order.number,date:today(),customerId:order.customerId,lines:order.lines,total:Number(order.total)||0,status:'Émise',createdAt:new Date().toISOString()};
  persist('soummam-sales-invoices-v1',[invoice,...invoices],setInvoices);setSelected(String(invoice.id));
 };
 const recordPayment=async invoice=>{
  const amount=Number(pay.amount),remaining=balance(invoice);
  if(!Number.isFinite(amount)||amount<=0||amount>remaining){setNotice('أدخل مبلغاً صحيحاً لا يتجاوز الرصيد المتبقي: '+money(remaining));return}
  const api=window.soummamDesktop?.cash;if(!api){setNotice('تسجيل التحصيل يتطلب تطبيق المبيعات المكتبي ودفتر الصندوق.');return}
  try{const result=await api.recordCollection({requestId:globalThis.crypto?.randomUUID?.()||String(Date.now()),invoiceId:String(invoice.id),amount,date:pay.date,method:pay.method,reference:pay.reference,notes:pay.notes});
   setPayments(result.payments||[]);setCashEntries(result.entries||[]);setPay({amount:'',date:today(),method:'Espèces',reference:'',notes:''});
   setNotice(result.alreadyRecorded?'التحصيل مسجل مسبقاً.':'تم تسجيل التحصيل في دفتر الصندوق وقاعدة SQLite.');}
  catch(error){setNotice('رفض دفتر الصندوق التحصيل: '+String(error.message||error));}
 };
 const selectedInvoice=invoices.find(i=>String(i.id)===selected);
 const rows=mode==='Encaissements & dettes'?invoices:invoices;
 const visible=rows.filter(i=>(i.number+' '+i.orderNumber+' '+(customer(i.customerId)?.name||'')).toLowerCase().includes(search.toLowerCase()));
 const eligibleOrders=orders.filter(o=>['Préparée','Chargée'].includes(o.status));
 const outstanding=invoices.reduce((s,i)=>s+balance(i),0);
 const cashDayEntries=cashEntries.filter(entry=>String(entry.date)===cashReportDate);
 const cashDayMethods=[...new Set(cashDayEntries.map(entry=>String(entry.method||'غير محدد')))].sort().map(method=>{
  const rows=cashDayEntries.filter(entry=>String(entry.method||'غير محدد')===method);
  const collected=rows.filter(entry=>entry.type==='COLLECTION').reduce((sum,entry)=>sum+Number(entry.amount||0),0);
  const reversed=rows.filter(entry=>entry.type==='REVERSAL').reduce((sum,entry)=>sum+Number(entry.amount||0),0);
  const corrected=rows.filter(entry=>entry.type==='CORRECTION').reduce((sum,entry)=>sum+Number(entry.amount||0),0);
  return {method,collected,reversed,corrected,net:collected-reversed-corrected,count:rows.length};
 });
 const cashDayNet=cashDayEntries.reduce((sum,entry)=>sum+(entry.type==='REVERSAL'||entry.type==='CORRECTION'?-1:1)*Number(entry.amount||0),0);
 const cashDayPhysical=cashDayEntries.filter(entry=>entry.method==='Espèces').reduce((sum,entry)=>sum+(entry.type==='REVERSAL'?-1:entry.type==='COLLECTION'?1:0)*Number(entry.amount||0),0);
 const customerAccounts=customers.map(c=>{
  const customerInvoices=invoices.filter(i=>String(i.customerId)===String(c.id));
  const ids=new Set(customerInvoices.map(i=>String(i.id)));
  const total=customerInvoices.reduce((sum,i)=>sum+Number(i.total||0),0);
  const collected=payments.filter(p=>ids.has(String(p.invoiceId))).reduce((sum,p)=>sum+Number(p.amount||0),0);
  const customerCredits=creditNotes.filter(n=>String(n.customerId)===String(c.id));
  const credits=customerCredits.reduce((sum,n)=>sum+Number(n.total||0),0);
  const receivable=customerInvoices.reduce((sum,i)=>sum+balance(i),0);
  const creditBalance=customerCredits.reduce((sum,n)=>sum+availableCredit(n),0);
  return {id:c.id,name:c.name||c.company||String(c.id),total,collected,credits,receivable,creditBalance};
 }).filter(c=>c.total||c.collected||c.credits);
 const printDocument=(kind,record)=>{
  const c=customer(record.customerId);
  const title=kind==='BL'?'BON DE LIVRAISON':'FACTURE';
  const lines=record.lines||[];
  const html='<html><head><meta charset="utf-8"><title>'+title+' '+(record.number||record.deliveryNote||'')+'</title><style>body{font-family:Arial,sans-serif;color:#202b24;padding:32px}header{display:flex;justify-content:space-between;border-bottom:2px solid #315a40;padding-bottom:18px}h1{font-size:24px;color:#315a40}small{color:#66756b}.meta{margin:25px 0;line-height:1.9}table{width:100%;border-collapse:collapse;margin-top:25px}th,td{border:1px solid #dce4dc;padding:10px;text-align:left;font-size:12px}th{background:#edf3eb}.total{text-align:right;font-size:18px;font-weight:bold;margin-top:22px}.sign{display:flex;justify-content:space-between;margin-top:75px;font-size:12px}@media print{body{padding:0}}</style></head><body><header><div><h2>SOUMMAM GESTION</h2><small>Document commercial</small></div><div><h1>'+title+'</h1><b>'+(record.number||record.deliveryNote||'')+'</b></div></header><div class="meta"><b>Client :</b> '+(c?.name||'—')+'<br><b>Téléphone :</b> '+(c?.phone||'—')+'<br><b>Adresse :</b> '+(c?.address||'—')+'<br><b>Date :</b> '+(record.date||today())+'</div><table><thead><tr><th>Code</th><th>Désignation</th><th>Quantité</th>'+(kind==='BL'?'':'<th>Prix unitaire</th><th>Total</th>')+'</tr></thead><tbody>'+lines.map(l=>'<tr><td>'+l.code+'</td><td>'+l.name+'</td><td>'+l.quantity+'</td>'+(kind==='BL'?'':'<td>'+money(l.price)+'</td><td>'+money(Number(l.quantity)*Number(l.price))+'</td>')+'</tr>').join('')+'</tbody></table>'+(kind==='BL'?'':'<div class="total">Total TTC : '+money(record.total)+'</div>')+'<div class="sign"><span>Signature client</span><span>Cachet et signature</span></div></body></html>';
  const w=window.open('','_blank');if(!w){setNotice('اسمح بالنوافذ المنبثقة لطباعة الوثيقة.');return}w.document.write(html);w.document.close();w.focus();w.print();
 };
 const printBL=order=>printDocument('BL',{...order,number:order.deliveryNote||'BL-'+order.number});
 const printInvoice=invoice=>printDocument('FACTURE',invoice);
 const customerStatement=useMemo(()=>{
  if(!ledgerCustomerId)return {opening:0,rows:[],closing:0};
  const entries=[];
  invoices.filter(i=>String(i.customerId)===String(ledgerCustomerId)).forEach(i=>entries.push({id:'inv-'+i.id,date:String(i.date||''),kind:'فاتورة',reference:i.number||'',debit:Number(i.total||0),credit:0}));
  payments.filter(p=>String(p.customerId)===String(ledgerCustomerId)).forEach(p=>entries.push({id:'pay-'+p.id,date:String(p.date||''),kind:'تحصيل',reference:p.invoiceNumber||p.reference||'',debit:0,credit:Number(p.amount||0)}));
  creditNotes.filter(c=>String(c.customerId)===String(ledgerCustomerId)).forEach(c=>entries.push({id:'cr-'+c.id,date:String(c.date||''),kind:'إشعار دائن',reference:c.number||'',debit:0,credit:Number(c.total||0)}));
  creditApplications.filter(a=>String(a.customerId)===String(ledgerCustomerId)).forEach(a=>entries.push({id:'app-'+a.id,date:String(a.date||''),kind:'تطبيق رصيد دائن',reference:(a.creditNumber||'')+' ← '+(a.targetInvoiceNumber||''),debit:0,credit:0}));
  entries.sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id));
  const opening=entries.filter(e=>e.date<ledgerFrom).reduce((sum,e)=>sum+e.debit-e.credit,0);
  let running=opening;
  const rows=entries.filter(e=>e.date>=ledgerFrom&&e.date<=ledgerTo).map(e=>{running+=e.debit-e.credit;return {...e,running}});
  return {opening,rows,closing:running};
 },[ledgerCustomerId,ledgerFrom,ledgerTo,invoices,payments,creditNotes,creditApplications]);
 const printCustomerStatement=()=>{
  const person=customer(ledgerCustomerId);if(!person)return;
  const rows=customerStatement.rows.map(r=>'<tr><td>'+r.date+'</td><td>'+r.kind+'</td><td>'+r.reference+'</td><td>'+money(r.debit)+'</td><td>'+money(r.credit)+'</td><td>'+money(r.running)+'</td></tr>').join('');
  const html='<html><head><meta charset="utf-8"><title>كشف حساب الزبون</title><style>body{font:13px Arial;padding:30px;color:#203027}h1{color:#315a40}table{border-collapse:collapse;width:100%;margin-top:22px}th,td{border:1px solid #dce4dc;padding:9px;text-align:right}th{background:#edf3eb}.total{text-align:left;font-size:18px;font-weight:bold;margin-top:22px}</style></head><body><h1>SOUMMAM GESTION</h1><h2>كشف حساب الزبون</h2><p><b>'+String(person.name||person.company||'')+'</b><br>من '+ledgerFrom+' إلى '+ledgerTo+'</p><p>الرصيد السابق: '+money(customerStatement.opening)+'</p><table><thead><tr><th>التاريخ</th><th>العملية</th><th>المرجع</th><th>مدين</th><th>دائن</th><th>الرصيد</th></tr></thead><tbody>'+rows+'</tbody></table><div class="total">الرصيد النهائي: '+money(customerStatement.closing)+'</div><script>window.onload=()=>window.print()</script></body></html>';
  const w=window.open('','_blank');if(!w){setNotice('اسمح بالنوافذ المنبثقة لطباعة كشف الحساب.');return}w.document.write(html);w.document.close();
 };
 return <LanguageBoundary language={language}><div className="billing-wrap">
  <div className="billing-notice"><AlertTriangle size={16}/><span>{notice}</span></div>
  <div className="billing-kpis"><div><small>عدد الفواتير</small><b>{invoices.length}</b></div><div><small>إجمالي الفواتير</small><b>{money(invoices.reduce((s,i)=>s+Number(i.total||0),0))}</b></div><div><small>المبالغ المحصلة</small><b>{money(payments.reduce((s,p)=>s+Number(p.amount||0),0))}</b></div><div><small>إجمالي إشعارات الدائن</small><b>{money(creditNotes.reduce((s,c)=>s+Number(c.total||0),0))}</b></div><div><small>الديون المتبقية</small><b className={outstanding?'billing-warn':''}>{money(outstanding)}</b></div></div>
  {mode==='Livraisons & BL'?<section className="purchase-panel"><h3><Truck size={17}/> سندات التسليم</h3><p className="billing-help">يمكن طباعة سند التسليم للطلبيات المحمّلة أو المحضّرة. تأكد من الكميات الفعلية قبل التوقيع.</p>{!eligibleOrders.length?<p className="purchase-empty">لا توجد طلبيات محضّرة أو محمّلة.</p>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>الطلبية / BL</th><th>التاريخ</th><th>الزبون</th><th>المواد</th><th>الحالة</th><th>طباعة</th></tr></thead><tbody>{eligibleOrders.map(o=><tr key={o.id}><td><b>{o.deliveryNote||'BL-'+o.number}</b><small>{o.number}</small></td><td>{o.date}</td><td>{customer(o.customerId)?.name||'—'}</td><td>{o.lines.length}</td><td>{o.status}</td><td><button className="billing-action" onClick={()=>printBL(o)}><Printer size={14}/> طباعة BL</button></td></tr>)}</tbody></table></div>}</section>:null}
  {mode==='Factures'?<section className="purchase-panel"><div className="purchase-list-head"><h3><Receipt size={17}/> إصدار الفواتير</h3><input className="billing-search" placeholder="بحث برقم الفاتورة أو الزبون" value={search} onChange={e=>setSearch(e.target.value)}/></div><div className="billing-eligible"><b>طلبيات جاهزة للفوترة</b>{eligibleOrders.filter(o=>!invoiceForOrder(o.id)).length===0?<p className="purchase-empty">لا توجد طلبيات جديدة للفوترة.</p>:eligibleOrders.filter(o=>!invoiceForOrder(o.id)).map(o=><div className="billing-order" key={o.id}><div><b>{o.number}</b><small>{customer(o.customerId)?.name||'—'} · {o.lines.length} مواد</small></div><strong>{money(o.total)}</strong><button className="purchase-primary" onClick={()=>issueInvoice(o)}><Plus size={14}/> إصدار فاتورة</button></div>)}</div></section>:null}
  {mode!=='Livraisons & BL'?<section className="purchase-panel"><div className="purchase-list-head"><h3><FileText size={17}/> {mode==='Encaissements & dettes'?'الفواتير والديون':'سجل الفواتير'}</h3><input className="billing-search" placeholder="بحث..." value={search} onChange={e=>setSearch(e.target.value)}/></div>{!visible.length?<p className="purchase-empty">لا توجد فواتير مسجلة.</p>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>الفاتورة</th><th>التاريخ</th><th>الزبون</th><th>الإجمالي</th><th>المحصّل</th><th>إشعارات الدائن</th><th>المتبقي</th><th>الحالة</th><th>إجراء</th></tr></thead><tbody>{visible.map(i=><tr key={i.id}><td><b>{i.number}</b><small>{i.orderNumber}</small></td><td>{i.date}</td><td>{customer(i.customerId)?.name||'—'}</td><td>{money(i.total)}</td><td>{money(paidFor(i.id))}</td><td>{money(creditedFor(i.id))}</td><td><b>{money(balance(i))}</b></td><td><span className={'purchase-status '+(balance(i)===0?'done':paidFor(i.id)>0?'checked':'pending')}>{balance(i)===0?(creditedFor(i.id)>0?'Soldée par avoir':'Payée'):paidFor(i.id)>0?'Partielle':'Impayée'}</span></td><td><div className="billing-actions"><button className="billing-action" onClick={()=>printInvoice(i)}><Printer size={13}/> طباعة</button>{balance(i)>0&&<button className="billing-action" onClick={()=>setSelected(String(i.id))}><Wallet size={13}/> تحصيل</button>}</div></td></tr>)}</tbody></table></div>}</section>:null}
  {selectedInvoice&&mode!=='Livraisons & BL'?<section className="purchase-panel"><h3><Wallet size={17}/> تسجيل تحصيل — {selectedInvoice.number}</h3><p className="billing-help">الرصيد الحالي: <b>{money(balance(selectedInvoice))}</b></p><div className="billing-pay-form"><label>المبلغ<input type="number" min="0.01" max={balance(selectedInvoice)} step="0.01" value={pay.amount} onChange={e=>setPay({...pay,amount:e.target.value})}/></label><label>التاريخ<input type="date" value={pay.date} onChange={e=>setPay({...pay,date:e.target.value})}/></label><label>طريقة الدفع<select value={pay.method} onChange={e=>setPay({...pay,method:e.target.value})}><option>Espèces</option><option>Virement</option><option>Chèque</option><option>Versement CCP</option><option>Autre</option></select></label><label>مرجع الدفع<input value={pay.reference} onChange={e=>setPay({...pay,reference:e.target.value})} placeholder="رقم الشيك أو التحويل"/></label><button className="purchase-primary" onClick={()=>recordPayment(selectedInvoice)}><Save size={14}/> حفظ التحصيل</button></div></section>:null}
  {mode==='Encaissements & dettes'?<section className="purchase-panel"><h3><Wallet size={17}/> الصندوق اليومي</h3>
   {!cashSession?<div className="billing-pay-form"><label>الرصيد الافتتاحي<input type="number" min="0" step="0.01" value={openingCash} onChange={e=>setOpeningCash(e.target.value)}/></label><button className="purchase-primary" disabled={cashLoading} onClick={openCashSession}><Wallet size={14}/> فتح الصندوق</button></div>:
   <><p className="billing-help">الصندوق مفتوح منذ {new Date(cashSession.openedAt).toLocaleString('fr-FR')} · الرصيد الافتتاحي: <b>{money(cashSession.openingMinor/100)}</b>. التحصيلات النقدية فقط تدخل في النقد المتوقع؛ التحويلات والشيكات تبقى وسائل دفع غير نقدية.</p>
   <div className="billing-pay-form"><label>النقد الفعلي عند الإغلاق<input type="number" min="0" step="0.01" value={countedCash} onChange={e=>setCountedCash(e.target.value)}/></label><label>ملاحظة الإغلاق<input value={cashNote} onChange={e=>setCashNote(e.target.value)}/></label><button className="billing-action" disabled={cashLoading||countedCash===''} onClick={closeCashSession}>إغلاق الصندوق وحساب الفرق</button></div></>}
   <p className="billing-help">عدد قيود الصندوق: {cashEntries.length} · تُحفظ القيود في SQLite على جهاز المبيعات وتُرسل نسخة متابعة إلى الإدارة.</p>
   <div className="purchase-list-head"><h4>تقرير التحصيل اليومي</h4><label>تاريخ التقرير <input type="date" value={cashReportDate} onChange={e=>setCashReportDate(e.target.value)}/></label></div>
   <div className="billing-kpis"><div><small>إجمالي التحصيلات</small><b>{money(cashDayEntries.filter(e=>e.type==='COLLECTION').reduce((s,e)=>s+Number(e.amount||0),0))}</b></div><div><small>إجمالي القيود العكسية</small><b>{money(cashDayEntries.filter(e=>e.type==='REVERSAL').reduce((s,e)=>s+Number(e.amount||0),0))}</b></div><div><small>صافي حركة الدفع</small><b>{money(cashDayNet)}</b></div><div><small>صافي النقد بالصندوق</small><b>{money(cashDayPhysical)}</b></div></div>
   {!cashDayMethods.length?<p className="purchase-empty">لا توجد تحصيلات في التاريخ المحدد.</p>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>وسيلة الدفع</th><th>عدد القيود</th><th>التحصيلات</th><th>رد نقدي</th><th>تصحيح قيد</th><th>الصافي المحاسبي</th></tr></thead><tbody>{cashDayMethods.map(row=><tr key={row.method}><td>{row.method}</td><td>{row.count}</td><td>{money(row.collected)}</td><td>{money(row.reversed)}</td><td>{money(row.corrected)}</td><td><b>{money(row.net)}</b></td></tr>)}</tbody></table></div>}
   {!cashEntries.length?<p className="purchase-empty">لا توجد حركات صندوق بعد.</p>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>التاريخ</th><th>النوع</th><th>الفاتورة</th><th>طريقة الدفع</th><th>المبلغ</th><th>المرجع</th></tr></thead><tbody>{cashEntries.map(entry=><tr key={entry.id}><td>{entry.date}</td><td>{entry.type==='COLLECTION'?'تحصيل':entry.type==='REVERSAL'?'رد نقدي':'تصحيح قيد'}</td><td>{entry.invoiceNumber}</td><td>{entry.method}</td><td><b>{entry.type==='COLLECTION'?'+':'−'}{money(entry.amount)}</b></td><td>{entry.reference||entry.reversesEntryId||'—'}</td></tr>)}</tbody></table></div>}
  </section>:null}
  {mode==='Encaissements & dettes'?<section className="purchase-panel"><h3><Wallet size={17}/> حسابات الزبائن والأرصدة</h3><p className="billing-help">الرصيد الصافي = الفواتير − التحصيلات − إشعارات الدائن. الرصيد الدائن يعني أن للزبون مبلغاً أو إشعاراً لم يُستهلك بعد.</p>{!customerAccounts.length?<p className="purchase-empty">لا توجد حسابات زبائن.</p>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>الزبون</th><th>الفواتير</th><th>التحصيلات</th><th>إشعارات الدائن</th><th>عليه للمؤسسة</th><th>له لدى المؤسسة</th></tr></thead><tbody>{customerAccounts.map(c=><tr key={c.id}><td><b>{c.name}</b></td><td>{money(c.total)}</td><td>{money(c.collected)}</td><td>{money(c.credits)}</td><td><b>{money(c.receivable)}</b></td><td>{money(c.creditBalance)}</td></tr>)}</tbody></table></div>}</section>:null}
  {mode==='Encaissements & dettes'?<section className="purchase-panel"><div className="purchase-list-head"><h3><FileText size={17}/> كشف حساب تفصيلي للزبون</h3><button className="billing-action" disabled={!ledgerCustomerId} onClick={printCustomerStatement}><Printer size={14}/> طباعة / PDF</button></div><div className="billing-pay-form"><label>الزبون<select value={ledgerCustomerId} onChange={e=>setLedgerCustomerId(e.target.value)}><option value="">اختر زبوناً</option>{customers.map(c=><option key={c.id} value={c.id}>{c.name||c.company||c.id}</option>)}</select></label><label>من تاريخ<input type="date" value={ledgerFrom} onChange={e=>setLedgerFrom(e.target.value)}/></label><label>إلى تاريخ<input type="date" min={ledgerFrom} value={ledgerTo} onChange={e=>setLedgerTo(e.target.value)}/></label></div>{ledgerCustomerId?<><p className="billing-help">الرصيد السابق: <b>{money(customerStatement.opening)}</b> · الرصيد النهائي: <b>{money(customerStatement.closing)}</b></p>{!customerStatement.rows.length?<p className="purchase-empty">لا توجد حركات خلال الفترة المحددة.</p>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>التاريخ</th><th>العملية</th><th>المرجع</th><th>مدين</th><th>دائن</th><th>الرصيد</th></tr></thead><tbody>{customerStatement.rows.map(r=><tr key={r.id}><td>{r.date}</td><td>{r.kind}</td><td>{r.reference}</td><td>{money(r.debit)}</td><td>{money(r.credit)}</td><td><b>{money(r.running)}</b></td></tr>)}</tbody></table></div>}</>:<p className="purchase-empty">اختر زبوناً لعرض كشف حسابه.</p>}</section>:null}
  {mode==='Encaissements & dettes'?<section className="purchase-panel"><h3><Receipt size={17}/> تسوية الأرصدة الدائنة</h3><p className="billing-help">استخدم الجزء غير المستهلك من إشعار الدائن لتخفيض فاتورة لاحقة للزبون نفسه. هذه تسوية محاسبية وليست تحصيلاً نقدياً ولا تنشئ حركة صندوق.</p><div className="billing-pay-form"><label>إشعار الدائن<select value={application.creditNoteId} onChange={e=>setApplication({...application,creditNoteId:e.target.value,amount:''})}><option value="">اختر إشعاراً</option>{creditNotes.filter(c=>availableCredit(c)>0).map(c=><option key={c.id} value={c.id}>{c.number} · {customer(c.customerId)?.name||'زبون'} · متاح {money(availableCredit(c))}</option>)}</select></label><label>الفاتورة المستفيدة<select value={application.targetInvoiceId} onChange={e=>setApplication({...application,targetInvoiceId:e.target.value})}><option value="">اختر فاتورة</option>{invoices.filter(i=>String(i.id)!==String(creditNotes.find(c=>String(c.id)===String(application.creditNoteId))?.invoiceId)&&String(i.customerId)===String(creditNotes.find(c=>String(c.id)===String(application.creditNoteId))?.customerId)&&String(i.date||'')>=String(creditNotes.find(c=>String(c.id)===String(application.creditNoteId))?.date||'')&&balance(i)>0).map(i=><option key={i.id} value={i.id}>{i.number} · مستحق {money(balance(i))}</option>)}</select></label><label>مبلغ التسوية<input type="number" min="0.01" step="0.01" value={application.amount} onChange={e=>setApplication({...application,amount:e.target.value})}/></label><label>التاريخ<input type="date" value={application.date} onChange={e=>setApplication({...application,date:e.target.value})}/></label><label>المرجع<input value={application.reference} onChange={e=>setApplication({...application,reference:e.target.value})} placeholder="مرجع داخلي اختياري"/></label><label>ملاحظات<input value={application.notes} onChange={e=>setApplication({...application,notes:e.target.value})}/></label><button className="purchase-primary" onClick={applyCredit}><Save size={14}/> اعتماد التسوية</button></div></section>:null}
  {mode==='Encaissements & dettes'?<section className="purchase-panel"><h3><Receipt size={17}/> سجل تسويات إشعارات الدائن</h3>{!creditApplications.length?<p className="purchase-empty">لا توجد تسويات.</p>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>التاريخ</th><th>الزبون</th><th>إشعار الدائن</th><th>الفاتورة المستفيدة</th><th>المبلغ</th><th>المرجع</th></tr></thead><tbody>{creditApplications.map(a=><tr key={a.id}><td>{a.date}</td><td>{customer(a.customerId)?.name||'—'}</td><td>{a.creditNumber}</td><td>{a.targetInvoiceNumber}</td><td><b>{money(a.amount)}</b></td><td>{a.reference||'—'}</td></tr>)}</tbody></table></div>}</section>:null}
  {mode==='Encaissements & dettes'?<section className="purchase-panel"><h3><Wallet size={17}/> سجل التحصيلات</h3>{!payments.length?<p className="purchase-empty">لا توجد تحصيلات.</p>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>التاريخ</th><th>الزبون</th><th>الفاتورة</th><th>المبلغ</th><th>الطريقة</th><th>المرجع</th><th>إجراء</th></tr></thead><tbody>{payments.map(p=><tr key={p.id}><td>{p.date}</td><td>{customer(p.customerId)?.name||'—'}</td><td>{p.invoiceNumber}</td><td><b>{money(p.amount)}</b></td><td>{p.method}</td><td>{p.reference||'—'}</td><td>{cashEntries.some(e=>String(e.id)===String(p.id)&&e.type==='COLLECTION')?<div className="billing-actions"><button className="billing-action" onClick={()=>correctCashEntry(p)}>تصحيح قيد</button>{p.method==='Espèces'?<button className="billing-action" onClick={()=>refundCashEntry(p)}>رد نقدي فعلي</button>:null}</div>:<span className="billing-help">قديم / تمت تسويته</span>}</td></tr>)}</tbody></table></div>}</section>:null}
  <div className="purchase-footnote">الفواتير والتحصيلات لا تغيّر المخزون تلقائياً. يجب إصدار الفاتورة بعد مراجعة الطلبية، وحفظ سندات الدفع الأصلية، والتحقق من البيانات القانونية والضريبية قبل اعتماد المستندات رسمياً.</div>
 </div></LanguageBoundary>;
}