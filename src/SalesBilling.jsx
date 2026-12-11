import {useState} from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import {readKey,writeKeys,isCorrupted,localDay} from './storage.js';
import {nextDocNumber} from './numbering.js';
import {lineTotals} from './vat.js';
import {money,deliveryNoteBody,invoiceBody,printPages,blNumber} from './printDocs.js';
import {Printer,Plus,Save,Wallet,Receipt,Truck,AlertTriangle} from 'lucide-react';

const INVOICES_KEY='soummam-sales-invoices-v1';
const PAYMENTS_KEY='soummam-sales-payments-v1';
const SEQ_KEY='soummam-sequences-v1';

export default function SalesBilling({mode='Factures',language='ar'}){
 const [orders]=useState(()=>readKey('soummam-sales-orders-v1',[]));
 const [customers]=useState(()=>readKey('soummam-sales-customers-v1',[]));
 const [routes]=useState(()=>readKey('soummam-delivery-routes-v1',[]));
 const [invoices,setInvoices]=useState(()=>readKey(INVOICES_KEY,[]));
 const [payments,setPayments]=useState(()=>readKey(PAYMENTS_KEY,[]));
 const [seqs,setSeqs]=useState(()=>readKey(SEQ_KEY,{}));
 const [creditNotes]=useState(()=>readKey('soummam-sales-credit-notes-v1',[]));
 const [selected,setSelected]=useState('');
 const [pay,setPay]=useState({amount:'',date:localDay(),method:'Espèces',reference:'',notes:''});
 const [notice,setNotice]=useState('الفواتير والتحصيلات تحفظ محلياً على حاسوب المبيعات.');
 const [search,setSearch]=useState('');

 const customer=id=>customers.find(c=>String(c.id)===String(id));
 // Orders whose delivery failed on a route are never invoiced.
 const failedOrderIds=new Set(routes.flatMap(r=>r.stops||[]).filter(s=>s.status==='Échec').map(s=>String(s.orderId)));
 const invoiceForOrder=id=>invoices.find(i=>String(i.orderId)===String(id));
 const paidFor=invoiceId=>payments.filter(p=>String(p.invoiceId)===String(invoiceId)).reduce((s,p)=>s+Number(p.amount||0),0);
 const creditedFor=invoiceId=>creditNotes.filter(c=>String(c.invoiceId)===String(invoiceId)).reduce((s,c)=>s+Number(c.total||0),0);
 const balance=i=>Math.max(0,Number(i.total||0)-paidFor(i.id)-creditedFor(i.id));
 const selectedInvoice=invoices.find(i=>String(i.id)===selected);
 const visible=invoices.filter(i=>(i.number+' '+(i.orderNumber||'')+' '+(customer(i.customerId)?.name||'')).toLowerCase().includes(search.toLowerCase()));
 const eligibleOrders=orders.filter(o=>['Préparée','Chargée'].includes(o.status)&&!failedOrderIds.has(String(o.id)));
 const outstanding=invoices.reduce((s,i)=>s+balance(i),0);
 const failedOrders=orders.filter(o=>failedOrderIds.has(String(o.id)));

 // Writes invoices, payments and sequence counters together; refuses if stored data was corrupted.
 const save=(nextInvoices,nextPayments,nextSeqs)=>{
  if([INVOICES_KEY,PAYMENTS_KEY,SEQ_KEY].some(isCorrupted)){
   setNotice('بيانات الفواتير أو التحصيلات أو الترقيم تالفة على هذا الجهاز. لم يتم حفظ شيء. راجع الدعم التقني.');return false;
  }
  const entries=[];
  if(nextInvoices)entries.push([INVOICES_KEY,nextInvoices]);
  if(nextPayments)entries.push([PAYMENTS_KEY,nextPayments]);
  if(nextSeqs)entries.push([SEQ_KEY,nextSeqs]);
  if(!writeKeys(entries)){setNotice('تعذر الحفظ المحلي. لم يتم تغيير أي بيانات. تحقق من مساحة التخزين.');return false;}
  if(nextInvoices)setInvoices(nextInvoices);
  if(nextPayments)setPayments(nextPayments);
  if(nextSeqs)setSeqs(nextSeqs);
  setNotice('تم حفظ العملية على هذا الجهاز.');
  return true;
 };

 const issueInvoice=order=>{
  if(failedOrderIds.has(String(order.id))){setNotice('لا يمكن فوترة طلبية فشل تسليمها. راجع الجولة أولاً.');return}
  if(invoiceForOrder(order.id)){setNotice('تم إصدار فاتورة لهذه الطلبية من قبل.');return}
  // Invoice numbers are sequential with no gaps; the counter is saved in the same write as the invoice.
  const r=nextDocNumber(seqs,'FA',new Date().getFullYear());
  // Totals come from the lines (HT, VAT per rate, TTC). Orders created before VAT was recorded keep their stored total.
  const t=lineTotals(order.lines);
  const taxed=!t.missingVat&&order.lines.length>0;
  const invoice={id:Date.now(),number:r.number,orderId:order.id,orderNumber:order.number,deliveryNote:order.deliveryNote||'',date:localDay(),customerId:order.customerId,lines:order.lines,
   ...(taxed?{totalHT:t.totalHT,vatTotal:t.vatTotal,vatByRate:t.byRate,total:t.totalTTC}:{total:Number(order.total)||0}),
   status:'Émise',createdAt:new Date().toISOString()};
  // Payments collected on the delivery route for this order are attached to the new invoice.
  const nextPayments=payments.map(p=>(p.source==='ROUTE'&&p.invoiceId==null&&String(p.orderId)===String(order.id))?{...p,invoiceId:invoice.id,invoiceNumber:invoice.number}:p);
  if(save([invoice,...invoices],nextPayments,r.seqs))setSelected(String(invoice.id));
 };

 const recordPayment=invoice=>{
  const amount=Number(pay.amount),remaining=balance(invoice);
  if(!Number.isFinite(amount)||amount<=0||amount>remaining){setNotice('أدخل مبلغاً صحيحاً لا يتجاوز الرصيد المتبقي: '+money(remaining));return}
  const entry={id:Date.now(),source:'MANUAL',invoiceId:invoice.id,invoiceNumber:invoice.number,customerId:invoice.customerId,amount,date:pay.date,method:pay.method,reference:pay.reference,notes:pay.notes,createdAt:new Date().toISOString()};
  if(save(null,[entry,...payments],null))setPay({amount:'',date:localDay(),method:'Espèces',reference:'',notes:''});
 };

 // Delivery notes: one order per page, each with a barcode of its BL number.
 const printDeliveryNotes=list=>{
  if(!list.length){setNotice('لا توجد طلبيات للطباعة.');return}
  const pages=list.map(o=>deliveryNoteBody(o,customer(o.customerId)));
  if(!printPages(pages,'Bons de livraison'))setNotice('اسمح بالنوافذ المنبثقة لطباعة سندات التسليم.');
 };
 const printInvoice=invoice=>{
  if(!printPages([invoiceBody(invoice,customer(invoice.customerId))],invoice.number))setNotice('اسمح بالنوافذ المنبثقة لطباعة الفاتورة.');
 };
 const sourceLabel=s=>s==='ROUTE'?'جولة توزيع':s==='POS'?'نقطة بيع المحل':'يدوي';

 return <LanguageBoundary language={language}><div className="billing-wrap">
  <div className="billing-notice"><AlertTriangle size={16}/><span>{notice}</span></div>
  <div className="billing-kpis"><div><small>عدد الفواتير</small><b>{invoices.length}</b></div><div><small>إجمالي الفواتير TTC</small><b>{money(invoices.reduce((s,i)=>s+Number(i.total||0),0))}</b></div><div><small>المبالغ المحصلة</small><b>{money(payments.reduce((s,p)=>s+Number(p.amount||0),0))}</b></div><div><small>الديون المتبقية</small><b className={outstanding?'billing-warn':''}>{money(outstanding)}</b></div></div>
  {mode==='Livraisons & BL'?<section className="purchase-panel"><div className="purchase-list-head"><h3><Truck size={17}/> سندات التسليم</h3><button className="purchase-primary" onClick={()=>printDeliveryNotes(eligibleOrders)}><Printer size={14}/> طباعة كل السندات ({eligibleOrders.length})</button></div><p className="billing-help">كل سند يحمل باركود رقم التسليم، لمسحه عند الاسترجاع. تأكد من الكميات قبل التوقيع.</p>{!eligibleOrders.length?<p className="purchase-empty">لا توجد طلبيات محضّرة أو محمّلة.</p>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>الطلبية / BL</th><th>التاريخ</th><th>الزبون</th><th>المواد</th><th>الحالة</th><th>طباعة</th></tr></thead><tbody>{eligibleOrders.map(o=><tr key={o.id}><td><b>{blNumber(o)}</b><small>{o.number}</small></td><td>{o.date}</td><td>{customer(o.customerId)?.name||'—'}</td><td>{o.lines.length}</td><td>{o.status}</td><td><button className="billing-action" onClick={()=>printDeliveryNotes([o])}><Printer size={14}/> طباعة BL</button></td></tr>)}</tbody></table></div>}{failedOrders.length>0&&<p className="billing-help">طلبيات فشل تسليمها ولا يمكن فوترتها: {failedOrders.map(o=>o.number).join('، ')}</p>}</section>:null}
  {mode==='Factures'?<section className="purchase-panel"><div className="purchase-list-head"><h3><Receipt size={17}/> إصدار الفواتير</h3><input className="billing-search" placeholder="بحث برقم الفاتورة أو الزبون" value={search} onChange={e=>setSearch(e.target.value)}/></div><div className="billing-eligible"><b>طلبيات جاهزة للفوترة</b>{eligibleOrders.filter(o=>!invoiceForOrder(o.id)).length===0?<p className="purchase-empty">لا توجد طلبيات جديدة للفوترة.</p>:eligibleOrders.filter(o=>!invoiceForOrder(o.id)).map(o=><div className="billing-order" key={o.id}><div><b>{o.number}</b><small>{customer(o.customerId)?.name||'—'} · {o.lines.length} مواد</small></div><strong>{money(o.total)}</strong><button className="purchase-primary" onClick={()=>issueInvoice(o)}><Plus size={14}/> إصدار فاتورة</button></div>)}</div></section>:null}
  {mode!=='Livraisons & BL'?<section className="purchase-panel"><div className="purchase-list-head"><h3><Receipt size={17}/> {mode==='Encaissements & dettes'?'الفواتير والديون':'سجل الفواتير'}</h3><input className="billing-search" placeholder="بحث..." value={search} onChange={e=>setSearch(e.target.value)}/></div>{!visible.length?<p className="purchase-empty">لا توجد فواتير مسجلة.</p>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>الفاتورة</th><th>التاريخ</th><th>الزبون</th><th>الإجمالي TTC</th><th>المحصّل</th><th>إشعارات الدائن</th><th>المتبقي</th><th>الحالة</th><th>إجراء</th></tr></thead><tbody>{visible.map(i=><tr key={i.id}><td><b>{i.number}</b><small>{i.orderNumber||'نقطة بيع'}</small></td><td>{i.date}</td><td>{customer(i.customerId)?.name||'زبون مستهلك'}</td><td>{money(i.total)}{i.totalHT!=null&&<small>HT {money(i.totalHT)} · TVA {money(i.vatTotal)}</small>}</td><td>{money(paidFor(i.id))}</td><td>{money(creditedFor(i.id))}</td><td><b>{money(balance(i))}</b></td><td><span className={'purchase-status '+(balance(i)===0?'done':paidFor(i.id)>0?'checked':'pending')}>{balance(i)===0?'Payée':paidFor(i.id)>0?'Partielle':'Impayée'}</span></td><td><div className="billing-actions"><button className="billing-action" onClick={()=>printInvoice(i)}><Printer size={13}/> طباعة</button>{balance(i)>0&&<button className="billing-action" onClick={()=>setSelected(String(i.id))}><Wallet size={13}/> تحصيل</button>}</div></td></tr>)}</tbody></table></div>}</section>:null}
  {selectedInvoice&&mode!=='Livraisons & BL'?<section className="purchase-panel"><h3><Wallet size={17}/> تسجيل تحصيل — {selectedInvoice.number}</h3><p className="billing-help">الرصيد الحالي: <b>{money(balance(selectedInvoice))}</b></p><div className="billing-pay-form"><label>المبلغ<input type="number" min="0.01" max={balance(selectedInvoice)} step="0.01" value={pay.amount} onChange={e=>setPay({...pay,amount:e.target.value})}/></label><label>التاريخ<input type="date" value={pay.date} onChange={e=>setPay({...pay,date:e.target.value})}/></label><label>طريقة الدفع<select value={pay.method} onChange={e=>setPay({...pay,method:e.target.value})}><option>Espèces</option><option>Virement</option><option>Chèque</option><option>Versement CCP</option><option>Autre</option></select></label><label>مرجع الدفع<input value={pay.reference} onChange={e=>setPay({...pay,reference:e.target.value})} placeholder="رقم الشيك أو التحويل"/></label><button className="purchase-primary" onClick={()=>recordPayment(selectedInvoice)}><Save size={14}/> حفظ التحصيل</button></div></section>:null}
  {mode==='Encaissements & dettes'?<section className="purchase-panel"><h3><Wallet size={17}/> سجل التحصيلات</h3>{!payments.length?<p className="purchase-empty">لا توجد تحصيلات.</p>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>التاريخ</th><th>الزبون</th><th>الفاتورة</th><th>المبلغ</th><th>الطريقة</th><th>المصدر</th></tr></thead><tbody>{payments.map(p=><tr key={p.id}><td>{p.date}</td><td>{customer(p.customerId)?.name||'زبون مستهلك'}</td><td>{p.invoiceNumber||'غير مخصص بعد'}</td><td><b>{money(p.amount)}</b></td><td>{p.method}</td><td>{sourceLabel(p.source)}</td></tr>)}</tbody></table></div>}</section>:null}
  <div className="purchase-footnote">أرقام الفواتير متسلسلة بلا فجوات (FA-V1-السنة-الرقم) وتُحفظ مع الفاتورة في كتابة واحدة. تُحسب الفاتورة HT وTVA وTTC من أسطر الطلبية. الفواتير والتحصيلات لا تغيّر المخزون تلقائياً. التحصيلات المسجلة في الجولات تُربط بالفاتورة عند إصدارها. يجب حفظ سندات الدفع الأصلية والتحقق من البيانات القانونية والضريبية قبل اعتماد المستندات رسمياً.</div>
 </div></LanguageBoundary>;
}
