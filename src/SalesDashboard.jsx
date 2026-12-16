import {useMemo,useState} from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import { codeLabel } from './lib/i18n.js';
import {TrendingUp,Wallet,Receipt,Truck,Users,Clock,AlertTriangle,ArrowUpRight,PackageCheck,CalendarDays} from 'lucide-react';
import {readData as read} from './lib/data.js';
import {invoiceBalance} from './lib/phase1.js';
import {isCancelled} from './lib/phase3.js';
import { addDays, formatMoney, todayAlgiers } from './lib/phase5.js';
import { EmptyState } from './components/ui.jsx';
const money = (n) => formatMoney(n, { decimals: 0 });
const dayKey=d=>String(d||'').slice(0,10);
const today = todayAlgiers;
const monthKey=()=>today().slice(0,7);
export default function SalesDashboard({language='ar',actor}){
 const ar=language==='ar';
 const tx=(fr,arText)=>ar?arText:fr;
 const [orders]=useState(()=>read('soummam-sales-orders-v1',[]));
 const [invoices]=useState(()=>read('soummam-sales-invoices-v1',[]));
 const [payments]=useState(()=>read('soummam-sales-payments-v1',[]));
 const [customers]=useState(()=>read('soummam-sales-customers-v1',[]));
 const [creditNotes]=useState(()=>read('soummam-sales-credit-notes-v1',[]));
 const [period,setPeriod]=useState('month');
 const inPeriod=date=>period==='all'||(period==='today'?dayKey(date)===today():dayKey(date).slice(0,7)===monthKey());
 const paidFor=id=>payments.filter(p=>String(p.invoiceId)===String(id)&&!isCancelled(p)).reduce((s,p)=>s+Number(p.amount||0),0);
 const creditedFor=id=>creditNotes.filter(c=>String(c.invoiceId)===String(id)&&!isCancelled(c)).reduce((s,c)=>s+Number(c.total||0),0);
 const balance=i=>invoiceBalance(i,payments,creditNotes);
 const filteredOrders=orders.filter(o=>!isCancelled(o)&&inPeriod(o.date||o.createdAt));
 const filteredInvoices=invoices.filter(i=>!isCancelled(i)&&inPeriod(i.date||i.createdAt));
 const filteredPayments=payments.filter(p=>!isCancelled(p)&&inPeriod(p.date||p.createdAt));
 const filteredCredits=creditNotes.filter(c=>!isCancelled(c)&&inPeriod(c.date||c.createdAt));
 const totals=useMemo(()=>{
  const invoiced=filteredInvoices.reduce((s,i)=>s+Number(i.total||0),0);
  const collected=filteredPayments.reduce((s,p)=>s+Number(p.amount||0),0);
  const debts=invoices.filter(i=>!isCancelled(i)).reduce((s,i)=>s+balance(i),0);
  const credit=filteredCredits.reduce((s,c)=>s+Number(c.total||0),0);
  return {invoiced,collected,debts,credit};
 },[filteredInvoices,filteredPayments,filteredCredits,invoices,payments,creditNotes]);
 const byCustomer=useMemo(()=>{
  const map={};
  filteredInvoices.forEach(i=>{const key=String(i.customerId);if(!map[key])map[key]={id:key,name:customers.find(c=>String(c.id)===key)?.name||'Client inconnu',total:0,paid:0,balance:0};map[key].total+=Number(i.total||0);map[key].paid+=paidFor(i.id);map[key].balance+=balance(i)});
  return Object.values(map).sort((a,b)=>b.total-a.total).slice(0,5);
 },[filteredInvoices,customers,payments,creditNotes]);
 const lastDays=useMemo(()=>{
  return Array.from({length:7},(_,idx)=>{const key=addDays(today(),-(6-idx));const value=filteredInvoices.filter(i=>dayKey(i.date||i.createdAt)===key).reduce((s,i)=>s+Number(i.total||0),0);return {key,label:new Date(key+'T12:00:00').toLocaleDateString(ar?'ar-DZ':'fr-FR',{weekday:'short'}),value}});
 },[filteredInvoices,period]);
 const maxDay=Math.max(1,...lastDays.map(d=>d.value));
 const recentOrders=[...orders].sort((a,b)=>new Date(b.createdAt||b.date)-new Date(a.createdAt||a.date)).slice(0,6);
 const recentInvoices=[...invoices].sort((a,b)=>new Date(b.createdAt||b.date)-new Date(a.createdAt||a.date)).slice(0,5);
 const clientName=id=>customers.find(c=>String(c.id)===String(id))?.name||'—';
 const prepared=orders.filter(o=>o.status==='Préparée').length,loaded=orders.filter(o=>o.status==='Chargée').length,pending=orders.filter(o=>o.status==='À préparer').length;
 const periodLabel=period==='today'?(ar?'اليوم': 'Aujourd’hui'):period==='month'?(ar?'هذا الشهر':'Ce mois'):(ar?'منذ البداية':'Depuis le début');
 return <LanguageBoundary language={language}><div className="salesdash-wrap">
  <div className="salesdash-head"><div><b>{tx('Indicateurs de l’espace commercial','مؤشرات النشاط التجاري')}</b><small>{tx('Chiffres calculés à partir des données locales de ce poste uniquement.','الأرقام محسوبة من البيانات المحلية على هذا الجهاز فقط.')}</small></div><label><CalendarDays size={15}/><select value={period} onChange={e=>setPeriod(e.target.value)}><option value="today">{tx('Aujourd’hui','اليوم')}</option><option value="month">{tx('Ce mois','هذا الشهر')}</option><option value="all">{tx('Tout l’historique','كل السجل')}</option></select></label></div>
  <div className="salesdash-kpis">
   <article><span className="sd-icon"><TrendingUp size={18}/></span><small>{tx('Facturé','إجمالي الفواتير')} · {periodLabel}</small><b>{money(totals.invoiced)}</b><em>{filteredInvoices.length} {tx('facture(s)','فاتورة')}</em></article>
   <article><span className="sd-icon"><Wallet size={18}/></span><small>{tx('Encaissé','المبالغ المحصلة')} · {periodLabel}</small><b>{money(totals.collected)}</b><em>{filteredPayments.length} {tx('règlement(s)','عملية دفع')}</em></article>
   <article><span className="sd-icon"><AlertTriangle size={18}/></span><small>{tx('Créances restantes','الديون المتبقية')}</small><b>{money(totals.debts)}</b><em>{tx('Solde de toutes les factures','الرصيد المتبقي لجميع الفواتير')}</em></article>
   <article><span className="sd-icon"><Receipt size={18}/></span><small>{tx('Avoirs émis','الإشعارات الدائنة')} · {periodLabel}</small><b>{money(totals.credit)}</b><em>{filteredCredits.length} {tx('avoir(s)','إشعار دائن')}</em></article>
  </div>
  <div className="salesdash-grid">
   <section className="purchase-panel"><div className="sd-panel-head"><div><h3>{tx('Évolution des factures','تطور الفواتير')}</h3><small>{tx('Montant facturé sur les 7 derniers jours','قيمة الفواتير خلال آخر 7 أيام')}</small></div><TrendingUp size={18}/></div>
    <div className="sd-chart">{lastDays.map(d=><div className="sd-bar-col" key={d.key}><b>{d.value?money(d.value):'—'}</b><div className="sd-bar-track"><span style={{height:(d.value/maxDay*100)+'%'}}/></div><small>{d.label}</small></div>)}</div>
   </section>
   <section className="purchase-panel"><div className="sd-panel-head"><div><h3>{tx('État des commandes','حالة الطلبات')}</h3><small>{tx('Suivi opérationnel actuel','المتابعة التشغيلية الحالية')}</small></div><Truck size={18}/></div>
    <div className="sd-status-row"><span>{tx('À préparer','قيد التحضير')}</span><b>{pending}</b></div><div className="sd-status-row"><span>{tx('Préparées','تم تحضيرها')}</span><b>{prepared}</b></div><div className="sd-status-row"><span>{tx('Chargées','تم تحميلها')}</span><b>{loaded}</b></div><div className="sd-status-row"><span>{tx('Clients référencés','العملاء المسجلون')}</span><b>{customers.length}</b></div>
   </section>
  </div>
  <div className="salesdash-grid">
   <section className="purchase-panel"><div className="sd-panel-head"><div><h3>{tx('Meilleurs clients par facturation','أفضل العملاء حسب الفوترة')}</h3><small>{tx('Classement selon les factures de la période','ترتيب العملاء حسب فواتير الفترة')}</small></div><Users size={18}/></div>
    {!byCustomer.length?<EmptyState>{tx('Aucune facture sur cette période.','لا توجد فواتير خلال هذه الفترة.')}</EmptyState>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>{tx('Client','العميل')}</th><th>{tx('Facturé','المفوتر')}</th><th>{tx('Encaissé','المحصّل')}</th><th>{tx('Solde','الرصيد')}</th></tr></thead><tbody>{byCustomer.map(c=><tr key={c.id}><td><b>{c.name}</b></td><td>{money(c.total)}</td><td>{money(c.paid)}</td><td><b>{money(c.balance)}</b></td></tr>)}</tbody></table></div>}
   </section>
   <section className="purchase-panel"><div className="sd-panel-head"><div><h3>{tx('Dernières factures','أحدث الفواتير')}</h3><small>{tx('Historique récent du poste','آخر الفواتير المسجلة على هذا الجهاز')}</small></div><Receipt size={18}/></div>
    {!recentInvoices.length?<EmptyState>{tx('Aucune facture enregistrée.','لا توجد فواتير مسجلة.')}</EmptyState>:<div className="sd-recent-list">{recentInvoices.map(i=><div key={i.id}><span><b>{i.number}</b><small>{clientName(i.customerId)} · {i.date}</small></span><strong>{money(i.total)}</strong></div>)}</div>}
   </section>
  </div>
  <section className="purchase-panel"><div className="sd-panel-head"><div><h3>{tx('Dernières commandes','أحدث الطلبات')}</h3><small>{tx('État des commandes et clients','حالة الطلبات والعملاء')}</small></div><PackageCheck size={18}/></div>
   {!recentOrders.length?<EmptyState>{tx('Aucune commande enregistrée.','لا توجد طلبات مسجلة.')}</EmptyState>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>{tx('Commande','الطلب')}</th><th>{tx('Date','التاريخ')}</th><th>{tx('Client','العميل')}</th><th>{tx('Montant','المبلغ')}</th><th>{tx('Statut','الحالة')}</th></tr></thead><tbody>{recentOrders.map(o=><tr key={o.id}><td><b>{o.number}</b></td><td>{o.date}</td><td>{clientName(o.customerId)}</td><td>{money(o.total)}</td><td><span className="purchase-status checked">{codeLabel(o.status, language)}</span></td></tr>)}</tbody></table></div>}
  </section>
  <p className="purchase-footnote"><Clock size={13}/> {tx('Les données sont lues depuis le stockage local du navigateur. Les chiffres de cette page ne sont pas synchronisés avec le poste Achats & Stock. Les créances affichées correspondent au solde actuel de toutes les factures, indépendamment du filtre temporel.','تُقرأ البيانات من التخزين المحلي للمتصفح. هذه الأرقام غير متزامنة مع جهاز المشتريات والمخزون. الديون المعروضة تمثل الرصيد الحالي لجميع الفواتير بغض النظر عن الفترة المحددة.') }</p>
 </div></LanguageBoundary>;
}
