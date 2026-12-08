import { useEffect, useState } from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import { BarChart3, FileText, Users, Wallet } from 'lucide-react';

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

  useEffect(() => {
    const unsubscribe = window.soummamDesktop?.sync?.onProjectionUpdated?.(({ targetKey, value }) => {
      try {
        const parsed = value === null ? [] : JSON.parse(value);
        if (!Array.isArray(parsed)) return;
        if (targetKey === 'soummam-replica-sales-customers-v1') setCustomers(parsed);
        if (targetKey === 'soummam-replica-sales-orders-v1') setOrders(parsed);
        if (targetKey === 'soummam-replica-sales-invoices-v1') setInvoices(parsed);
        if (targetKey === 'soummam-replica-sales-payments-v1') setPayments(parsed);
      } catch (error) { console.error('[SOUMMAM] Invalid sales management projection:', error); }
    });
    return () => unsubscribe?.();
  }, []);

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
      <section className="purchase-panel">
        <div className="purchase-list-head"><h3>{tx('Dernières factures commerciales','أحدث الفواتير التجارية')}</h3><span>{invoices.length} {tx('factures','فاتورة')}</span></div>
        {!recent.length ? <p className="purchase-empty">{tx('Aucune facture reçue. Associez les deux postes et lancez une synchronisation.', 'لم تصل أي فاتورة بعد. اربط الجهازين ثم ابدأ المزامنة.')}</p> :
          <div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>{tx('Facture','الفاتورة')}</th><th>{tx('Date','التاريخ')}</th><th>{tx('Client ID','معرف الزبون')}</th><th>{tx('Montant','المبلغ')}</th><th>{tx('État','الحالة')}</th></tr></thead><tbody>{recent.map(invoice=><tr key={invoice.id}><td><b>{invoice.number || '—'}</b></td><td>{invoice.date || '—'}</td><td>{invoice.customerId || '—'}</td><td><b>{money(invoice.total)}</b></td><td>{invoice.status || '—'}</td></tr>)}</tbody></table></div>}
      </section>
      <p className="purchase-footnote">{tx('Cette page ne permet pas de modifier une facture, un paiement ou un compte client. Toute correction doit être réalisée sur le poste Ventes puis synchronisée.', 'هذه الصفحة لا تسمح بتعديل الفواتير أو التحصيلات أو حسابات الزبائن. يجب إجراء التصحيح من جهاز المبيعات ثم مزامنته.')}</p>
    </div>
  </LanguageBoundary>;
}
