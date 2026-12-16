import {useMemo,useState} from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import {MessageCircle,Send,Copy,Clock,AlertTriangle,FileText,UserRound,Truck,Wallet,ExternalLink} from 'lucide-react';
import {invoiceBalance as computeInvoiceBalance} from './lib/phase1.js';
import {readData as read, writeData} from './lib/data.js';
import {can} from './lib/access.js';
import {isCancelled} from './lib/phase3.js';
import { formatMoney, newId } from './lib/phase5.js';
import { EmptyState } from './components/ui.jsx';

const money = formatMoney;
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
export default function WhatsAppCenter({language:uiLanguage='ar',actor}){
 const canWrite=can(actor?.role,'sales.write');
 const [customers]=useState(()=>read('soummam-sales-customers-v1',[]));
 const [orders]=useState(()=>read('soummam-sales-orders-v1',[]));
 const [invoices]=useState(()=>read('soummam-sales-invoices-v1',[]));
 const [payments]=useState(()=>read('soummam-sales-payments-v1',[]));
 const [creditNotes]=useState(()=>read('soummam-sales-credit-notes-v1',[]));
 const [customerId,setCustomerId]=useState('');
 const [kind,setKind]=useState('confirmation');
 const [language,setLanguage]=useState('fr');
 const [orderId,setOrderId]=useState('');
 const [invoiceId,setInvoiceId]=useState('');
 const [message,setMessage]=useState('');
 const [history,setHistory]=useState(()=>read('soummam-whatsapp-history-v1',[]));
 const [notice,setNotice]=useState('اختر الزبون ونوع الرسالة، ثم راجع النص قبل فتح WhatsApp.');
 const customer=customers.find(c=>String(c.id)===String(customerId));
 const customerOrders=orders.filter(o=>String(o.customerId)===String(customerId)&&!isCancelled(o));
 const customerInvoices=invoices.filter(i=>String(i.customerId)===String(customerId)&&!isCancelled(i));
 const order=customerOrders.find(o=>String(o.id)===String(orderId))||customerOrders[0];
 const invoice=customerInvoices.find(i=>String(i.id)===String(invoiceId))||customerInvoices[0];
 const paidFor=id=>payments.filter(p=>String(p.invoiceId)===String(id)&&!isCancelled(p)).reduce((s,p)=>s+Number(p.amount||0),0);
 const invoiceBalance=i=>computeInvoiceBalance(i,payments,creditNotes);
 const account=useMemo(()=>{
  const total=customerInvoices.reduce((s,i)=>s+Number(i.total||0),0);
  const paid=customerInvoices.reduce((s,i)=>s+paidFor(i.id),0);
  return {total,paid,balance:customerInvoices.reduce((s,i)=>s+invoiceBalance(i),0),count:customerInvoices.length};
 },[customerInvoices,payments,creditNotes]);
 const values={
  client:customer?.name||'الزبون',order:order?.number||'—',date:order?.date||new Date().toLocaleDateString(language==='ar'?'ar-DZ':'fr-FR'),
  total:money(kind==='confirmation'||kind==='delivery'?order?.total:invoice?.total||account.total),
  invoice:invoice?.number||'—',paid:money(kind==='debt'&&invoice?paidFor(invoice.id):account.paid),
  balance:money(kind==='debt'&&invoice?invoiceBalance(invoice):account.balance),count:String(account.count)
 };
 const renderTemplate=()=>templates[language][kind].replace(/\{(\w+)\}/g,(_,key)=>values[key]??'—');
 const refreshMessage=()=>setMessage(renderTemplate());
 const chooseCustomer=id=>{setCustomerId(id);setOrderId('');setInvoiceId('');setMessage('')};
 const persistHistory=entry=>{
  const next=[entry,...history].slice(0,100);
  if(!writeData('soummam-whatsapp-history-v1',next))return false;
  setHistory(next);
  return true;
 };
 const openWhatsApp=()=>{if(!canWrite){setNotice('دور المشاهدة لا يرسل رسائل ولا يكتب سجل واتساب.');return}
  if(!customer){setNotice('اختر زبوناً أولاً.');return}
  const phone=normalizePhone(customer.phone);
  if(!phone||phone.length<10||phone.length>15){setNotice('رقم هاتف الزبون غير صالح. أدخل رقماً جزائرياً مثل 0550123456 أو +213550123456.');return}
  if(!message.trim()){setNotice('اكتب الرسالة أو أنشئ قالباً قبل المتابعة.');return}
  const url='https://wa.me/'+phone+'?text='+encodeURIComponent(message);
  window.open(url,'_blank','noopener,noreferrer');
  const historySaved=persistHistory({id:newId(),date:new Date().toISOString(),customerId:customer.id,customerName:customer.name,phone,kind,language,status:'Préparé / WhatsApp ouvert'});
  setNotice(historySaved
   ?'تم فتح رابط WhatsApp وتجهيز النص. لم يتم تأكيد الإرسال؛ اضغط إرسال داخل WhatsApp.'
   :'تم فتح رابط WhatsApp وتجهيز النص، لكن تعذر حفظ السجل محلياً. لم يتم تأكيد الإرسال؛ اضغط إرسال داخل WhatsApp.');
 };
 const copyMessage=()=>{if(!message.trim())return;navigator.clipboard?.writeText(message).then(()=>setNotice('تم نسخ نص الرسالة.')).catch(()=>setNotice('تعذر النسخ تلقائياً؛ يمكنك تحديد النص ونسخه يدوياً.'))};
 const titleFor=entry=>templateNames[entry.kind]||entry.kind;
 return <LanguageBoundary language={uiLanguage}><div className="wa-wrap">
  <div className="wa-notice"><AlertTriangle size={16}/><span>{notice}</span></div>
  <div className="wa-disclaimer"><MessageCircle size={18}/><div><b>مركز تجهيز رسائل WhatsApp</b><small>يستعمل هذا الإصدار رابط wa.me فقط. لا يرسل الرسائل آلياً ولا يرفق PDF تلقائياً.</small></div></div>
  <section className="purchase-panel">
   <h3><UserRound size={17}/> إعداد رسالة للزبون</h3>
   <div className="wa-fields">
    <label>الزبون<select value={customerId} onChange={e=>chooseCustomer(e.target.value)}><option value="">اختر الزبون</option>{customers.map(c=><option key={c.id} value={c.id}>{c.name} — {c.phone||'بدون هاتف'}</option>)}</select></label>
    <label>نوع الرسالة<select value={kind} onChange={e=>{setKind(e.target.value);setMessage('')}}>{Object.entries(templateNames).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
    <label>اللغة<select value={language} onChange={e=>{setLanguage(e.target.value);setMessage('')}}><option value="fr">Français</option><option value="ar">العربية</option></select></label>
    {kind==='confirmation'||kind==='delivery'?<label>الطلبية<select value={orderId} onChange={e=>setOrderId(e.target.value)}><option value="">آخر طلبية</option>{customerOrders.map(o=><option key={o.id} value={o.id}>{o.number} — {money(o.total)}</option>)}</select></label>:null}
    {kind==='debt'?<label>الفاتورة<select value={invoiceId} onChange={e=>setInvoiceId(e.target.value)}><option value="">اختر الفاتورة</option>{customerInvoices.map(i=><option key={i.id} value={i.id}>{i.number} — متبقٍ {money(invoiceBalance(i))}</option>)}</select></label>:null}
   </div>
   {customer?<div className="wa-client-summary"><b>{customer.name}</b><span>الهاتف: {customer.phone||'غير مسجل'}</span><span>الطلبات: {customerOrders.length}</span><span>الفواتير: {customerInvoices.length}</span><span>الرصيد: {money(account.balance)}</span></div>:<EmptyState>اختر زبوناً لعرض بياناته والعمليات المرتبطة به.</EmptyState>}
   <div className="wa-compose-head"><b>نص الرسالة</b><button className="purchase-secondary" onClick={refreshMessage}>إنشاء القالب</button></div>
   <textarea className="wa-message" rows="9" value={message} onChange={e=>setMessage(e.target.value)} placeholder="أنشئ القالب ثم عدّل الرسالة قبل فتح WhatsApp..."/>
   <div className="wa-actions"><button className="purchase-secondary" onClick={copyMessage}><Copy size={14}/> نسخ النص</button>{canWrite&&<button className="wa-send" onClick={openWhatsApp}><ExternalLink size={15}/> فتح WhatsApp</button>}</div>
   <p className="wa-footnote"><FileText size={14}/> لإرسال فاتورة PDF: اطبع الفاتورة من وحدة «Factures» واحفظها PDF، ثم أرفق الملف يدوياً داخل محادثة WhatsApp.</p>
  </section>
  <section className="purchase-panel">
   <h3><Clock size={17}/> سجل الرسائل المجهزة</h3>
   {!history.length?<EmptyState>لا يوجد سجل بعد.</EmptyState>:<div className="purchase-table-scroll"><table className="purchase-table wa-history"><thead><tr><th>التاريخ</th><th>الزبون</th><th>الهاتف</th><th>القالب</th><th>الحالة</th></tr></thead><tbody>{history.map(h=><tr key={h.id}><td>{new Date(h.date).toLocaleString(uiLanguage==='ar'?'ar-DZ':'fr-FR')}</td><td>{h.customerName}</td><td>{h.phone}</td><td>{titleFor(h)} · {h.language==='ar'?'عربي':'Français'}</td><td><span className="purchase-status checked">تم التجهيز / فتح الرابط</span></td></tr>)}</tbody></table></div>}
  </section>
  <div className="purchase-footnote">السجل محلي على حاسوب المبيعات، ويثبت تجهيز الرسالة/فتح رابط WhatsApp فقط، ولا يثبت وصولها أو قراءتها أو إرسالها.</div>
 </div></LanguageBoundary>;
}
