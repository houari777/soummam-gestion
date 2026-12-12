import {useMemo,useState} from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import {FileText,Printer,Plus,Save,Wallet,Receipt,Truck,CheckCircle2,AlertTriangle} from 'lucide-react';
import {escapeHtml,invoiceBalance} from './lib/phase1.js';
import {readData as read, readObject, writeData} from './lib/data.js';
import {computeInvoiceTax,validateInvoiceSettings,validateDocumentDate,DEFAULT_INVOICE_SETTINGS} from './lib/phase2.js';
import { CancelDialog, ConfirmDialog, EmptyState } from './components/ui.jsx';
import {can} from './lib/access.js';
import {cancelInvoice,cancelPayment,isCancelled} from './lib/phase3.js';
import {recordAudit} from './lib/data.js';
import { formatMoney, todayAlgiers, newId } from './lib/phase5.js';
import { nextDocumentNumber, validatePayment } from './lib/sales.js';
const today = todayAlgiers;
const money = formatMoney;
export default function SalesBilling({mode='Factures',language='ar',actor}){
 const canWrite=can(actor?.role,'sales.write');
 const canCancel=can(actor?.role,'sales.cancel');
 const isOwner=actor?.role==='owner';
 const [orders]=useState(()=>read('soummam-sales-orders-v1',[]));
 const [customers]=useState(()=>read('soummam-sales-customers-v1',[]));
 const [invoices,setInvoices]=useState(()=>read('soummam-sales-invoices-v1',[]));
 const [payments,setPayments]=useState(()=>read('soummam-sales-payments-v1',[]));
 const [creditNotes]=useState(()=>read('soummam-sales-credit-notes-v1',[]));
 const [routes]=useState(()=>read('soummam-delivery-routes-v1',[]));
 const [invoiceSettings,setInvoiceSettings]=useState(()=>({...DEFAULT_INVOICE_SETTINGS,...readObject('soummam-invoice-settings-v1',{})}));
 const [settingsForm,setSettingsForm]=useState(()=>({...DEFAULT_INVOICE_SETTINGS,...readObject('soummam-invoice-settings-v1',{})}));
 const [pendingOrder,setPendingOrder]=useState(null);
 const [pendingCancel,setPendingCancel]=useState(null);
 const [selected,setSelected]=useState('');
 const [pay,setPay]=useState({amount:'',date:today(),method:'Espèces',reference:'',notes:''});
 const [discount,setDiscount]=useState('0');
 const [notice,setNotice]=useState('الفواتير والتحصيلات تحفظ محلياً على حاسوب المبيعات.');
 const [search,setSearch]=useState('');
 const customer=id=>customers.find(c=>String(c.id)===String(id));
 const persist=(key,value,setter,audit)=>{
  if(!writeData(key,value,undefined,audit?{audit}:{})){setNotice('تعذر حفظ البيانات محلياً، ولم تُسجَّل العملية. تحقق من مساحة التخزين ثم أعد المحاولة.');return false}
  setter(value);setNotice('تم حفظ العملية على هذا الحاسوب.');return true;
 };
 const invoiceForOrder=id=>invoices.find(i=>i.orderId===id&&!isCancelled(i));
 const paidFor=invoiceId=>payments.filter(p=>p.invoiceId===invoiceId&&!isCancelled(p)).reduce((s,p)=>s+Number(p.amount||0),0);
 const balance=i=>invoiceBalance(i,payments,creditNotes);
 const orderDelivered=order=>routes.some(r=>(r.stops||[]).some(stop=>String(stop.orderId)===String(order.id)&&['Livré','Partiel'].includes(stop.status)));
 const issueInvoice=(order,confirmedBeforeDelivery=false)=>{
  if(invoiceForOrder(order.id)){setNotice('تم إصدار فاتورة لهذه الطلبية من قبل.');return}
  if(!(Number(order.total)>0)||(order.lines||[]).some(l=>!(Number(l.quantity)>0)||!(Number(l.price)>0))){setNotice('لا يمكن إصدار فاتورة بمجموع أو أسعار غير صحيحة. راجع الطلبية.');return}
  const delivered=orderDelivered(order);
  if(!delivered&&!confirmedBeforeDelivery){setPendingOrder(order);return}
  const discountAmount=Math.min(Number(order.total)||0,Math.max(0,Number(discount)||0));const tax=computeInvoiceTax((Number(order.total)||0)-discountAmount,invoiceSettings);
  const invoice={id:newId(),number:nextDocumentNumber(invoices,'FAC',today()),orderId:order.id,orderNumber:order.number,date:today(),customerId:order.customerId,lines:order.lines,total:tax.total,tax:{...tax,seller:{name:invoiceSettings.sellerName,address:invoiceSettings.sellerAddress,nif:invoiceSettings.sellerNif,nis:invoiceSettings.sellerNis,rc:invoiceSettings.sellerRc,ai:invoiceSettings.sellerAi}},issuedBeforeDelivery:!delivered,status:'approved',approvedAt:new Date().toISOString(),discount:discountAmount,createdAt:new Date().toISOString(),createdBy:actor?.username};
  if(persist('soummam-sales-invoices-v1',[invoice,...invoices],setInvoices,{action:'invoice.created',entity:'sales-invoice',entityId:invoice.id,details:{number:invoice.number,total:invoice.total,issuedBeforeDelivery:invoice.issuedBeforeDelivery}})){setSelected(String(invoice.id));setPendingOrder(null);if(!delivered)setNotice('صدرت الفاتورة قبل التسليم بناءً على تأكيدك الصريح، ووُثّق ذلك في الفاتورة.');}
 };
 const saveInvoiceSettings=()=>{
  const next={...settingsForm,tvaRate:Number(settingsForm.tvaRate)||0,timbreRate:Number(settingsForm.timbreRate)||0,pricesIncludeTax:Boolean(settingsForm.pricesIncludeTax)};
  if(validateInvoiceSettings(next).length){setNotice('نسب TVA والطابع يجب أن تكون بين 0 و100.');return}
  if(!writeData('soummam-invoice-settings-v1',next,undefined,{audit:{action:'settings.fiscal-changed',entity:'invoice-settings',details:{tvaRate:next.tvaRate,timbreRate:next.timbreRate}}})){setNotice('تعذر حفظ إعدادات الفاتورة.');return}
  setInvoiceSettings(next);setSettingsForm(next);
  setNotice('حُفظت إعدادات الفاتورة. النسب والبيانات الجبائية مسؤولية المستخدم/المحاسب، وتُطبق على الفواتير الجديدة فقط.');
 };
 const recordPayment=invoice=>{
  const amount=Number(pay.amount),remaining=balance(invoice);
  if(!Number.isFinite(amount)||amount<=0||amount>remaining){setNotice('أدخل مبلغاً صحيحاً لا يتجاوز الرصيد المتبقي: '+money(remaining));return}
  if(validateDocumentDate(pay.date,{today:today()})||pay.date<invoice.date){setNotice('تاريخ التحصيل يجب أن يكون بعد تاريخ الفاتورة ولا يكون في المستقبل.');return}
  if(pay.method!=='Espèces'&&!pay.reference.trim()){setNotice('أدخل مرجع الدفع (رقم الشيك أو التحويل) لهذه الطريقة.');return}
  const duplicateErrors=validatePayment({payment:{invoiceId:invoice.id,amount,date:pay.date,method:pay.method,reference:pay.reference},payments,invoice,creditNotes});if(duplicateErrors.length){setNotice('دفعة مكررة محتملة أو غير صالحة: '+duplicateErrors.join(', '));return}
  const entry={id:newId(),invoiceId:invoice.id,invoiceNumber:invoice.number,customerId:invoice.customerId,amount,date:pay.date,method:pay.method,reference:pay.reference,notes:pay.notes,createdAt:new Date().toISOString()};
  if(persist('soummam-sales-payments-v1',[entry,...payments],setPayments,{action:'payment.created',entity:'sales-payment',entityId:entry.id,details:{invoiceNumber:entry.invoiceNumber,amount:entry.amount,method:entry.method}})){
   setPay({amount:'',date:today(),method:'Espèces',reference:'',notes:''});
  }
 };
 const doCancel=reason=>{
  if(!pendingCancel)return;
  if(pendingCancel.type==='invoice'){
   const result=cancelInvoice(invoices,payments,creditNotes,pendingCancel.record.id,{reason,actor});
   if(!result.ok){setNotice(result.error==='invoice-has-active-entries'?'لا يمكن إلغاء الفاتورة وفيها تحصيلات أو إشعارات دائن نشطة. ألغِ تلك القيود أولاً، كلٌّ بسبب موثق.':result.error==='already-cancelled'?'هذه الفاتورة ملغاة مسبقاً.':'تعذر إلغاء الفاتورة.');setPendingCancel(null);return}
   if(persist('soummam-sales-invoices-v1',result.invoices,setInvoices,{action:'invoice.cancelled',entity:'sales-invoice',entityId:pendingCancel.record.id,reason,details:{number:pendingCancel.record.number,total:pendingCancel.record.total}}))setNotice('أُلغيت الفاتورة '+pendingCancel.record.number+' إلغاءً موثقاً وبقيت في السجل. يمكن إصدار فاتورة جديدة للطلبية.');
  }else{
   const result=cancelPayment(payments,pendingCancel.record.id,{reason,actor});
   if(!result.ok){setNotice(result.error==='already-cancelled'?'هذا التحصيل ملغى مسبقاً.':'تعذر إلغاء التحصيل.');setPendingCancel(null);return}
   if(persist('soummam-sales-payments-v1',result.payments,setPayments,{action:'payment.cancelled',entity:'sales-payment',entityId:pendingCancel.record.id,reason,details:{invoiceNumber:pendingCancel.record.invoiceNumber,amount:pendingCancel.record.amount}}))setNotice('أُلغي التحصيل إلغاءً موثقاً وعاد مبلغه إلى رصيد الفاتورة.');
  }
  setPendingCancel(null);
 };
 const selectedInvoice=invoices.find(i=>String(i.id)===selected);
 const rows=mode==='Encaissements & dettes'?invoices:invoices;
 const visible=rows.filter(i=>(i.number+' '+i.orderNumber+' '+(customer(i.customerId)?.name||'')).toLowerCase().includes(search.toLowerCase()));
 const eligibleOrders=orders.filter(o=>['draft','confirmed','preparing','loaded','Préparée','Chargée'].includes(o.status));
 const outstanding=invoices.reduce((s,i)=>s+balance(i),0);
 const printDocument=(kind,record)=>{
  const c=customer(record.customerId);
  const title=kind==='BL'?'BON DE LIVRAISON':'FACTURE';
  const lines=record.lines||[];
  const html='<html><head><meta charset="utf-8"><title>'+title+' '+escapeHtml(record.number||record.deliveryNote||'')+'</title><style>body{font-family:Arial,sans-serif;color:#12242f;padding:32px}header{display:flex;justify-content:space-between;border-bottom:2px solid #0a2a44;padding-bottom:18px}h1{font-size:24px;color:#0a2a44}small{color:#526a78}.meta{margin:25px 0;line-height:1.9}table{width:100%;border-collapse:collapse;margin-top:25px}th,td{border:1px solid #dce8f0;padding:10px;text-align:left;font-size:12px}th{background:#e1f0fa}.total{text-align:right;font-size:18px;font-weight:bold;margin-top:22px}.sign{display:flex;justify-content:space-between;margin-top:75px;font-size:12px}@media print{body{padding:0}}</style></head><body><header><div><h2>SOUMMAM GESTION</h2><small>Document commercial</small></div><div><h1>'+title+'</h1><b>'+escapeHtml(record.number||record.deliveryNote||'')+'</b></div></header>'+(kind!=='BL'&&record.tax?.configured?'<div class="meta"><b>Vendeur :</b> '+escapeHtml(record.tax.seller?.name||'—')+(record.tax.seller?.address?'<br>'+escapeHtml(record.tax.seller.address):'')+(record.tax.seller?.nif?'<br>NIF : '+escapeHtml(record.tax.seller.nif):'')+(record.tax.seller?.nis?'<br>NIS : '+escapeHtml(record.tax.seller.nis):'')+(record.tax.seller?.rc?'<br>RC : '+escapeHtml(record.tax.seller.rc):'')+(record.tax.seller?.ai?'<br>AI : '+escapeHtml(record.tax.seller.ai):'')+'</div>':'')+(record.cancelledAt?'<div class="meta" style="color:#b42318;font-weight:bold">DOCUMENT ANNULÉ — '+escapeHtml(record.cancellationReason||'')+'</div>':'')+'<div class="meta"><b>Client :</b> '+escapeHtml(c?.name||'—')+'<br><b>Téléphone :</b> '+escapeHtml(c?.phone||'—')+'<br><b>Adresse :</b> '+escapeHtml(c?.address||'—')+'<br><b>Date :</b> '+escapeHtml(record.date||today())+'</div><table><thead><tr><th>Code</th><th>Désignation</th><th>Quantité</th>'+(kind==='BL'?'':'<th>Prix unitaire</th><th>Total</th>')+'</tr></thead><tbody>'+lines.map(l=>'<tr><td>'+escapeHtml(l.code)+'</td><td>'+escapeHtml(l.name)+'</td><td>'+escapeHtml(l.quantity)+'</td>'+(kind==='BL'?'':'<td>'+escapeHtml(money(l.price))+'</td><td>'+escapeHtml(money(Number(l.quantity)*Number(l.price)))+'</td>')+'</tr>').join('')+'</tbody></table>'+(kind==='BL'?'':record.tax?.configured?'<div class="total">Total HT : '+escapeHtml(money(record.tax.ht))+'<br>TVA ('+escapeHtml(record.tax.tvaRate)+'%) : '+escapeHtml(money(record.tax.tva))+(record.tax.timbre>0?'<br>Timbre ('+escapeHtml(record.tax.timbreRate)+'%) : '+escapeHtml(money(record.tax.timbre)):'')+'<br>Total TTC : '+escapeHtml(money(record.total))+'</div>':'<div class="total">Total : '+escapeHtml(money(record.total))+'</div>')+'<div class="sign"><span>Signature client</span><span>Cachet et signature</span></div><script>window.onload=()=>window.print()</script></body></html>';
  const w=window.open('','_blank');if(!w){setNotice('اسمح بالنوافذ المنبثقة لطباعة الوثيقة.');return}w.document.write(html);w.document.close();
 };
 const printBL=order=>printDocument('BL',{...order,number:order.deliveryNote||'BL-'+order.number});
 const printInvoice=invoice=>printDocument('FACTURE',invoice);
 return <LanguageBoundary language={language}><div className="billing-wrap">
  <div className="billing-notice"><AlertTriangle size={16}/><span>{notice}</span></div>
  <div className="billing-kpis"><div><small>عدد الفواتير النشطة</small><b>{invoices.filter(i=>!isCancelled(i)).length}</b></div><div><small>إجمالي الفواتير النشطة</small><b>{money(invoices.filter(i=>!isCancelled(i)).reduce((s,i)=>s+Number(i.total||0),0))}</b></div><div><small>المبالغ المحصلة</small><b>{money(payments.filter(p=>!isCancelled(p)).reduce((s,p)=>s+Number(p.amount||0),0))}</b></div><div><small>الديون المتبقية</small><b className={outstanding?'billing-warn':''}>{money(outstanding)}</b></div></div>
  {mode==='Livraisons & BL'?<section className="purchase-panel"><h3><Truck size={17}/> سندات التسليم</h3><p className="billing-help">يمكن طباعة سند التسليم للطلبيات المحمّلة أو المحضّرة. تأكد من الكميات الفعلية قبل التوقيع.</p>{!eligibleOrders.length?<EmptyState>لا توجد طلبيات محضّرة أو محمّلة.</EmptyState>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>الطلبية / BL</th><th>التاريخ</th><th>الزبون</th><th>المواد</th><th>الحالة</th><th>طباعة</th></tr></thead><tbody>{eligibleOrders.map(o=><tr key={o.id}><td><b>{o.deliveryNote||'BL-'+o.number}</b><small>{o.number}</small></td><td>{o.date}</td><td>{customer(o.customerId)?.name||'—'}</td><td>{o.lines.length}</td><td>{o.status}</td><td><button className="billing-action" onClick={()=>printBL(o)}><Printer size={14}/> طباعة BL</button></td></tr>)}</tbody></table></div>}</section>:null}
  {mode==='Factures'?<section className="purchase-panel"><div className="purchase-list-head"><h3><Receipt size={17}/> إصدار الفواتير</h3><input className="billing-search" placeholder="بحث برقم الفاتورة أو الزبون" value={search} onChange={e=>setSearch(e.target.value)}/></div><label>خصم الفاتورة دج<input type="number" min="0" step="0.01" value={discount} onChange={e=>setDiscount(e.target.value)}/></label><div className="billing-eligible"><b>طلبيات جاهزة للفوترة</b>{eligibleOrders.filter(o=>!invoiceForOrder(o.id)).length===0?<EmptyState>لا توجد طلبيات جديدة للفوترة.</EmptyState>:eligibleOrders.filter(o=>!invoiceForOrder(o.id)).map(o=><div className="billing-order" key={o.id}><div><b>{o.number}</b><small>{customer(o.customerId)?.name||'—'} · {o.lines.length} مواد</small></div><strong>{money(o.total)}</strong>{canWrite&&<button className="purchase-primary" onClick={()=>issueInvoice(o)}><Plus size={14}/> إصدار فاتورة</button>}</div>)}</div></section>:null}
  {mode!=='Livraisons & BL'?<section className="purchase-panel"><div className="purchase-list-head"><h3><FileText size={17}/> {mode==='Encaissements & dettes'?'الفواتير والديون':'سجل الفواتير'}</h3><input className="billing-search" placeholder="بحث..." value={search} onChange={e=>setSearch(e.target.value)}/></div>{!visible.length?<EmptyState>لا توجد فواتير مسجلة.</EmptyState>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>الفاتورة</th><th>التاريخ</th><th>الزبون</th><th>الإجمالي</th><th>المحصّل</th><th>إشعارات الدائن</th><th>المتبقي</th><th>الحالة</th><th>إجراء</th></tr></thead><tbody>{visible.map(i=><tr key={i.id}><td><b>{i.number}</b><small>{i.orderNumber}</small></td><td>{i.date}</td><td>{customer(i.customerId)?.name||'—'}</td><td>{money(i.total)}</td><td>{money(paidFor(i.id))}</td><td>{money(creditNotes.filter(c=>String(c.invoiceId)===String(i.id)&&!isCancelled(c)).reduce((s,c)=>s+Number(c.total||0),0))}</td><td><b>{money(balance(i))}</b></td><td><span className={'purchase-status '+(isCancelled(i)?'cancelled':balance(i)===0?'done':paidFor(i.id)>0?'checked':'pending')}>{isCancelled(i)?'Annulée':balance(i)===0?'Payée':paidFor(i.id)>0?'Partielle':'Impayée'}</span>{isCancelled(i)&&<small>سبب الإلغاء: {i.cancellationReason}</small>}</td><td><div className="billing-actions"><button className="billing-action" onClick={()=>printInvoice(i)}><Printer size={13}/> طباعة</button>{canWrite&&!isCancelled(i)&&balance(i)>0&&<button className="billing-action collect-action" onClick={()=>setSelected(String(i.id))}><Wallet size={13}/> تحصيل</button>}{canCancel&&!isCancelled(i)&&<button className="billing-action danger-action" onClick={()=>setPendingCancel({type:'invoice',record:i})}>إلغاء موثق</button>}</div></td></tr>)}</tbody></table></div>}</section>:null}
  {canWrite&&selectedInvoice&&!isCancelled(selectedInvoice)&&mode!=='Livraisons & BL'?<section className="purchase-panel"><h3><Wallet size={17}/> تسجيل تحصيل — {selectedInvoice.number}</h3><p className="billing-help">الرصيد الحالي: <b>{money(balance(selectedInvoice))}</b></p><div className="billing-pay-form"><label>المبلغ<input type="number" min="0.01" max={balance(selectedInvoice)} step="0.01" value={pay.amount} onChange={e=>setPay({...pay,amount:e.target.value})}/></label><label>التاريخ<input type="date" value={pay.date} onChange={e=>setPay({...pay,date:e.target.value})}/></label><label>طريقة الدفع<select value={pay.method} onChange={e=>setPay({...pay,method:e.target.value})}><option>Espèces</option><option>Virement</option><option>Chèque</option><option>Versement CCP</option><option>Autre</option></select></label><label>مرجع الدفع<input value={pay.reference} onChange={e=>setPay({...pay,reference:e.target.value})} placeholder="رقم الشيك أو التحويل"/></label><button className="purchase-primary" onClick={()=>recordPayment(selectedInvoice)}><Save size={14}/> حفظ التحصيل</button></div></section>:null}
  {mode==='Encaissements & dettes'?<section className="purchase-panel"><h3><Wallet size={17}/> سجل التحصيلات</h3>{!payments.length?<EmptyState>لا توجد تحصيلات.</EmptyState>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>التاريخ</th><th>الزبون</th><th>الفاتورة</th><th>المبلغ</th><th>الطريقة</th><th>المرجع</th><th>الحالة / إجراء</th></tr></thead><tbody>{payments.map(p=><tr key={p.id} className={isCancelled(p)?'is-cancelled-row':''}><td>{p.date}</td><td>{customer(p.customerId)?.name||'—'}</td><td>{p.invoiceNumber}</td><td><b>{money(p.amount)}</b></td><td>{p.method}</td><td>{p.reference||'—'}</td><td>{isCancelled(p)?<span className="purchase-status cancelled">Annulé</span>:canCancel?<button className="billing-action danger-action" onClick={()=>setPendingCancel({type:'payment',record:p})}>إلغاء موثق</button>:'—'}{isCancelled(p)&&<small>سبب الإلغاء: {p.cancellationReason}</small>}</td></tr>)}</tbody></table></div>}</section>:null}
  {mode==='Factures'&&isOwner&&<section className="purchase-panel"><h3><FileText size={17}/> إعدادات الفاتورة الجبائية (اختيارية) — للمالك</h3>
   <p className="billing-help">اترك النسب صفرًا للحفاظ على إجماليات الفواتير الحالية تمامًا. نسب TVA والطابع والبيانات الجبائية يضبطها المستخدم/المحاسب حسب وضعيته، ولا يفترضها التطبيق. تُطبق الإعدادات على الفواتير الجديدة فقط وتُحفظ نسخة منها داخل كل فاتورة.</p>
   <div className="fiscal-settings-grid">
    <label>اسم البائع<input value={settingsForm.sellerName} onChange={e=>setSettingsForm({...settingsForm,sellerName:e.target.value})}/></label>
    <label>عنوان البائع<input value={settingsForm.sellerAddress} onChange={e=>setSettingsForm({...settingsForm,sellerAddress:e.target.value})}/></label>
    <label>NIF<input value={settingsForm.sellerNif} onChange={e=>setSettingsForm({...settingsForm,sellerNif:e.target.value})}/></label>
    <label>NIS<input value={settingsForm.sellerNis} onChange={e=>setSettingsForm({...settingsForm,sellerNis:e.target.value})}/></label>
    <label>RC<input value={settingsForm.sellerRc} onChange={e=>setSettingsForm({...settingsForm,sellerRc:e.target.value})}/></label>
    <label>AI<input value={settingsForm.sellerAi} onChange={e=>setSettingsForm({...settingsForm,sellerAi:e.target.value})}/></label>
    <label>نسبة TVA %<input type="number" min="0" max="100" step="0.01" value={settingsForm.tvaRate} onChange={e=>setSettingsForm({...settingsForm,tvaRate:e.target.value})}/></label>
    <label>نسبة الطابع %<input type="number" min="0" max="100" step="0.01" value={settingsForm.timbreRate} onChange={e=>setSettingsForm({...settingsForm,timbreRate:e.target.value})}/></label>
    <label>أسعار الطلبيات<select value={settingsForm.pricesIncludeTax?'ttc':'ht'} onChange={e=>setSettingsForm({...settingsForm,pricesIncludeTax:e.target.value==='ttc'})}><option value="ht">HT (تُضاف TVA والطابع)</option><option value="ttc">TTC (تُستخرج TVA ويُضاف الطابع)</option></select></label>
   </div>
   <button className="purchase-primary" onClick={saveInvoiceSettings}><Save size={14}/> حفظ إعدادات الفاتورة</button>
  </section>}
  <ConfirmDialog open={Boolean(pendingOrder)} title="إصدار فاتورة قبل التسليم؟" message={pendingOrder?('طلبية '+pendingOrder.number+' لم تُسلَّم بعد في أي جولة. إصدار الفاتورة الآن سيُوثَّق فيها كإصدار قبل التسليم. هل تؤكد؟'):''} confirmLabel="نعم، إصدار قبل التسليم" cancelLabel="إلغاء" onCancel={()=>setPendingOrder(null)} onConfirm={()=>issueInvoice(pendingOrder,true)}/>
  <CancelDialog language={language} open={Boolean(pendingCancel)} title={pendingCancel?.type==='invoice'?'إلغاء فاتورة إلغاءً موثقًا؟':'إلغاء تحصيل إلغاءً موثقًا؟'} message={pendingCancel?.type==='invoice'?'ستبقى الفاتورة في السجل موسومة ملغاة مع السبب واسم المنفذ، ولن تُحذف. لا يمكن إلغاؤها وفيها تحصيلات أو إشعارات دائن نشطة.':'سيبقى التحصيل في السجل موسومًا ملغى مع السبب واسم المنفذ، وسيعود مبلغه إلى رصيد الفاتورة. لن يُحذف أي سجل.'} confirmLabel={pendingCancel?.type==='invoice'?'تأكيد إلغاء الفاتورة':'تأكيد إلغاء التحصيل'} cancelLabel="تراجع" reasonLabel="سبب الإلغاء (إلزامي)" reasonPlaceholder="مثال: خطأ في المبلغ / فاتورة مكررة / شيك مرفوض" onCancel={()=>setPendingCancel(null)} onConfirm={doCancel}/>
  <div className="purchase-footnote">الفواتير والتحصيلات لا تغيّر المخزون تلقائياً. السجلات المالية لا تُحذف: التصحيح يكون بإلغاء موثق بسبب وصلاحية ويبقى الأصل ظاهرًا في السجل. يجب إصدار الفاتورة بعد مراجعة الطلبية، وحفظ سندات الدفع الأصلية، والتحقق من البيانات القانونية والضريبية قبل اعتماد المستندات رسمياً.</div>
 </div></LanguageBoundary>;
}