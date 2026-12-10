import {useMemo,useState} from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import {readKey,localDay} from './storage.js';
import {BarChart3,Download,Printer,Wallet,Receipt,RotateCcw,Truck,Package} from 'lucide-react';

const money=value=>Number(value||0).toLocaleString('fr-FR',{minimumFractionDigits:2,maximumFractionDigits:2})+' DA';
const day=value=>String(value||'').slice(0,10);
const today=()=>localDay();
const csvCell=value=>'"'+String(value??'').replace(/"/g,'""')+'"';

export default function SalesReports({language='ar'}){ const ar=language==='ar'; const tx=(fr,arText)=>ar?arText:fr;
 const [period,setPeriod]=useState('month');
 const [invoices]=useState(()=>readKey('soummam-sales-invoices-v1',[]));
 const [payments]=useState(()=>readKey('soummam-sales-payments-v1',[]));
 const [credits]=useState(()=>readKey('soummam-sales-credit-notes-v1',[]));
 const [returns]=useState(()=>readKey('soummam-sales-returns-v1',[]));
 const [orders]=useState(()=>readKey('soummam-sales-orders-v1',[]));
 const [customers]=useState(()=>readKey('soummam-sales-customers-v1',[]));
 const [routes]=useState(()=>readKey('soummam-delivery-routes-v1',[]));

 const inPeriod=value=>{
  const d=day(value);if(!d)return false;
  if(period==='all')return true;
  if(period==='today')return d===today();
  if(period==='year')return d.slice(0,4)===today().slice(0,4);
  return d.slice(0,7)===today().slice(0,7);
 };

 const filteredInvoices=invoices.filter(i=>inPeriod(i.date||i.createdAt));
 const filteredPayments=payments.filter(p=>inPeriod(p.date||p.createdAt));
 const filteredCredits=credits.filter(c=>inPeriod(c.date||c.createdAt));
 const filteredReturns=returns.filter(r=>inPeriod(r.date||r.createdAt));
 const filteredOrders=orders.filter(o=>inPeriod(o.date||o.createdAt));
 const customerName=id=>customers.find(c=>String(c.id)===String(id))?.name||'Client inconnu';

 const totals=useMemo(()=>{
  const invoiced=filteredInvoices.reduce((s,i)=>s+Number(i.total||0),0);
  // Route collections are recorded in the payments ledger, so they are already part of "collected".
  const collected=filteredPayments.reduce((s,p)=>s+Number(p.amount||0),0);
  const credit=filteredCredits.reduce((s,c)=>s+Number(c.total||0),0);
  const openDebt=invoices.reduce((sum,i)=>{
   const paid=payments.filter(p=>String(p.invoiceId)===String(i.id)).reduce((s,p)=>s+Number(p.amount||0),0);
   const avoir=credits.filter(c=>String(c.invoiceId)===String(i.id)).reduce((s,c)=>s+Number(c.total||0),0);
   return sum+Math.max(0,Number(i.total||0)-paid-avoir);
  },0);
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
  const selected=routes.filter(r=>inPeriod(r.date||r.createdAt));
  const stops=selected.flatMap(r=>r.stops||[]);
  return {count:selected.length,visits:stops.length,delivered:stops.filter(s=>s.status==='Livré').length,partial:stops.filter(s=>s.status==='Partiel').length,failed:stops.filter(s=>s.status==='Échec').length,collected:stops.reduce((s,x)=>s+Number(x.collected||0),0)};
 },[routes,period]);

 const exportCsv=()=>{
  const rows=[['Rapport ventes','Période',period],[],['Factures'],['Numéro','Date','Client','Montant'],...filteredInvoices.map(i=>[i.number,i.date,customerName(i.customerId),i.total]),[],['Encaissements'],['Date','Facture','Mode','Montant','Source'],...filteredPayments.map(p=>[p.date,p.invoiceNumber||'non affecté',p.method,p.amount,p.source==='ROUTE'?'tournée':'manuel']),[],['Produits'],['Code','Désignation','Quantité','Chiffre affaires'],...products.map(p=>[p.code,p.name,p.quantity,p.revenue])];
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
  <div className="reports-actions"><button className="purchase-secondary" onClick={exportCsv}><Download size={14}/> {tx('Exporter CSV','تصدير CSV')}</button><button className="purchase-primary" onClick={print}><Printer size={14}/> {tx('Imprimer le rapport','طباعة التقرير')}</button></div>
  <section className="purchase-panel"><h3><Package size={17}/> Top produits facturés</h3>{!products.length?<p className="purchase-empty">{tx("Aucune ligne de facture pour cette période.","لا توجد سطور فواتير خلال هذه الفترة.")}</p>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>{tx("Code","الرمز")}</th><th>{tx("Désignation","التسمية")}</th><th>{tx("Quantité facturée","الكمية المفوترة")}</th><th>{tx("Chiffre facturé","إجمالي الفواتير")}</th></tr></thead><tbody>{products.map(p=><tr key={p.code+'-'+p.name}><td>{p.code}</td><td><b>{p.name}</b></td><td>{p.quantity.toLocaleString('fr-FR')}</td><td>{money(p.revenue)}</td></tr>)}</tbody></table></div>}</section>
  <section className="purchase-panel"><h3><Wallet size={17}/> Clients par chiffre facturé</h3>{!clients.length?<p className="purchase-empty">{tx("Aucune facture pour cette période.","لا توجد فواتير خلال هذه الفترة.")}</p>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>{tx("Client","العميل")}</th><th>{tx("Nombre de factures","عدد الفواتير")}</th><th>{tx("Total facturé","إجمالي المفوتر")}</th></tr></thead><tbody>{clients.map(c=><tr key={c.name}><td><b>{c.name}</b></td><td>{c.count}</td><td>{money(c.invoiced)}</td></tr>)}</tbody></table></div>}</section>
  <section className="purchase-panel"><h3><Truck size={17}/> Activité des tournées</h3><div className="reports-route-grid"><div><small>جولات</small><b>{routeStats.count}</b></div><div><small>زيارات</small><b>{routeStats.visits}</b></div><div><small>تم التسليم</small><b>{routeStats.delivered}</b></div><div><small>تسليم جزئي</small><b>{routeStats.partial}</b></div><div><small>تعذر التسليم</small><b>{routeStats.failed}</b></div><div><small>تحصيلات الجولات (مدرجة في التحصيلات)</small><b>{money(routeStats.collected)}</b></div></div></section>
  <section className="purchase-panel"><h3><BarChart3 size={17}/> ملخص العمليات</h3><div className="reports-summary"><span>الطلبيات المسجلة: <b>{filteredOrders.length}</b></span><span>عمليات الإرجاع: <b>{filteredReturns.length}</b></span><span>إشعارات الدائن: <b>{filteredCredits.length}</b></span></div></section>
  <p className="purchase-footnote">تنبيه: هذا التقرير تشغيلي وليس كشفاً محاسبياً معتمداً. «الكمية المفوترة» لا تعني بالضرورة الكمية المسلّمة. تحصيلات الجولات مسجلة في سجل التحصيلات نفسه، فهي مدرجة في الإجمالي مرة واحدة فقط. تكلفة الشراء وهامش الربح غير متاحين لأن قاعدة المشتريات مستقلة ولا توجد مزامنة بين الجهازين.</p>
 </div></LanguageBoundary>;
}
