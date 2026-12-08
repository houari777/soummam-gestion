import {useEffect,useMemo,useState} from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import {FileText,Printer,Wallet,Save,ArrowDownLeft,ArrowUpRight} from 'lucide-react';
const read=(key,fallback)=>{try{return JSON.parse(localStorage.getItem(key))??fallback}catch{return fallback}};
const today=()=>new Date().toISOString().slice(0,10);
const money=n=>Number(n||0).toLocaleString('fr-FR',{minimumFractionDigits:2,maximumFractionDigits:2})+' DA';
const dateText=d=>String(d||'').slice(0,10);
function printStatement(title,party,from,to,opening,rows,closing){
 const body=rows.map(r=>'<tr><td>'+r.date+'</td><td>'+r.kind+'</td><td>'+r.reference+'</td><td>'+money(r.debit)+'</td><td>'+money(r.credit)+'</td><td>'+money(r.running)+'</td></tr>').join('');
 const html='<html><head><meta charset="utf-8"><title>'+title+'</title><style>body{font:13px Arial;padding:28px;color:#1d2c24}h1{color:#315a40}table{border-collapse:collapse;width:100%;margin-top:22px}th,td{border:1px solid #dce4dc;padding:9px;text-align:left}th{background:#edf3eb}.total{margin-top:20px;text-align:right;font-size:17px;font-weight:bold}</style></head><body><h1>SOUMMAM GESTION</h1><h2>'+title+'</h2><p><b>'+party+'</b><br>Du '+from+' au '+to+'</p><p>Solde antérieur : '+money(opening)+'</p><table><thead><tr><th>Date</th><th>Opération</th><th>Référence</th><th>Débit</th><th>Crédit</th><th>Solde</th></tr></thead><tbody>'+body+'</tbody></table><div class="total">Solde final : '+money(closing)+'</div><script>window.onload=()=>window.print()</script></body></html>';
 const w=window.open('','_blank');if(!w)return;w.document.write(html);w.document.close();
}
export default function SupplierAccounts({language='ar'}){
 const ar=language==='ar',tx=(fr,arabic)=>ar?arabic:fr;
 const [suppliers,setSuppliers]=useState(()=>read('soummam-suppliers-v1',[]));
 const [invoices]=useState(()=>read('soummam-purchase-invoices-v1',[]));
 const [payments,setPayments]=useState(()=>read('soummam-supplier-payments-v1',[]));
 const [selected,setSelected]=useState('');
 const [from,setFrom]=useState(new Date(new Date().getFullYear(),0,1).toISOString().slice(0,10));
 const [to,setTo]=useState(today());
 const [pay,setPay]=useState({invoiceId:'',amount:'',date:today(),method:'Virement',reference:'',notes:''});
 const [notice,setNotice]=useState('');
 const [supplierReturns,setSupplierReturns]=useState([]);
 useEffect(()=>{let active=true;const desktop=window.soummamDesktop;
  Promise.all([desktop?.suppliers?.migrateLegacy?.(),desktop?.supplierPayments?.migrateLegacy?.()])
   .then(()=>Promise.all([desktop?.suppliers?.list?.(),desktop?.supplierPayments?.list?.(5000),desktop?.inventory?.supplierReturns?.(1000)]))
   .then(([supplierRows,paymentRows,returnRows])=>{if(!active)return;if(Array.isArray(supplierRows))setSuppliers(supplierRows);if(Array.isArray(paymentRows))setPayments(paymentRows);if(Array.isArray(returnRows))setSupplierReturns(returnRows);})
   .catch(error=>{if(active)setNotice('تعذر تحميل حسابات الموردين من قاعدة بيانات الإدارة: '+String(error.message||error));});
  return()=>{active=false}},[]);
 const supplier=suppliers.find(s=>String(s.id)===String(selected));
 const supplierInvoices=invoices.filter(i=>String(i.supplierId)===String(selected)&&i.status==='Réceptionnée');
 const invoiceReturn=invoice=>supplierReturns.filter(r=>String(r.supplierId)===String(selected)&&String(r.invoiceNumber)===String(invoice.number)).reduce((sum,r)=>sum+Number(r.total||0),0);
 const paid=invoiceId=>payments.filter(p=>String(p.invoiceId)===String(invoiceId)).reduce((sum,p)=>sum+Number(p.amount||0),0);
 const due=invoice=>Math.max(0,Number(invoice.total||0)-invoiceReturn(invoice)-paid(invoice.id));
 const transactions=useMemo(()=>{
  if(!selected)return [];
  const rows=[];
  supplierInvoices.forEach(i=>rows.push({id:'inv-'+i.id,date:dateText(i.date),kind:'فاتورة شراء',reference:i.number,debit:Number(i.total||0),credit:0}));
  supplierReturns.filter(r=>String(r.supplierId)===String(selected)).forEach(r=>rows.push({id:'ret-'+r.id,date:dateText(r.date),kind:'إرجاع للمورد',reference:r.number,debit:0,credit:Number(r.total||0)}));
  payments.filter(p=>String(p.supplierId)===String(selected)).forEach(p=>rows.push({id:'pay-'+p.id,date:dateText(p.date),kind:'تسديد للمورد',reference:p.reference||p.invoiceNumber||'—',debit:0,credit:Number(p.amount||0)}));
  return rows.sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id));
 },[selected,supplierInvoices,supplierReturns,payments]);
 const opening=transactions.filter(r=>r.date<from).reduce((sum,r)=>sum+r.debit-r.credit,0);
 let running=opening;
 const visible=transactions.filter(r=>r.date>=from&&r.date<=to).map(r=>{running+=r.debit-r.credit;return {...r,running}});
 const closing=running;
 const totalInvoices=supplierInvoices.reduce((s,i)=>s+Number(i.total||0),0);
 const totalReturns=supplierReturns.filter(r=>String(r.supplierId)===String(selected)).reduce((s,r)=>s+Number(r.total||0),0);
 const totalPayments=payments.filter(p=>String(p.supplierId)===String(selected)).reduce((s,p)=>s+Number(p.amount||0),0);
 const outstanding=supplierInvoices.reduce((s,i)=>s+due(i),0);
 const savePayment=()=>{
  const invoice=supplierInvoices.find(i=>String(i.id)===String(pay.invoiceId)),amount=Number(pay.amount);
  if(!invoice||!Number.isFinite(amount)||amount<=0||amount>due(invoice)){setNotice('تحقق من الفاتورة والمبلغ؛ لا يجوز تجاوز الرصيد المستحق '+money(invoice?due(invoice):0));return}
  const requestId=globalThis.crypto?.randomUUID?.()||String(Date.now())+'-'+Math.random().toString(16).slice(2);
  const api=window.soummamDesktop?.supplierPayments;
  if(!api?.record){setNotice('تسجيل التسديد يتطلب تطبيق الإدارة المكتبي وقاعدة SQLite.');return}
  api.record({requestId,supplierId:selected,invoiceId:invoice.id,amount,date:pay.date,method:pay.method,reference:pay.reference,notes:pay.notes})
   .then(result=>{if(Array.isArray(result.payments))setPayments(result.payments);setPay({invoiceId:'',amount:'',date:today(),method:'Virement',reference:'',notes:''});setNotice(result.alreadyRecorded?'تم التعرف على التسديد المسجل مسبقاً.':'تم تسجيل التسديد في قاعدة بيانات الإدارة مع سجل تدقيق.');})
   .catch(error=>setNotice('رفضت قاعدة البيانات التسديد: '+String(error.message||error)));
 };
 return <LanguageBoundary language={language}><div className="billing-wrap">
  <div className="billing-notice"><FileText size={16}/><span>{tx('Relevé fournisseurs : factures d’achat, retours et règlements enregistrés sur le poste Administration.','كشف حساب الموردين: فواتير الشراء والإرجاعات والتسديدات المسجلة على جهاز الإدارة.')}</span></div>
  <section className="purchase-panel"><div className="purchase-fields"><label>{tx('Fournisseur','المورد')}<select value={selected} onChange={e=>setSelected(e.target.value)}><option value="">{tx('Choisir un fournisseur','اختر مورداً')}</option>{suppliers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label><label>{tx('Du','من')}<input type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label><label>{tx('Au','إلى')}<input type="date" value={to} min={from} onChange={e=>setTo(e.target.value)}/></label></div></section>
  {supplier&&<><section className="billing-kpis"><div><small>إجمالي الفواتير</small><b>{money(totalInvoices)}</b></div><div><small>إرجاعات المورد</small><b>{money(totalReturns)}</b></div><div><small>التسديدات</small><b>{money(totalPayments)}</b></div><div><small>المتبقي للمورد</small><b>{money(outstanding)}</b></div></section>
  <section className="purchase-panel"><div className="purchase-list-head"><h3><FileText size={17}/> كشف حساب {supplier.name}</h3><button className="billing-action" onClick={()=>printStatement('كشف حساب المورد',supplier.name,from,to,opening,visible,closing)}><Printer size={14}/> طباعة / PDF</button></div><p className="billing-help">الرصيد السابق: <b>{money(opening)}</b> · الرصيد في نهاية الفترة: <b>{money(closing)}</b></p>
  {!visible.length?<p className="purchase-empty">لا توجد حركات خلال الفترة المحددة.</p>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>التاريخ</th><th>العملية</th><th>المرجع</th><th>مدين</th><th>دائن</th><th>الرصيد</th></tr></thead><tbody>{visible.map(r=><tr key={r.id}><td>{r.date}</td><td>{r.kind}</td><td>{r.reference}</td><td>{money(r.debit)}</td><td>{money(r.credit)}</td><td><b>{money(r.running)}</b></td></tr>)}</tbody></table></div>}</section>
  <section className="purchase-panel"><h3><Wallet size={17}/> تسجيل تسديد للمورد</h3><p className="billing-help">التسديد يخصم من الفاتورة المختارة ولا يغيّر المخزون. احتفظ بوثيقة التحويل أو الشيك.</p><div className="billing-pay-form"><label>فاتورة المورد<select value={pay.invoiceId} onChange={e=>setPay({...pay,invoiceId:e.target.value,amount:''})}><option value="">اختر فاتورة</option>{supplierInvoices.filter(i=>due(i)>0).map(i=><option key={i.id} value={i.id}>{i.number} · متبقٍ {money(due(i))}</option>)}</select></label><label>المبلغ<input type="number" min="0.01" step="0.01" value={pay.amount} onChange={e=>setPay({...pay,amount:e.target.value})}/></label><label>التاريخ<input type="date" value={pay.date} onChange={e=>setPay({...pay,date:e.target.value})}/></label><label>طريقة الدفع<select value={pay.method} onChange={e=>setPay({...pay,method:e.target.value})}><option>Virement</option><option>Chèque</option><option>Espèces</option><option>Versement</option><option>Autre</option></select></label><label>المرجع<input value={pay.reference} onChange={e=>setPay({...pay,reference:e.target.value})}/></label><button className="purchase-primary" onClick={savePayment}><Save size={14}/> حفظ التسديد</button></div></section>
  </>}
  {notice&&<div className="billing-notice">{notice}</div>}
 </div></LanguageBoundary>;
}
