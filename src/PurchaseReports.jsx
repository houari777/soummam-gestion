import { useMemo, useState } from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import { BarChart3, Boxes, FileText, AlertTriangle, CalendarDays, Download } from 'lucide-react';

const read = key => {
  try { const value = JSON.parse(localStorage.getItem(key) || '[]'); return Array.isArray(value) ? value : []; }
  catch { return []; }
};
const money = n => Number(n || 0).toLocaleString('fr-FR', { maximumFractionDigits: 2 }) + ' DA';

export default function PurchaseReports({ language = 'ar' }) {
  const ar = language === 'ar';
  const tx = (fr, arText) => ar ? arText : fr;
  const [invoices] = useState(() => read('soummam-purchase-invoices-v1'));
  const [lots] = useState(() => read('soummam-stock-lots-v1'));
  const [movements] = useState(() => read('soummam-stock-movements-v1'));
  const [products] = useState(() => read('soummam-nomenclature-v1'));
  const [suppliers] = useState(() => read('soummam-suppliers-v1'));
  const today = new Date();
  const todayKey = today.toISOString().slice(0, 10);
  const soonKey = new Date(today.getTime() + 30 * 86400000).toISOString().slice(0, 10);
  const metrics = useMemo(() => {
    const received = invoices.filter(x => x.status === 'Réceptionnée');
    const outstanding = invoices.filter(x => !['Réceptionnée', 'Annulée'].includes(x.status));
    const expired = lots.filter(x => x.expiry && x.expiry < todayKey && Number(x.remaining) > 0);
    const expiring = lots.filter(x => x.expiry && x.expiry >= todayKey && x.expiry <= soonKey && Number(x.remaining) > 0);
    const qty = lots.reduce((sum, x) => sum + Math.max(0, Number(x.remaining) || 0), 0);
    const value = lots.reduce((sum, x) => sum + Math.max(0, Number(x.remaining) || 0) * Math.max(0, Number(x.unitPrice) || 0), 0);
    return { received, outstanding, expired, expiring, qty, value };
  }, [invoices, lots, todayKey, soonKey]);

  const supplierTotals = useMemo(() => {
    const map = new Map();
    for (const invoice of invoices) {
      const name = suppliers.find(x => String(x.id) === String(invoice.supplierId))?.name || invoice.supplier || invoice.supplierName || 'Fournisseur non renseigné';
      const row = map.get(name) || { name, count: 0, total: 0, received: 0 };
      row.count += 1;
      row.total += Number(invoice.total || 0);
      if (invoice.status === 'Réceptionnée') row.received += Number(invoice.total || 0);
      map.set(name, row);
    }
    return [...map.values()].sort((a, b) => b.total - a.total);
  }, [invoices, suppliers]);

  const exportCsv = () => {
    const rows = [['Fournisseur', 'Factures', 'Total DA', 'Réceptionné DA'], ...supplierTotals.map(x => [x.name, x.count, x.total, x.received])];
    const csv = rows.map(row => row.map(value => '"' + String(value ?? '').replaceAll('"', '""') + '"').join(';')).join('\n');
    const url = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = 'soummam-rapport-achats.csv'; a.click(); URL.revokeObjectURL(url);
  };

  const cards = [
    [tx('Factures fournisseurs', 'فواتير الموردين'), invoices.length, FileText],
    [tx('Factures réceptionnées', 'الفواتير المستلمة'), metrics.received.length, Boxes],
    [tx('Valeur du stock par coût d’achat', 'قيمة المخزون بسعر الشراء'), money(metrics.value), BarChart3],
    [tx('Quantité restante (unités de saisie)', 'الكمية المتبقية حسب وحدات الإدخال'), metrics.qty.toLocaleString('fr-FR'), Boxes],
    [tx('Lots expirés avec reliquat', 'دفعات منتهية الصلاحية'), metrics.expired.length, AlertTriangle],
    [tx('Lots expirant sous 30 jours', 'دفعات تنتهي خلال 30 يوماً'), metrics.expiring.length, CalendarDays]
  ];

  return <LanguageBoundary language={language}><div className="purchase-wrap">
    <div className="purchase-notice"><BarChart3 size={16}/><span>{tx('Rapport calculé à partir des factures et lots enregistrés sur ce poste. Vérifiez les unités et les documents source.', 'تقرير محسوب من الفواتير والدفعات المسجلة على هذا الجهاز. تحقق من الوحدات والوثائق الأصلية.')}</span></div>
    <section className="stats-grid purchase-report-grid">{cards.map(([label, value, Icon]) => <article className="stat-card" key={label}><div className="stat-icon"><Icon size={18}/></div><div className="stat-label">{label}</div><div className="stat-value">{value}</div></article>)}</section>
    <section className="purchase-panel">
      <div className="purchase-list-head"><h3>{tx('Synthèse par fournisseur', 'ملخص حسب المورد')}</h3><button className="purchase-secondary" onClick={exportCsv}><Download size={15}/>{tx('Exporter CSV', 'تصدير CSV')}</button></div>
      {!supplierTotals.length ? <p className="purchase-empty">{tx('Aucune facture à analyser.', 'لا توجد فواتير لتحليلها.')}</p> :
        <div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>{tx('Fournisseur', 'المورد')}</th><th>{tx('Factures', 'الفواتير')}</th><th>{tx('Total enregistré', 'المجموع المسجل')}</th><th>{tx('Montant réceptionné', 'المبلغ المستلم')}</th></tr></thead><tbody>{supplierTotals.map(row => <tr key={row.name}><td><b>{row.name}</b></td><td>{row.count}</td><td>{money(row.total)}</td><td>{money(row.received)}</td></tr>)}</tbody></table></div>}
    </section>
    <section className="purchase-panel">
      <div className="purchase-list-head"><h3>{tx('Lots à surveiller', 'الدفعات التي تحتاج متابعة')}</h3></div>
      {!metrics.expired.length && !metrics.expiring.length ? <p className="purchase-empty">{tx('Aucun lot expiré ou proche de la péremption selon les dates saisies.', 'لا توجد دفعات منتهية أو قريبة الانتهاء حسب التواريخ المدخلة.')}</p> :
        <div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>{tx('Article', 'المنتج')}</th><th>{tx('Code', 'الرمز')}</th><th>{tx('Lot', 'الدفعة')}</th><th>{tx('Expiration', 'تاريخ الانتهاء')}</th><th>{tx('Reste', 'المتبقي')}</th><th>{tx('État', 'الحالة')}</th></tr></thead><tbody>{[...metrics.expired, ...metrics.expiring].map(lot => <tr key={lot.id}><td>{lot.name}</td><td>{lot.code}</td><td>{lot.lot || '—'}</td><td>{lot.expiry}</td><td>{lot.remaining}</td><td><span className={'purchase-status ' + (lot.expiry < todayKey ? 'pending' : 'checked')}>{lot.expiry < todayKey ? tx('Expiré', 'منتهي') : tx('À surveiller', 'قريب الانتهاء')}</span></td></tr>)}</tbody></table></div>}
    </section>
    <p className="purchase-footnote">{tx('Les indicateurs dépendent de la qualité des dates et quantités saisies. Les stocks négatifs, unités de conditionnement et valorisations doivent être contrôlés avant toute clôture.', 'تعتمد المؤشرات على دقة التواريخ والكميات المدخلة. يجب مراجعة المخزون ووحدات التعبئة والتقييم قبل أي إقفال.')}</p>
  </div></LanguageBoundary>;
}
