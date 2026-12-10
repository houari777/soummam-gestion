import {useEffect,useMemo,useState} from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import {MessageCircle,Send,Copy,Clock,AlertTriangle,FileText,UserRound,Truck,Wallet,ExternalLink,ClipboardList,ScanSearch} from 'lucide-react';
import {normalizeSalesCatalog} from './sales-catalog.js';
import {parseIncomingOrder} from './whatsapp-order-parser.js';

const read=(key,fallback)=>{try{return JSON.parse(localStorage.getItem(key))??fallback}catch{return fallback}};
const money=value=>Number(value||0).toLocaleString('fr-FR',{minimumFractionDigits:2,maximumFractionDigits:2})+' DA';
const digits=value=>String(value||'').replace(/\D/g,'');
function normalizePhone(value){
  let n=digits(value);
  if(n.startsWith('00')) n=n.slice(2);
  if(n.startsWith('0')) n='213'+n.slice(1);
  return n;
}
const templates={
  fr:{
    confirmation:'Bonjour {client},\nNous confirmons la réception de votre commande {order} du {date}.\nMontant : {total}.\nNous vous remercions pour votre confiance.\nSOUMMAM GESTION',
    delivery:'Bonjour {client},\nVotre commande {order} est préparée/chargée.\nLivraison prévue : {date}.\nMerci de rester joignable.\nSOUMMAM GESTION',
    debt:'Bonjour {client},\nPetit rappel concernant votre facture {invoice}.\nMontant initial : {total}.\nMontant déjà réglé : {paid}.\nSolde restant : {balance}.\nMerci de votre règlement.\nSOUMMAM GESTION',
    statement:'Bonjour {client},\nVoici votre situation commerciale :\nFactures : {count}\nTotal facturé : {total}.\nTotal réglé : {paid}.\nSolde restant : {balance}.\nNous restons à votre disposition.\nSOUMMAM GESTION'
  },
  ar:{
    confirmation:'السلام عليكم {client}،\nنؤكد استلام طلبيتكم رقم {order} بتاريخ {date}.\nالمبلغ الإجمالي: {total}.\nشكراً لثقتكم بنا.\nSOUMMAM GESTION',
    delivery:'السلام عليكم {client}،\nنعلمكم أن طلبيتكم رقم {order} تم تحضيرها/تحميلها.\nتاريخ التوصيل: {date}.\nيرجى البقاء على اتصال.\nSOUMMAM GESTION',
    debt:'السلام عليكم {client}،\nتذكير بخصوص الفاتورة {invoice}.\nالمبلغ الأصلي: {total}.\nالمبلغ المدفوع: {paid}.\nالرصيد المتبقي: {balance}.\nشكراً لتسوية المستحقات.\nSOUMMAM GESTION',
    statement:'السلام عليكم {client}،\nإليكم ملخص حسابكم التجاري:\nعدد الفواتير: {count}\nإجمالي الفواتير: {total}.\nإجمالي المدفوع: {paid}.\nالرصيد المتبقي: {balance}.\nنحن في خدمتكم.\nSOUMMAM GESTION'
  }
};
const templateNames={confirmation:'تأكيد الطلبية',delivery:'إشعار التوصيل',debt:'تذكير بالدين',statement:'كشف حساب'};
export default function WhatsAppCenter({language:uiLanguage='ar'}){
 const [customers]=useState(()=>read('soummam-sales-customers-v1',[]));
 const [orders,setOrders]=useState(()=>read('soummam-sales-orders-v1',[]));
 const [catalog,setCatalog]=useState(()=>normalizeSalesCatalog(read('soummam-shared-catalog-v1',[])));
 const [incomingText,setIncomingText]=useState('');
 const [parsedIncoming,setParsedIncoming]=useState(null);
 const [incomingCustomerId,setIncomingCustomerId]=useState('');
 const [incomingHistory,setIncomingHistory]=useState(()=>read('soummam-whatsapp-inbound-v1',[]));
 const [invoices]=useState(()=>read('soummam-sales-invoices-v1',[]));
 const [payments]=useState(()=>read('soummam-sales-payments-v1',[]));
 const [customerId,setCustomerId]=useState('');
 const [kind,setKind]=useState('confirmation');
 const [language,setLanguage]=useState('fr');
 const [orderId,setOrderId]=useState('');
 const [invoiceId,setInvoiceId]=useState('');
 const [message,setMessage]=useState('');
 const [history,setHistory]=useState(()=>read('soummam-whatsapp-history-v1',[]));
 const [notice,setNotice]=useState('اختر الزبون ونوع الرسالة، ثم راجع النص قبل فتح WhatsApp.');
 useEffect(()=>{
  const unsubscribe=window.soummamDesktop?.sync?.onProjectionUpdated?.(({targetKey,value})=>{
   if(targetKey!=='soummam-shared-catalog-v1')return;
   try{setCatalog(normalizeSalesCatalog(value===null?[]:JSON.parse(value)));setParsedIncoming(null);}
   catch{setCatalog([]);setParsedIncoming(null);setNotice('تعذر قراءة كتالوج البيع المتزامن. أعد المزامنة من جهاز الإدارة.');}
  });
  return ()=>unsubscribe?.();
 },[]);
 const customer=customers.find(c=>String(c.id)===String(customerId));
 const customerOrders=orders.filter(o=>String(o.customerId)===String(customerId));
 const customerInvoices=invoices.filter(i=>String(i.customerId)===String(customerId));
 const order=customerOrders.find(o=>String(o.id)===String(orderId))||customerOrders[0];
 const invoice=customerInvoices.find(i=>String(i.id)===String(invoiceId))||customerInvoices[0];
 const paidFor=id=>payments.filter(p=>String(p.invoiceId)===String(id)).reduce((s,p)=>s+Number(p.amount||0),0);
 const invoiceBalance=i=>Math.max(0,Number(i.total||0)-paidFor(i.id));
 const account=useMemo(()=>{
  const total=customerInvoices.reduce((s,i)=>s+Number(i.total||0),0);
  const paid=customerInvoices.reduce((s,i)=>s+paidFor(i.id),0);
  return {total,paid,balance:customerInvoices.reduce((s,i)=>s+invoiceBalance(i),0),count:customerInvoices.length};
 },[customerInvoices,payments]);
 const values={
  client:customer?.name||'الزبون',order:order?.number||'—',date:order?.date||new Date().toLocaleDateString('fr-FR'),
  total:money(kind==='confirmation'||kind==='delivery'?order?.total:invoice?.total||account.total),
  invoice:invoice?.number||'—',paid:money(kind==='debt'&&invoice?paidFor(invoice.id):account.paid),
  balance:money(kind==='debt'&&invoice?invoiceBalance(invoice):account.balance),count:String(account.count)
 };
 const renderTemplate=()=>templates[language][kind].replace(/\{(\w+)\}/g,(_,key)=>values[key]??'—');
 const refreshMessage=()=>setMessage(renderTemplate());
 const chooseCustomer=id=>{setCustomerId(id);setOrderId('');setInvoiceId('');setMessage('')};
 const persistHistory=entry=>{
  const next=[entry,...history].slice(0,100);
  setHistory(next);
  try{localStorage.setItem('soummam-whatsapp-history-v1',JSON.stringify(next));}catch{}
 };
 const openWhatsApp=()=>{
  if(!customer){setNotice('اختر زبوناً أولاً.');return}
  const phone=normalizePhone(customer.phone);
  if(!phone||phone.length<10||phone.length>15){setNotice('رقم هاتف الزبون غير صالح. أدخل رقماً جزائرياً مثل 0550123456 أو +213550123456.');return}
  if(!message.trim()){setNotice('اكتب الرسالة أو أنشئ قالباً قبل المتابعة.');return}
  const url='https://wa.me/'+phone+'?text='+encodeURIComponent(message);
  window.open(url,'_blank');
  persistHistory({id:Date.now(),date:new Date().toISOString(),customerId:customer.id,customerName:customer.name,phone,kind,language,status:'Préparé / WhatsApp ouvert'});
  setNotice('تم فتح رابط WhatsApp وتجهيز النص. لم يتم تأكيد الإرسال؛ اضغط إرسال داخل WhatsApp.');
 };
 const copyMessage=()=>{if(!message.trim())return;navigator.clipboard?.writeText(message).then(()=>setNotice('تم نسخ نص الرسالة.')).catch(()=>setNotice('تعذر النسخ تلقائياً؛ يمكنك تحديد النص ونسخه يدوياً.'))};
 const parseInboundMessage=()=>{
  const result=parseIncomingOrder(incomingText,catalog);
  setParsedIncoming(result);
  setNotice(result.ready?'تم تحليل الرسالة. راجع المواد والكميات ثم اختر الزبون لاعتماد الطلبية.':
   result.lines.length?'تم التعرف على بعض المواد فقط. راجع الأسطر غير المطابقة وصحح النص قبل إنشاء الطلبية.':
   'لم يتم التعرف على مواد قابلة للبيع. تأكد من صيغة الكمية وكتالوج الإدارة.');
 };
 const createInboundOrder=()=>{
  if(!parsedIncoming?.ready){setNotice('لا يمكن اعتماد الطلبية قبل معالجة جميع الأسطر غير المعروفة.');return}
  const selectedCustomer=customers.find(c=>String(c.id)===String(incomingCustomerId));
  if(!selectedCustomer){setNotice('اختر الزبون قبل إنشاء الطلبية.');return}
  const now=new Date(),date=now.toISOString().slice(0,10);
  const suffix=now.toISOString().replace(/[-:TZ.]/g,'').slice(0,14);
  const number='WA-'+suffix;
  const order={
   id:Date.now(),number,date,customerId:selectedCustomer.id,
   notes:'تم إدخال الطلب يدوياً من نص WhatsApp بعد المراجعة. لا يوجد تكامل API مباشر.',
   lines:parsedIncoming.lines.map(line=>({code:line.code,name:line.name,quantity:line.quantity,price:line.price,unit:line.unit})),
   total:parsedIncoming.total,status:'À préparer',source:'whatsapp-manual',createdAt:now.toISOString()
  };
  try{
   const next=[order,...orders];
   localStorage.setItem('soummam-sales-orders-v1',JSON.stringify(next));
   const historyNext=[{id:order.id,orderNumber:number,date:now.toISOString(),customerId:selectedCustomer.id,customerName:selectedCustomer.name,lines:order.lines.length,total:order.total},...incomingHistory].slice(0,100);
   localStorage.setItem('soummam-whatsapp-inbound-v1',JSON.stringify(historyNext));
   setOrders(next);setIncomingHistory(historyNext);setIncomingText('');setParsedIncoming(null);setIncomingCustomerId('');
   setNotice('تم إنشاء الطلبية '+number+' بالحالة «بانتظار التحضير». لم يتم خصم المخزون أو إرسال الطلب تلقائياً.');
  }catch(error){setNotice('تعذر حفظ الطلبية: '+String(error?.message||error));}
 };
 const titleFor=entry=>templateNames[entry.kind]||entry.kind;
 return <LanguageBoundary language={uiLanguage}><div className="wa-wrap">
  <div className="wa-notice"><AlertTriangle size={16}/><span>{notice}</span></div>
  <div className="wa-disclaimer"><MessageCircle size={18}/><div><b>مركز تجهيز رسائل WhatsApp</b><small>يستعمل هذا الإصدار رابط wa.me فقط. لا يرسل الرسائل آلياً ولا يرفق PDF تلقائياً.</small></div></div>
  <section className="purchase-panel wa-inbound-panel">
   <div className="purchase-list-head"><h3><ScanSearch size={17}/> استقبال طلبية من رسالة WhatsApp</h3><span className="purchase-status checked">{catalog.length} منتجات مسعّرة</span></div>
   <p className="purchase-footnote">الصق نص الرسالة الواردة هنا. يحلل النظام السطور الواضحة فقط باستعمال كتالوج الإدارة والأسعار المعتمدة. الأسطر غير المفهومة تبقى للمراجعة؛ لا يتم إنشاء طلبية حتى تؤكد الزبون وكل المواد.</p>
   <label className="wa-inbound-label">نص الرسالة المنسوخ من WhatsApp
    <textarea rows="5" value={incomingText} onChange={e=>{setIncomingText(e.target.value);setParsedIncoming(null);}} placeholder={'مثال:
2 lait 1L
12 yaourt nature 125g
أو: ٢ حليب 1 لتر'} />
   </label>
   <div className="purchase-actions"><button type="button" className="purchase-primary" disabled={!catalog.length||!incomingText.trim()} onClick={parseInboundMessage}><ScanSearch size={15}/> تحليل الرسالة ومطابقة المنتجات</button><span className="purchase-footnote">{catalog.length?'كتالوج الإدارة متوفر على جهاز المبيعات.':'لا توجد قائمة منتجات مسعّرة. زامن جهاز المبيعات أولاً.'}</span></div>
   {parsedIncoming&&<div className="wa-parse-results">
    <div className="wa-parse-summary"><b>{parsedIncoming.lines.length} مواد معروفة</b><b>{parsedIncoming.unknownLines.length} أسطر للمراجعة</b><b>{money(parsedIncoming.total)}</b></div>
    {parsedIncoming.lines.length>0&&<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>الرمز</th><th>المنتج</th><th>الكمية</th><th>السعر المعتمد</th><th>الإجمالي</th></tr></thead><tbody>{parsedIncoming.lines.map((line,index)=><tr key={line.code+'-'+index}><td>{line.code}</td><td><b>{line.name}</b><small>{line.sourceText}</small></td><td>{line.quantity} {line.unit}</td><td>{money(line.price)}</td><td><b>{money(line.quantity*line.price)}</b></td></tr>)}</tbody></table></div>}
    {parsedIncoming.unknownLines.length>0&&<div className="wa-unknown-lines"><b><AlertTriangle size={15}/> أسطر لم تُعتمد</b>{parsedIncoming.unknownLines.map((line,index)=><div key={index}><span>{line.raw}</span><small>{line.reason==='ambiguous'?'اسم غير محدد: يطابق أكثر من منتج.':line.reason==='quantity'?'لم تُفهم الكمية.':line.reason==='unpriced'?'لا يوجد سعر بيع معتمد لهذا المنتج.':'المنتج غير موجود في الكتالوج المعتمد.'}</small></div>)}</div>}
    <div className="wa-inbound-confirm">
     <label>الزبون<select value={incomingCustomerId} onChange={e=>setIncomingCustomerId(e.target.value)}><option value="">اختر الزبون صاحب الرسالة</option>{customers.map(c=><option key={c.id} value={c.id}>{c.name} — {c.phone||'بدون هاتف'}</option>)}</select></label>
     <button type="button" className="purchase-primary" disabled={!parsedIncoming.ready||!incomingCustomerId} onClick={createInboundOrder}><ClipboardList size={15}/> اعتماد وإنشاء طلبية للمراجعة</button>
    </div>
    {!parsedIncoming.ready&&<p className="purchase-footnote">لا يمكن الاعتماد قبل إصلاح جميع الأسطر غير المطابقة وإعادة التحليل.</p>}
   </div>}
  </section>
  {incomingHistory.length>0&&<section className="purchase-panel"><div className="purchase-list-head"><h3><Clock size={17}/> سجل الطلبيات المستخرجة يدوياً</h3><span>{incomingHistory.length}</span></div><div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>الطلبية</th><th>التاريخ</th><th>الزبون</th><th>عدد المواد</th><th>الإجمالي</th></tr></thead><tbody>{incomingHistory.slice(0,20).map(item=><tr key={item.id}><td><b>{item.orderNumber}</b></td><td>{new Date(item.date).toLocaleString('fr-FR')}</td><td>{item.customerName}</td><td>{item.lines}</td><td>{money(item.total)}</td></tr>)}</tbody></table></div></section>}
  <section className="purchase-panel">
   <h3><UserRound size={17}/> إعداد رسالة للزبون</h3>
   <div className="wa-fields">
    <label>الزبون<select value={customerId} onChange={e=>chooseCustomer(e.target.value)}><option value="">اختر الزبون</option>{customers.map(c=><option key={c.id} value={c.id}>{c.name} — {c.phone||'بدون هاتف'}</option>)}</select></label>
    <label>نوع الرسالة<select value={kind} onChange={e=>{setKind(e.target.value);setMessage('')}}>{Object.entries(templateNames).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
    <label>اللغة<select value={language} onChange={e=>{setLanguage(e.target.value);setMessage('')}}><option value="fr">Français</option><option value="ar">العربية</option></select></label>
    {kind==='confirmation'||kind==='delivery'?<label>الطلبية<select value={orderId} onChange={e=>setOrderId(e.target.value)}><option value="">آخر طلبية</option>{customerOrders.map(o=><option key={o.id} value={o.id}>{o.number} — {money(o.total)}</option>)}</select></label>:null}
    {kind==='debt'?<label>الفاتورة<select value={invoiceId} onChange={e=>setInvoiceId(e.target.value)}><option value="">اختر الفاتورة</option>{customerInvoices.map(i=><option key={i.id} value={i.id}>{i.number} — متبقٍ {money(invoiceBalance(i))}</option>)}</select></label>:null}
   </div>
   {customer?<div className="wa-client-summary"><b>{customer.name}</b><span>الهاتف: {customer.phone||'غير مسجل'}</span><span>الطلبات: {customerOrders.length}</span><span>الفواتير: {customerInvoices.length}</span><span>الرصيد: {money(account.balance)}</span></div>:<p className="purchase-empty">اختر زبوناً لعرض بياناته والعمليات المرتبطة به.</p>}
   <div className="wa-compose-head"><b>نص الرسالة</b><button className="purchase-secondary" onClick={refreshMessage}>إنشاء القالب</button></div>
   <textarea className="wa-message" rows="9" value={message} onChange={e=>setMessage(e.target.value)} placeholder="أنشئ القالب ثم عدّل الرسالة قبل فتح WhatsApp..."/>
   <div className="wa-actions"><button className="purchase-secondary" onClick={copyMessage}><Copy size={14}/> نسخ النص</button><button className="wa-send" onClick={openWhatsApp}><ExternalLink size={15}/> فتح WhatsApp</button></div>
   <p className="wa-footnote"><FileText size={14}/> لإرسال فاتورة PDF: اطبع الفاتورة من وحدة «Factures» واحفظها PDF، ثم أرفق الملف يدوياً داخل محادثة WhatsApp.</p>
  </section>
  <section className="purchase-panel">
   <h3><Clock size={17}/> سجل الرسائل المجهزة</h3>
   {!history.length?<p className="purchase-empty">لا يوجد سجل بعد.</p>:<div className="purchase-table-scroll"><table className="purchase-table wa-history"><thead><tr><th>التاريخ</th><th>الزبون</th><th>الهاتف</th><th>القالب</th><th>الحالة</th></tr></thead><tbody>{history.map(h=><tr key={h.id}><td>{new Date(h.date).toLocaleString('fr-FR')}</td><td>{h.customerName}</td><td>{h.phone}</td><td>{titleFor(h)} · {h.language==='ar'?'عربي':'Français'}</td><td><span className="purchase-status checked">تم التجهيز / فتح الرابط</span></td></tr>)}</tbody></table></div>}
  </section>
  <div className="purchase-footnote">السجل محلي على حاسوب المبيعات، ويثبت تجهيز الرسالة/فتح رابط WhatsApp فقط، ولا يثبت وصولها أو قراءتها أو إرسالها.</div>
 </div></LanguageBoundary>;
}
