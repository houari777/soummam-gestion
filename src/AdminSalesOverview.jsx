import { useEffect, useState } from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import { BarChart3, FileText, Users, Wallet, ClipboardCheck } from 'lucide-react';

const read = key => {
  try { const value = JSON.parse(localStorage.getItem(key) || '[]'); return Array.isArray(value) ? value : []; }
  catch { return []; }
};
const money = value => Number(value || 0).toLocaleString('fr-FR', { maximumFractionDigits: 2 }) + ' DA';

export default function AdminSalesOverview({ language = 'ar' }) {
  const ar = language === 'ar';
  const tx = (fr, arabic) => ar ? arabic : fr;
  const [customers, setCustomers] = useState(() => read('soummam-replica-sales-customers-v1'));
  const [orders, setOrders] = useState(() => read('soummam-replica-sales-orders-v1'));
  const [invoices, setInvoices] = useState(() => read('soummam-replica-sales-invoices-v1'));
  const [payments, setPayments] = useState(() => read('soummam-replica-sales-payments-v1'));
  const [returns, setReturns] = useState(() => read('soummam-replica-sales-returns-v1'));
  const [creditNotes, setCreditNotes] = useState(() => read('soummam-replica-sales-credit-notes-v1'));
  const [creditApplications, setCreditApplications] = useState(() => read('soummam-replica-sales-credit-applications-v1'));
  const [cashEntries,setCashEntries] = useState(() => read('soummam-replica-sales-cash-ledger-v1'));
  const [cashSessions,setCashSessions] = useState(() => read('soummam-replica-sales-cash-sessions-v1'));
  const [inspections, setInspections] = useState([]);
  const [inspectionReturn, setInspectionReturn] = useState(null);
  const [inspectionDraft, setInspectionDraft] = useState([]);
  const [inspectionNotice, setInspectionNotice] = useState('');
  const [inspectionBusy, setInspectionBusy] = useState(false);

  useEffect(() => {
    const unsubscribe = window.soummamDesktop?.sync?.onProjectionUpdated?.(({ targetKey, value }) => {
      try {
        const parsed = value === null ? [] : JSON.parse(value);
        if (!Array.isArray(parsed)) return;
        if (targetKey === 'soummam-replica-sales-customers-v1') setCustomers(parsed);
        if (targetKey === 'soummam-replica-sales-orders-v1') setOrders(parsed);
        if (targetKey === 'soummam-replica-sales-invoices-v1') setInvoices(parsed);
        if (targetKey === 'soummam-replica-sales-payments-v1') setPayments(parsed);
        if (targetKey === 'soummam-replica-sales-returns-v1') setReturns(parsed);
        if (targetKey === 'soummam-replica-sales-credit-notes-v1') setCreditNotes(parsed);
        if (targetKey === 'soummam-replica-sales-credit-applications-v1') setCreditApplications(parsed);
        if (targetKey === 'soummam-replica-sales-cash-ledger-v1') setCashEntries(parsed);
        if (targetKey === 'soummam-replica-sales-cash-sessions-v1') setCashSessions(parsed);
      } catch (error) { console.error('[SOUMMAM] Invalid sales management projection:', error); }
    });
    return () => unsubscribe?.();
  }, []);

  useEffect(() => {
    let active=true;
    window.soummamDesktop?.inventory?.customerReturnInspections?.(500)
      .then(rows=>{if(active&&Array.isArray(rows))setInspections(rows);})
      .catch(error=>console.error('[SOUMMAM] Customer return inspection history unavailable:',error));
    return ()=>{active=false;};
  }, []);

  const beginInspection = row => {
    setInspectionReturn(row);
    setInspectionDraft((row.lines||[]).map((line,index)=>({
      lineIndex:index,invoiceLineIndex:Number.isInteger(Number(line.lineIndex))?Number(line.lineIndex):index,
      code:String(line.code||''),name:String(line.name||''),
      returnedQuantity:Number(line.quantity)||0,
      acceptedQuantity:Number(line.quantity)||0,rejectedQuantity:0,
      unitCostMinor:'',lotNumber:'CR-'+String(row.number||row.id).replace(/[^A-Za-z0-9-]/g,'-')+'-'+index,
      expiryDate:''
    })));
    setInspectionNotice('');
  };
  const updateInspectionLine = (index,field,value) => setInspectionDraft(current=>current.map((line,i)=>i===index?{...line,[field]:value}:line));
  const submitInspection = async () => {
    if(!inspectionReturn||!window.soummamDesktop?.inventory?.inspectCustomerReturn)return;
    for(const line of inspectionDraft){
      const accepted=Number(line.acceptedQuantity),rejected=Number(line.rejectedQuantity);
      if(!Number.isFinite(accepted)||!Number.isFinite(rejected)||accepted<0||rejected<0||
        Math.abs(accepted+rejected-line.returnedQuantity)>1e-8){
        setInspectionNotice(tx('Accepted + rejected quantities must equal the returned quantity for every item.','يجب أن يساوي مجموع المقبول والمرفوض كمية كل مادة مرتجعة.'));return;
      }
      if(accepted>0&&(String(line.unitCostMinor??'').trim()===''||!Number.isSafeInteger(Number(line.unitCostMinor))||Number(line.unitCostMinor)<0)){
        setInspectionNotice(tx('Enter the unit purchase cost in centimes for every accepted item.','أدخل تكلفة الوحدة بالسنتيم لكل مادة مقبولة.'));return;
      }
    }
    setInspectionBusy(true);setInspectionNotice('');
    try{
      const result=await window.soummamDesktop.inventory.inspectCustomerReturn({
        returnId:String(inspectionReturn.id),returnNumber:String(inspectionReturn.number),
        documentDate:new Date().toISOString().slice(0,10),notes:'Physical inspection of customer return',
        lines:inspectionDraft.map(line=>({...line,acceptedQuantity:Number(line.acceptedQuantity),rejectedQuantity:Number(line.rejectedQuantity),unitCostMinor:Number(line.unitCostMinor||0)}))
      });
      const rows=await window.soummamDesktop.inventory.customerReturnInspections(500);
      setInspections(rows);
      setInspectionNotice(result.alreadyInspected?tx('This return was already inspected; no stock was added again.','سبق فحص هذا الإرجاع ولم تتم إضافة المخزون مرة أخرى.'):
        tx('Inspection saved. Accepted quantities entered the Administration inventory; rejected quantities were recorded without stock entry.','تم حفظ الفحص. أُدخلت الكميات المقبولة إلى مخزون الإدارة وسُجلت المرفوضة دون إضافتها للمخزون.'));
      setInspectionReturn(null);setInspectionDraft([]);
    }catch(error){setInspectionNotice(tx('Could not save inspection: ','تعذر حفظ الفحص: ')+String(error?.message||error));}
    finally{setInspectionBusy(false);}
  };

  const billed = invoices.reduce((sum, invoice) => sum + Number(invoice.total || 0), 0);
  const collected = payments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
  const recent = [...invoices].sort((a, b) => String(b.createdAt || b.date || '').localeCompare(String(a.createdAt || a.date || ''))).slice(0, 12);

  return <LanguageBoundary language={language}>
    <div className="purchase-wrap">
      <div className="purchase-notice"><BarChart3 size={16}/><span>{tx('Vue de gestion en lecture seule : les données commerciales restent la propriété du poste Ventes. Les montants affichés proviennent des instantanés synchronisés.', 'عرض إداري للقراءة فقط: تبقى البيانات التجارية ملكاً لجهاز المبيعات. المبالغ المعروضة مأخوذة من النسخ المتزامنة.')}</span></div>
      <section className="billing-kpis">
        <div><small>{tx('Clients synchronisés','الزبائن المتزامنون')}</small><b>{customers.length}</b><Users size={18}/></div>
        <div><small>{tx('Commandes reçues','الطلبيات المستلمة')}</small><b>{orders.length}</b><FileText size={18}/></div>
        <div><small>{tx('Total facturé','إجمالي الفواتير')}</small><b>{money(billed)}</b><BarChart3 size={18}/></div>
        <div><small>{tx('Total encaissé','إجمالي التحصيل')}</small><b>{money(collected)}</b><Wallet size={18}/></div>
      </section>
      <section className="billing-kpis">
        <div><small>{tx('Cash register entries','حركات الصندوق')}</small><b>{cashEntries.length}</b><Wallet size={18}/></div>
        <div><small>{tx('Cash sessions','جلسات الصندوق')}</small><b>{cashSessions.length}</b><ClipboardCheck size={18}/></div>
      </section>
      <section className="purchase-panel">
        <div className="purchase-list-head"><h3>{tx('Cash register session summaries','ملخص جلسات الصندوق')}</h3><span>{cashSessions.length} {tx('sessions','جلسة')}</span></div>
        {!cashSessions.length?<p className="purchase-empty">{tx('No cash session summaries received yet.','لم تصل ملخصات جلسات الصندوق بعد.')}</p>:
          <div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>{tx('Opened','الفتح')}</th><th>{tx('Closed','الإغلاق')}</th><th>{tx('Opening float','الرصيد الافتتاحي')}</th><th>{tx('Expected cash','النقد المتوقع')}</th><th>{tx('Counted cash','النقد الفعلي')}</th><th>{tx('Difference','الفرق')}</th><th>{tx('Status','الحالة')}</th></tr></thead><tbody>{[...cashSessions].slice(0,30).map(s=><tr key={s.id}><td>{s.openedAt}</td><td>{s.closedAt||'—'}</td><td>{money(Number(s.openingMinor||0)/100)}</td><td>{s.expectedMinor===null||s.expectedMinor===undefined?'—':money(Number(s.expectedMinor)/100)}</td><td>{s.countedMinor===null||s.countedMinor===undefined?'—':money(Number(s.countedMinor)/100)}</td><td>{s.countedMinor===null||s.countedMinor===undefined?'—':money((Number(s.countedMinor)-Number(s.expectedMinor||0))/100)}</td><td>{s.closedAt?tx('Closed','مغلقة'):tx('Open','مفتوحة')}</td></tr>)}</tbody></table></div>}
      </section>
      <section className="purchase-panel">
        <div className="purchase-list-head"><h3>{tx('Synchronized cash register ledger','دفتر الصندوق المتزامن')}</h3><span>{cashEntries.length} {tx('entries','قيد')}</span></div>
        {!cashEntries.length?<p className="purchase-empty">{tx('No cash ledger entries received yet.','لم تصل قيود صندوق بعد.')}</p>:
          <div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>{tx('Date','التاريخ')}</th><th>{tx('Type','النوع')}</th><th>{tx('Invoice','الفاتورة')}</th><th>{tx('Customer ID','معرف الزبون')}</th><th>{tx('Method','الطريقة')}</th><th>{tx('Amount','المبلغ')}</th><th>{tx('Reference','المرجع')}</th></tr></thead><tbody>{[...cashEntries].slice(0,100).map(e=><tr key={e.id}><td>{e.date}</td><td>{e.type==='REVERSAL'?tx('Cash refund','رد نقدي'):e.type==='CORRECTION'?tx('Payment correction','تصحيح قيد'):tx('Collection','تحصيل')}</td><td>{e.invoiceNumber}</td><td>{e.customerId}</td><td>{e.method}</td><td><b>{e.type==='COLLECTION'?'+':'−'}{money(e.amount)}</b></td><td>{e.reference||e.reversesEntryId||'—'}</td></tr>)}</tbody></table></div>}
      </section>
      <section className="purchase-panel">
        <div className="purchase-list-head"><h3>{tx('Dernières factures commerciales','أحدث الفواتير التجارية')}</h3><span>{invoices.length} {tx('factures','فاتورة')}</span></div>
        {!recent.length ? <p className="purchase-empty">{tx('Aucune facture reçue. Associez les deux postes et lancez une synchronisation.', 'لم تصل أي فاتورة بعد. اربط الجهازين ثم ابدأ المزامنة.')}</p> :
          <div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>{tx('Facture','الفاتورة')}</th><th>{tx('Date','التاريخ')}</th><th>{tx('Client ID','معرف الزبون')}</th><th>{tx('Montant','المبلغ')}</th><th>{tx('État','الحالة')}</th></tr></thead><tbody>{recent.map(invoice=><tr key={invoice.id}><td><b>{invoice.number || '—'}</b></td><td>{invoice.date || '—'}</td><td>{invoice.customerId || '—'}</td><td><b>{money(invoice.total)}</b></td><td>{invoice.status || '—'}</td></tr>)}</tbody></table></div>}
      </section>
      <section className="billing-kpis">
        <div><small>{tx('Retours clients reçus','مرتجعات الزبائن المستلمة')}</small><b>{returns.length}</b><FileText size={18}/></div>
        <div><small>{tx('Total des avoirs','إجمالي إشعارات الدائن')}</small><b>{money(creditNotes.reduce((sum,row)=>sum+Number(row.total||0),0))}</b><Wallet size={18}/></div>
      </section>
      <section className="purchase-panel">
        <div className="purchase-list-head"><h3>{tx('Customer credit allocations','تسويات إشعارات الدائن')}</h3><span>{creditApplications.length} {tx('allocations','تسوية')}</span></div>
        {!creditApplications.length?<p className="purchase-empty">{tx('No credit allocations received.','لم تصل تسويات أرصدة دائنة بعد.')}</p>:
          <div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>{tx('Date','التاريخ')}</th><th>{tx('Customer','الزبون')}</th><th>{tx('Credit note','إشعار الدائن')}</th><th>{tx('Target invoice','الفاتورة المستفيدة')}</th><th>{tx('Amount','المبلغ')}</th><th>{tx('Reference','المرجع')}</th></tr></thead><tbody>
            {[...creditApplications].sort((a,b)=>String(b.date||'').localeCompare(String(a.date||''))).slice(0,50).map(row=><tr key={row.id}><td>{row.date||'—'}</td><td>{customers.find(c=>String(c.id)===String(row.customerId))?.name||row.customerId||'—'}</td><td>{row.creditNumber||'—'}</td><td>{row.targetInvoiceNumber||'—'}</td><td><b>{money(row.amount)}</b></td><td>{row.reference||'—'}</td></tr>)}
          </tbody></table></div>}
      </section>
      <section className="purchase-panel">
        <div className="purchase-list-head"><h3>{tx('Retours clients à contrôler','مرتجعات الزبائن للمراجعة والفحص')}</h3><span>{returns.length} {tx('retours','إرجاع')}</span></div>
        {!returns.length ? <p className="purchase-empty">{tx('Aucun retour client synchronisé.','لا توجد مرتجعات زبائن متزامنة بعد.')}</p> :
          <div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>{tx('N° retour','رقم الإرجاع')}</th><th>{tx('Date','التاريخ')}</th><th>{tx('Client','الزبون')}</th><th>{tx('Facture','الفاتورة')}</th><th>{tx('Articles','المواد')}</th><th>{tx('Avoir','إشعار دائن')}</th><th>{tx('Contrôle stock','حالة المخزون')}</th><th>{tx('Action','الإجراء')}</th></tr></thead><tbody>
            {[...returns].sort((a,b)=>String(b.createdAt||b.date||'').localeCompare(String(a.createdAt||a.date||''))).slice(0,30).map(row=>{
              const client=customers.find(item=>String(item.id)===String(row.customerId));
              const credit=creditNotes.find(item=>String(item.returnId)===String(row.id));
              const inspection=inspections.find(item=>String(item.returnId)===String(row.id));
              return <tr key={row.id}><td><b>{row.number||'—'}</b></td><td>{row.date||'—'}</td><td>{client?.name||row.customerId||'—'}</td><td>{row.invoiceNumber||'—'}</td><td>{(row.lines||[]).map(line=>line.name+' × '+line.quantity).join('، ')}</td><td>{credit?money(credit.total):'—'}</td><td>{inspection?tx('Inspected','تم الفحص')+' · '+inspection.acceptedQuantity+'/'+(inspection.acceptedQuantity+inspection.rejectedQuantity):tx('Pending','بانتظار الفحص')}</td><td>{inspection?<span>{tx('Completed','مكتمل')}</span>:<button type="button" className="purchase-button" onClick={()=>beginInspection(row)}><ClipboardCheck size={15}/>{tx('Inspect','فحص')}</button>}</td></tr>;
            })}
          </tbody></table></div>}
      </section>
      {inspectionReturn&&<section className="purchase-panel">
        <div className="purchase-list-head"><h3>{tx('Physical inspection','الفحص الفعلي للمرتجع')} · {inspectionReturn.number}</h3><button type="button" className="purchase-button" onClick={()=>{setInspectionReturn(null);setInspectionDraft([]);}}>{tx('Cancel','إلغاء')}</button></div>
        <p className="purchase-footnote">{tx('For each line, accepted + rejected must equal the returned quantity. Accepted goods create a receipt lot; rejected goods are recorded but never added to stock. Enter unit cost in centimes.','لكل مادة يجب أن يساوي المقبول + المرفوض الكمية المرتجعة. المواد المقبولة تنشئ دفعة استلام، والمرفوضة تسجل دون دخول المخزون. أدخل تكلفة الوحدة بالسنتيم.')}</p>
        <div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>{tx('Item','المادة')}</th><th>{tx('Returned','المرتجع')}</th><th>{tx('Accepted','المقبول')}</th><th>{tx('Rejected','المرفوض')}</th><th>{tx('Unit cost (centimes)','التكلفة (سنتيم)')}</th><th>{tx('Lot','رقم الدفعة')}</th><th>{tx('Expiry','الصلاحية')}</th></tr></thead><tbody>
        {inspectionDraft.map((line,index)=><tr key={line.lineIndex}><td><b>{line.name}</b><small>{line.code}</small></td><td>{line.returnedQuantity}</td>
          <td><input aria-label="Accepted quantity" type="number" min="0" max={line.returnedQuantity} step="0.001" value={line.acceptedQuantity} onChange={e=>updateInspectionLine(index,'acceptedQuantity',e.target.value)} style={{width:86}}/></td>
          <td><input aria-label="Rejected quantity" type="number" min="0" max={line.returnedQuantity} step="0.001" value={line.rejectedQuantity} onChange={e=>updateInspectionLine(index,'rejectedQuantity',e.target.value)} style={{width:86}}/></td>
          <td><input aria-label="Unit cost in centimes" type="number" min="0" step="1" value={line.unitCostMinor} onChange={e=>updateInspectionLine(index,'unitCostMinor',e.target.value)} style={{width:110}}/></td>
          <td><input aria-label="Lot number" type="text" value={line.lotNumber} onChange={e=>updateInspectionLine(index,'lotNumber',e.target.value)} style={{width:140}}/></td>
          <td><input aria-label="Expiry date" type="date" value={line.expiryDate} onChange={e=>updateInspectionLine(index,'expiryDate',e.target.value)} /></td>
        </tr>)}
        </tbody></table></div>
        <div className="purchase-actions"><button type="button" className="purchase-button primary" disabled={inspectionBusy} onClick={submitInspection}>{inspectionBusy?tx('Saving…','جارٍ الحفظ…'):tx('Confirm inspection','اعتماد الفحص وإدخال المقبول')}</button></div>
      </section>}
      {inspectionNotice&&<div className="purchase-notice">{inspectionNotice}</div>}
      <p className="purchase-footnote">{tx('Cette page ne permet pas de modifier une facture, un paiement ou un retour. Les retours reçus ne réintègrent pas le stock avant contrôle physique et validation sur le poste Administration.', 'هذه الصفحة لا تسمح بتعديل الفواتير أو التحصيلات أو المرتجعات. لا تعود المنتجات إلى المخزون قبل فحصها فعلياً واعتمادها من جهاز الإدارة.')}</p>
    </div>
  </LanguageBoundary>;
}
