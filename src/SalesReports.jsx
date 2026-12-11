import {useMemo,useState} from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import {BarChart3,Download,Printer,FileSpreadsheet,Wallet,Receipt,RotateCcw,Truck,Package} from 'lucide-react';
import {readData as read, recordAudit} from './lib/data.js';
import {can} from './lib/access.js';
import {isCancelled} from './lib/phase3.js';
import {invoiceBalance} from './lib/phase1.js';
import { formatMoney, todayAlgiers } from './lib/phase5.js';
import { EmptyState } from './components/ui.jsx';
const money = formatMoney;
const day=value=>String(value||'').slice(0,10);
const today = todayAlgiers;
const csvCell=value=>{let text=String(value??'');if(/^\s*[=+\-@|%]/.test(text))text="'"+text;return '"'+text.replace(/"/g,'""')+'"'};
export default function SalesReports({language='ar',actor}){ const ar=language==='ar'; const tx=(fr,arText)=>ar?arText:fr; const canExport=can(actor?.role,'export.sensitive');
 const [period,setPeriod]=useState('month');
 const [invoices]=useState(()=>read('soummam-sales-invoices-v1',[]));
 const [payments]=useState(()=>read('soummam-sales-payments-v1',[]));
 const [credits]=useState(()=>read('soummam-sales-credit-notes-v1',[]));
 const [returns]=useState(()=>read('soummam-sales-returns-v1',[]));
 const [orders]=useState(()=>read('soummam-sales-orders-v1',[]));
 const [customers]=useState(()=>read('soummam-sales-customers-v1',[]));
 const [routes]=useState(()=>read('soummam-delivery-routes-v1',[]));
 const inPeriod=value=>{
  const d=day(value);if(!d)return false;
  if(period==='all')return true;
  if(period==='today')return d===today();
  if(period==='year')return d.slice(0,4)===today().slice(0,4);
  return d.slice(0,7)===today().slice(0,7);
 };
 const filteredInvoices=invoices.filter(i=>!isCancelled(i)&&inPeriod(i.date||i.createdAt));
 const filteredPayments=payments.filter(p=>inPeriod(p.date||p.createdAt));
 const filteredCredits=credits.filter(c=>inPeriod(c.date||c.createdAt));
 const filteredReturns=returns.filter(r=>inPeriod(r.date||r.createdAt));
 const filteredOrders=orders.filter(o=>inPeriod(o.date||o.createdAt));
 const customerName=id=>customers.find(c=>String(c.id)===String(id))?.name||'Client inconnu';
 const totals=useMemo(()=>{
  const invoiced=filteredInvoices.reduce((s,i)=>s+Number(i.total||0),0);
  const collected=filteredPayments.reduce((s,p)=>s+Number(p.amount||0),0);
  const credit=filteredCredits.reduce((s,c)=>s+Number(c.total||0),0);
  const openDebt=invoices.filter(i=>!isCancelled(i)).reduce((sum,i)=>sum+invoiceBalance(i,payments,credits),0);
  return {invoiced,collected,credit,openDebt};
 },[filteredInvoices,filteredPayments,filteredCredits,invoices,payments,credits]);
 const products=useMemo(()=>{
  const map=new Map();
  filteredInvoices.forEach(inv=>(inv.lines||[]).forEach(line=>{
   const key=String(line.code||line.name||'Article');
   const row=map.get(key)||{code:line.code||'—',name:line.name||'Article',quantity:0,revenue:0};
   const qty=Number(line.quantity||0),amount=qty*Number(line.price||0);
   row.quantity+=qty;row.revenue+=amount;map.set(key,row);
  }));
  return [...map.values()].sort((a,b)=>b.quantity-a.quantity).slice(0,10);
 },[filteredInvoices]);
 const clients=useMemo(()=>{
  const map=new Map();
  filteredInvoices.forEach(inv=>{
   const key=String(inv.customerId);
   const row=map.get(key)||{name:customerName(inv.customerId),invoiced:0,count:0};
   row.invoiced+=Number(inv.total||0);row.count++;map.set(key,row);
  });
  return [...map.values()].sort((a,b)=>b.invoiced-a.invoiced).slice(0,10);
 },[filteredInvoices,customers]);
 const routeStats=useMemo(()=>{
  const selected=routes.filter(r=>!isCancelled(r)&&inPeriod(r.date||r.createdAt));
  const stops=selected.flatMap(r=>r.stops||[]);
  return {count:selected.length,visits:stops.length,delivered:stops.filter(s=>s.status==='Livré').length,partial:stops.filter(s=>s.status==='Partiel').length,failed:stops.filter(s=>s.status==='Échec').length,collected:stops.reduce((s,x)=>s+Number(x.collected||0),0)};
 },[routes,period]);
 const exportCsv=()=>{if(!canExport)return;recordAudit({action:'export.sensitive',entity:'sales-report',details:{period}});
  const rows=[['Rapport ventes','Période',period],[],['Factures'],['Numéro','Date','Client','Montant'],...filteredInvoices.map(i=>[i.number,i.date,customerName(i.customerId),i.total]),[],['Encaissements'],['Date','Facture','Mode','Montant'],...filteredPayments.map(p=>[p.date,p.invoiceNumber,p.method,p.amount]),[],['Produits'],['Code','Désignation','Quantité','Chiffre affaires'],...products.map(p=>[p.code,p.name,p.quantity,p.revenue])];
  const csv='\uFEFF'+rows.map(row=>row.map(csvCell).join(';')).join('\r\n');
  const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download='soummam-rapport-ventes-'+today()+'.csv';a.click();URL.revokeObjectURL(url);
 };
 const print=()=>window.print();
 const label=period==='today'?tx('Aujourd’hui','اليوم'):period==='month'?tx('Ce mois','هذا الشهر'):period==='year'?tx('Cette année','هذه السنة'):tx('Tout l’historique','كل السجل');
 return <LanguageBoundary language={language}><div className="reports-wrap">
  <div className="reports-toolbar"><div><b>{tx("Rapports commerciaux","التقارير التجارية")}</b><small>{tx("Analyse des données enregistrées sur ce poste de vente uniquement.","تحليل البيانات المسجلة على جهاز المبيعات هذا فقط.")}</small></div><label>{tx("Période","الفترة")}<select value={period} onChange={e=>setPeriod(e.target.value)}><option value="today">{tx("Aujourd’hui","اليوم")}</option><option value="month">{tx("Ce mois","هذا الشهر")}</option><option value="year">{tx("Cette année","هذه السنة")}</option><option value="all">{tx("Tout l’historique","كل السجل")}</option></select></label></div>
  <div className="reports-kpis">
   <article><Receipt/><small>Chiffre facturé · {label}</small><b>{money(totals.invoiced)}</b><em>{filteredInvoices.length} facture(s)</em></article>
   <article><Wallet/><small>Encaissements · {label}</small><b>{money(totals.collected)}</b><em>{filteredPayments.length} règlement(s)</em></article>
   <article><BarChart3/><small>{tx("Créances actuelles","الديون الحالية")}</small><b>{money(totals.openDebt)}</b><em>{tx("Toutes les factures","جميع الفواتير")}</em></article>
   <article><RotateCcw/><small>Avoirs · {label}</small><b>{money(totals.credit)}</b><em>{filteredCredits.length} avoir(s)</em></article>
  </div>
  <div className="reports-actions">{canExport&&<button className="purchase-secondary" onClick={exportCsv}><Download size={14}/> {tx('Exporter CSV','تصدير CSV')}</button>}<button className="purchase-primary" onClick={print}><Printer size={14}/> {tx('Imprimer le rapport','طباعة التقرير')}</button></div>
  <section className="purchase-panel"><h3><Package size={17}/> Top produits facturés</h3>{!products.length?<EmptyState>{tx("Aucune ligne de facture pour cette période.","لا توجد سطور فواتير خلال هذه الفترة.")}</EmptyState>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>{tx("Code","الرمز")}</th><th>{tx("Désignation","التسمية")}</th><th>{tx("Quantité facturée","الكمية المفوترة")}</th><th>{tx("Chiffre facturé","إجمالي الفواتير")}</th></tr></thead><tbody>{products.map(p=><tr key={p.code+'-'+p.name}><td>{p.code}</td><td><b>{p.name}</b></td><td>{p.quantity.toLocaleString('fr-FR')}</td><td>{money(p.revenue)}</td></tr>)}</tbody></table></div>}</section>
  <section className="purchase-panel"><h3><Wallet size={17}/> Clients par chiffre facturé</h3>{!clients.length?<EmptyState>{tx("Aucune facture pour cette période.","لا توجد فواتير خلال هذه الفترة.")}</EmptyState>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>{tx("Client","العميل")}</th><th>{tx("Nombre de factures","عدد الفواتير")}</th><th>{tx("Total facturé","إجمالي المفوتر")}</th></tr></thead><tbody>{clients.map(c=><tr key={c.name}><td><b>{c.name}</b></td><td>{c.count}</td><td>{money(c.invoiced)}</td></tr>)}</tbody></table></div>}</section>
  <section className="purchase-panel"><h3><Truck size={17}/> Activité des tournées</h3><div className="reports-route-grid"><div><small>جولات</small><b>{routeStats.count}</b></div><div><small>زيارات</small><b>{routeStats.visits}</b></div><div><small>تم التسليم</small><b>{routeStats.delivered}</b></div><div><small>تسليم جزئي</small><b>{routeStats.partial}</b></div><div><small>تعذر التسليم</small><b>{routeStats.failed}</b></div><div><small>تحصيلات الجولات المسجلة</small><b>{money(routeStats.collected)}</b></div></div></section>
  <section className="purchase-panel"><h3><BarChart3 size={17}/> ملخص العمليات</h3><div className="reports-summary"><span>الطلبيات المسجلة: <b>{filteredOrders.length}</b></span><span>عمليات الإرجاع: <b>{filteredReturns.length}</b></span><span>إشعارات الدائن: <b>{filteredCredits.length}</b></span></div></section>
  <p className="purchase-footnote">تنبيه: هذا التقرير تشغيلي وليس كشفاً محاسبياً معتمداً. «الكمية المفوترة» لا تعني بالضرورة الكمية المسلّمة. تحصيلات الجولات لا تُجمع مع سجل التحصيلات المحاسبي لتجنب احتساب المبلغ مرتين. تكلفة الشراء وهامش الربح غير متاحين لأن قاعدة المشتريات مستقلة ولا توجد مزامنة بين الجهازين.</p>
 </div></LanguageBoundary>;
}