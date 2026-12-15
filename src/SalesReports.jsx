import {useMemo,useState} from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import { codeLabel, productDisplayName } from './lib/i18n.js';
import {BarChart3,Download,Printer,FileSpreadsheet,FileText,Wallet,Receipt,RotateCcw,Truck,Package} from 'lucide-react';
import {XLSX_MIME,buildCsv,buildReportHtml,buildXlsx,downloadBytes,downloadText,savePdfReport} from './lib/export.js';
import {readData as read, recordAudit} from './lib/data.js';
import {can} from './lib/access.js';
import {isCancelled} from './lib/phase3.js';
import {invoiceBalance} from './lib/phase1.js';
import { formatMoney, todayAlgiers } from './lib/phase5.js';
import { EXPENSES_KEY } from './lib/insights.js';
import { EmptyState } from './components/ui.jsx';
const money = formatMoney;
const day=value=>String(value||'').slice(0,10);
const today = todayAlgiers;
export default function SalesReports({language='ar',actor}){ const ar=language==='ar'; const tx=(fr,arText)=>ar?arText:fr; const canExport=can(actor?.role,'export.sensitive');
 const [period,setPeriod]=useState('month');
 const [notice,setNotice]=useState('');
 const [exporting,setExporting]=useState(false);
 const [invoices]=useState(()=>read('soummam-sales-invoices-v1',[]));
 const [payments]=useState(()=>read('soummam-sales-payments-v1',[]));
 const [credits]=useState(()=>read('soummam-sales-credit-notes-v1',[]));
 const [returns]=useState(()=>read('soummam-sales-returns-v1',[]));
 const [orders]=useState(()=>read('soummam-sales-orders-v1',[]));
 const [customers]=useState(()=>read('soummam-sales-customers-v1',[]));
 const [routes]=useState(()=>read('soummam-delivery-routes-v1',[]));
 const [expenses]=useState(()=>read(EXPENSES_KEY,[]));
 const [cashExpenses]=useState(()=>read('soummam-cash-expenses-v1',[]));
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
  const charges=expenses.filter(e=>!isCancelled(e)&&inPeriod(e.date)).reduce((sum,e)=>sum+Number(e.amount||0),0)
   +cashExpenses.filter(e=>!isCancelled(e)&&inPeriod(e.date)).reduce((sum,e)=>sum+Number(e.amount||0),0);
  const net=invoiced-credit-charges;
  return {invoiced,collected,credit,openDebt,charges,net};
 },[filteredInvoices,filteredPayments,filteredCredits,invoices,payments,credits,expenses,cashExpenses,period]);
 const products=useMemo(()=>{
  const map=new Map();
  filteredInvoices.forEach(inv=>(inv.lines||[]).forEach(line=>{
   const key=String(line.code||line.name||'Article');
   const row=map.get(key)||{code:line.code||'—',name:productDisplayName(line,language)||tx('Article','منتج'),quantity:0,revenue:0};
   const qty=Number(line.quantity||0),amount=qty*Number(line.price||0);
   row.quantity+=qty;row.revenue+=amount;map.set(key,row);
  }));
  return [...map.values()].sort((a,b)=>b.quantity-a.quantity).slice(0,10);
 },[filteredInvoices,language]);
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
 const label=period==='today'?tx('Aujourd’hui','اليوم'):period==='month'?tx('Ce mois','هذا الشهر'):period==='year'?tx('Cette année','هذه السنة'):tx('Tout l’historique','كل السجل');
 const title=tx('Rapport commercial — Ventes & Distribution','التقرير التجاري — المبيعات والتوزيع');
 // One shared section model for XLSX sheets and PDF tables. Money stays
 // numeric in Excel; the PDF renders the formatted amounts.
 const sections=()=>[
  {name:tx('Résumé','الملخص'),headers:[tx('Indicateur','المؤشر'),tx('Valeur','القيمة')],rows:[
   [tx('Période','الفترة'),label],
   [tx('Chiffre facturé','إجمالي الفواتير'),totals.invoiced],
   [tx('Encaissements','التحصيلات'),totals.collected],
   [tx('Avoirs','إشعارات الدائن'),totals.credit],
   [tx('Créances actuelles','الديون الحالية'),totals.openDebt],
   [tx('Charges d’exploitation','مصاريف التشغيل'),totals.charges],
   [tx('Résultat net d’exploitation (avant coût d’achat)','النتيجة الصافية التشغيلية (قبل تكلفة الشراء)'),totals.net],
   [tx('Factures','الفواتير'),filteredInvoices.length],
   [tx('Règlements','التسديدات'),filteredPayments.length],
   [tx('Commandes','الطلبيات'),filteredOrders.length],
   [tx('Retours','المرتجعات'),filteredReturns.length],
  ]},
  {name:tx('Factures','الفواتير'),headers:[tx('Numéro','الرقم'),tx('Date','التاريخ'),tx('Client','العميل'),tx('Montant','المبلغ')],rows:filteredInvoices.map(i=>[i.number||'',day(i.date||i.createdAt),customerName(i.customerId),Number(i.total||0)])},
  {name:tx('Encaissements','التحصيلات'),headers:[tx('Date','التاريخ'),tx('Facture','الفاتورة'),tx('Mode','طريقة الدفع'),tx('Montant','المبلغ')],rows:filteredPayments.map(p=>[day(p.date||p.createdAt),p.invoiceNumber||'',codeLabel(p.method,language),Number(p.amount||0)])},
  {name:tx('Produits','المنتجات'),headers:[tx('Code','الرمز'),tx('Désignation','التسمية'),tx('Quantité facturée','الكمية المفوترة'),tx('Chiffre facturé','إجمالي الفواتير')],rows:products.map(p=>[p.code,p.name,p.quantity,p.revenue])},
  {name:tx('Clients','العملاء'),headers:[tx('Client','العميل'),tx('Nombre de factures','عدد الفواتير'),tx('Total facturé','إجمالي المفوتر')],rows:clients.map(c=>[c.name,c.count,c.invoiced])},
  {name:tx('Tournées','الجولات'),headers:[tx('Indicateur','المؤشر'),tx('Valeur','القيمة')],rows:[
   [tx('Tournées','الجولات'),routeStats.count],[tx('Visites','الزيارات'),routeStats.visits],
   [tx('Livré','تم التسليم'),routeStats.delivered],[tx('Partiel','تسليم جزئي'),routeStats.partial],
   [tx('Échec','تعذر التسليم'),routeStats.failed],[tx('Encaissements tournées','تحصيلات الجولات'),routeStats.collected],
  ]},
 ];
 const auditExport=format=>recordAudit({action:'export.sensitive',entity:'sales-report',details:{period,format}});
 const exportCsv=()=>{if(!canExport)return;auditExport('csv');
  const rows=[[tx('Rapport ventes','تقرير المبيعات'),tx('Période','الفترة'),label],[],[tx('Factures','الفواتير')],[tx('Numéro','الرقم'),tx('Date','التاريخ'),tx('Client','الزبون'),tx('Montant','المبلغ')],...filteredInvoices.map(i=>[i.number,i.date,customerName(i.customerId),i.total]),[],[tx('Encaissements','التحصيلات')],[tx('Date','التاريخ'),tx('Facture','الفاتورة'),tx('Mode','طريقة الدفع'),tx('Montant','المبلغ')],...filteredPayments.map(p=>[p.date,p.invoiceNumber,codeLabel(p.method,language),p.amount]),[],[tx('Produits','المنتجات')],[tx('Code','الرمز'),tx('Désignation','التسمية'),tx('Quantité','الكمية'),tx('Chiffre affaires','إجمالي الفواتير')],...products.map(p=>[p.code,p.name,p.quantity,p.revenue])];
  downloadText('soummam-rapport-ventes-'+today()+'.csv',buildCsv(rows),'text/csv;charset=utf-8');
 };
 const exportXlsx=()=>{if(!canExport)return;
  try{
   const bytes=buildXlsx({sheets:sections().map(s=>({name:s.name,title,headers:s.headers,rows:s.rows,rtl:ar}))});
   auditExport('xlsx');
   downloadBytes('soummam-rapport-ventes-'+today()+'.xlsx',bytes,XLSX_MIME);
   setNotice(tx('Fichier Excel (.xlsx) exporté.','تم تصدير ملف Excel ‏(.xlsx).'));
  }catch{setNotice(tx('Échec de l’export Excel.','تعذر تصدير ملف Excel.'));}
 };
 const exportPdf=async()=>{if(!canExport||exporting)return;setExporting(true);
  try{
   const html=buildReportHtml({title,language,generatedAt:today(),
    subtitle:tx('Période : ','الفترة: ')+label,
    footerNote:tx('Rapport opérationnel de ce poste de vente uniquement — pas un relevé comptable certifié.','تقرير تشغيلي لجهاز المبيعات هذا فقط — ليس كشفاً محاسبياً معتمداً.'),
    sections:sections().map(s=>({heading:s.name,headers:s.headers,
     rows:s.rows.map(row=>row.map((cell,index)=>typeof cell==='number'&&index===row.length-1&&row.length>2?money(cell):cell))}))});
   const result=await savePdfReport({html,reportKind:'sales-report',fileName:'soummam-rapport-ventes-'+today()+'.pdf',orientation:'portrait'});
   if(result.ok){
    if(result.method==='print-fallback')auditExport('pdf-print');
    setNotice(result.method==='desktop-pdf'?tx('PDF enregistré : '+result.fileName,'تم حفظ PDF: '+result.fileName):tx('Fenêtre d’impression ouverte : choisissez « Enregistrer au format PDF ».','فُتحت نافذة الطباعة: اختر «حفظ بتنسيق PDF».'));
   }else if(!result.canceled){
    setNotice(result.error==='export-not-allowed'?tx('Export réservé au propriétaire.','التصدير مخصص للمالك فقط.'):tx('Échec de l’export PDF.','تعذر تصدير PDF.'));
   }
  }catch{setNotice(tx('Échec de l’export PDF : rapport trop volumineux.','تعذر تصدير PDF: التقرير كبير جدًا.'));}
  finally{setExporting(false);}
 };
 const print=()=>window.print();
 return <LanguageBoundary language={language}><div className="reports-wrap">
  <div className="reports-toolbar"><div><b>{tx("Rapports commerciaux","التقارير التجارية")}</b><small>{tx("Analyse des données enregistrées sur ce poste de vente uniquement.","تحليل البيانات المسجلة على جهاز المبيعات هذا فقط.")}</small></div><label>{tx("Période","الفترة")}<select value={period} onChange={e=>setPeriod(e.target.value)}><option value="today">{tx("Aujourd’hui","اليوم")}</option><option value="month">{tx("Ce mois","هذا الشهر")}</option><option value="year">{tx("Cette année","هذه السنة")}</option><option value="all">{tx("Tout l’historique","كل السجل")}</option></select></label></div>
  <div className="reports-kpis">
   <article><Receipt/><small>Chiffre facturé · {label}</small><b>{money(totals.invoiced)}</b><em>{filteredInvoices.length} facture(s)</em></article>
   <article><Wallet/><small>Encaissements · {label}</small><b>{money(totals.collected)}</b><em>{filteredPayments.length} règlement(s)</em></article>
   <article><BarChart3/><small>{tx("Créances actuelles","الديون الحالية")}</small><b>{money(totals.openDebt)}</b><em>{tx("Toutes les factures","جميع الفواتير")}</em></article>
   <article><RotateCcw/><small>Avoirs · {label}</small><b>{money(totals.credit)}</b><em>{filteredCredits.length} avoir(s)</em></article>
   <article><Receipt/><small>{tx('Charges','المصاريف')} · {label}</small><b>{money(totals.charges)}</b><em>{tx('Exploitation + caisse','تشغيل + صندوق')}</em></article>
   <article><BarChart3/><small>{tx('Résultat net*','النتيجة الصافية*')} · {label}</small><b>{money(totals.net)}</b><em>{tx('* avant coût d’achat','* قبل تكلفة الشراء')}</em></article>
  </div>
  <div className="reports-actions">{canExport&&<button className="purchase-secondary" onClick={exportPdf} disabled={exporting}><FileText size={14}/> {tx('Exporter PDF','تصدير PDF')}</button>}{canExport&&<button className="purchase-secondary" onClick={exportXlsx}><FileSpreadsheet size={14}/> {tx('Exporter Excel XLSX','تصدير Excel XLSX')}</button>}{canExport&&<button className="purchase-secondary" onClick={exportCsv}><Download size={14}/> {tx('Exporter CSV','تصدير CSV')}</button>}<button className="purchase-primary" onClick={print}><Printer size={14}/> {tx('Imprimer le rapport','طباعة التقرير')}</button></div>
  {notice&&<div className="purchase-notice">{notice}</div>}
  <section className="purchase-panel"><h3><Package size={17}/> Top produits facturés</h3>{!products.length?<EmptyState>{tx("Aucune ligne de facture pour cette période.","لا توجد سطور فواتير خلال هذه الفترة.")}</EmptyState>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>{tx("Code","الرمز")}</th><th>{tx("Désignation","التسمية")}</th><th>{tx("Quantité facturée","الكمية المفوترة")}</th><th>{tx("Chiffre facturé","إجمالي الفواتير")}</th></tr></thead><tbody>{products.map(p=><tr key={p.code+'-'+p.name}><td>{p.code}</td><td><b>{p.name}</b></td><td>{p.quantity.toLocaleString('fr-FR')}</td><td>{money(p.revenue)}</td></tr>)}</tbody></table></div>}</section>
  <section className="purchase-panel"><h3><Wallet size={17}/> Clients par chiffre facturé</h3>{!clients.length?<EmptyState>{tx("Aucune facture pour cette période.","لا توجد فواتير خلال هذه الفترة.")}</EmptyState>:<div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>{tx("Client","العميل")}</th><th>{tx("Nombre de factures","عدد الفواتير")}</th><th>{tx("Total facturé","إجمالي المفوتر")}</th></tr></thead><tbody>{clients.map(c=><tr key={c.name}><td><b>{c.name}</b></td><td>{c.count}</td><td>{money(c.invoiced)}</td></tr>)}</tbody></table></div>}</section>
  <section className="purchase-panel"><h3><Truck size={17}/> Activité des tournées</h3><div className="reports-route-grid"><div><small>جولات</small><b>{routeStats.count}</b></div><div><small>زيارات</small><b>{routeStats.visits}</b></div><div><small>تم التسليم</small><b>{routeStats.delivered}</b></div><div><small>تسليم جزئي</small><b>{routeStats.partial}</b></div><div><small>تعذر التسليم</small><b>{routeStats.failed}</b></div><div><small>تحصيلات الجولات المسجلة</small><b>{money(routeStats.collected)}</b></div></div></section>
  <section className="purchase-panel"><h3><BarChart3 size={17}/> ملخص العمليات</h3><div className="reports-summary"><span>الطلبيات المسجلة: <b>{filteredOrders.length}</b></span><span>عمليات الإرجاع: <b>{filteredReturns.length}</b></span><span>إشعارات الدائن: <b>{filteredCredits.length}</b></span></div></section>
  <p className="purchase-footnote">تنبيه: هذا التقرير تشغيلي وليس كشفاً محاسبياً معتمداً. «الكمية المفوترة» لا تعني بالضرورة الكمية المسلّمة. تحصيلات الجولات لا تُجمع مع سجل التحصيلات المحاسبي لتجنب احتساب المبلغ مرتين. تكلفة الشراء وهامش الربح غير متاحين لأن قاعدة المشتريات مستقلة ولا توجد مزامنة بين الجهازين.</p>
 </div></LanguageBoundary>;
}