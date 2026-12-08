import { useState } from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import { Plus, Trash2, Save, ShoppingCart, AlertTriangle } from 'lucide-react';

const read = key => {
  try { const value = JSON.parse(localStorage.getItem(key) || '[]'); return Array.isArray(value) ? value : []; }
  catch { return []; }
};
const today = () => new Date().toISOString().slice(0, 10);
const money = n => Number(n || 0).toLocaleString('fr-FR', { maximumFractionDigits: 2 }) + ' DA';
const blankLine = () => ({ code: '', name: '', quantity: '1', price: '' });

export default function CounterSales({ language = 'ar' }) {
  const ar = language === 'ar';
  const tx = (fr, arText) => ar ? arText : fr;
  const [customers] = useState(() => read('soummam-sales-customers-v1'));
  const [invoices, setInvoices] = useState(() => read('soummam-sales-invoices-v1'));
  const [lines, setLines] = useState([blankLine()]);
  const [customerId, setCustomerId] = useState('');
  const [date, setDate] = useState(today());
  const [reference, setReference] = useState('');
  const [notice, setNotice] = useState('');
  const total = lines.reduce((sum, line) => sum + (Number(line.quantity) || 0) * (Number(line.price) || 0), 0);
  const updateLine = (index, field, value) => setLines(rows => rows.map((row, i) => i === index ? { ...row, [field]: value } : row));

  const save = () => {
    if (!lines.length || lines.some(line => !line.code.trim() || !line.name.trim() || !Number.isFinite(Number(line.quantity)) || Number(line.quantity) <= 0 || line.price === '' || !Number.isFinite(Number(line.price)) || Number(line.price) < 0)) {
      setNotice(tx('Complétez le code, la désignation, la quantité et le prix de chaque ligne.', 'أكمل الرمز والتسمية والكمية والسعر لكل سطر.'));
      return;
    }
    const day = date.replaceAll('-', '');
    const prefix = 'POS-' + day + '-';
    const nextNumber = String(Math.max(0, ...invoices.filter(x => String(x.number || '').startsWith(prefix)).map(x => Number(String(x.number).slice(prefix.length)) || 0)) + 1).padStart(3, '0');
    const invoice = {
      id: Date.now(),
      number: prefix + nextNumber,
      orderId: null,
      orderNumber: reference.trim() || 'VENTE COMPTOIR',
      date,
      customerId: customerId || null,
      lines: lines.map(line => ({ ...line, quantity: Number(line.quantity), price: Number(line.price) })),
      total,
      status: 'Émise',
      source: 'counter',
      createdAt: new Date().toISOString()
    };
    try {
      const next = [invoice, ...invoices];
      localStorage.setItem('soummam-sales-invoices-v1', JSON.stringify(next));
      setInvoices(next);
      setLines([blankLine()]);
      setCustomerId('');
      setReference('');
      setNotice(tx('Vente enregistrée : ' + invoice.number + '. Passez au module Factures pour imprimer ou au module Encaissements pour enregistrer le paiement.', 'تم تسجيل البيع: ' + invoice.number + '. انتقل إلى الفواتير للطباعة أو التحصيل لتسجيل الدفع.'));
    } catch {
      setNotice(tx('Échec de sauvegarde locale.', 'تعذر حفظ البيع محلياً.'));
    }
  };

  return <LanguageBoundary language={language}><div className="purchase-wrap">
    <div className="purchase-notice"><AlertTriangle size={16}/><span>{notice || tx('La vente comptoir crée une facture locale. Le stock du poste Administration n’est pas décrémenté automatiquement.', 'البيع المباشر ينشئ فاتورة محلية. لا يتم خصم المخزون على جهاز الإدارة تلقائياً.')}</span></div>
    <section className="purchase-panel">
      <h3><ShoppingCart size={17}/>{tx('Nouvelle vente comptoir', 'تسجيل بيع مباشر')}</h3>
      <div className="purchase-fields">
        <label>{tx('Date', 'التاريخ')}<input type="date" value={date} onChange={e => setDate(e.target.value)}/></label>
        <label>{tx('Client (facultatif)', 'الزبون (اختياري)')}<select value={customerId} onChange={e => setCustomerId(e.target.value)}><option value="">{tx('Vente comptant / client divers', 'بيع نقدي / زبون متنوع')}</option>{customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label>{tx('Référence / remarque', 'مرجع / ملاحظة')}<input value={reference} onChange={e => setReference(e.target.value)} maxLength={120}/></label>
      </div>
      <h4>{tx('Articles vendus', 'المنتجات المباعة')}</h4>
      <div className="purchase-line-head"><span>{tx('Code', 'الرمز')}</span><span>{tx('Désignation', 'التسمية')}</span><span>{tx('Quantité', 'الكمية')}</span><span>{tx('Prix unitaire DA', 'سعر الوحدة دج')}</span><span></span></div>
      {lines.map((line, index) => <div className="purchase-line counter-line" key={index}>
        <input value={line.code} onChange={e => updateLine(index, 'code', e.target.value)} placeholder={tx('Code article', 'رمز المنتج')}/>
        <input value={line.name} onChange={e => updateLine(index, 'name', e.target.value)} placeholder={tx('Désignation', 'التسمية')}/>
        <input type="number" min="0.01" step="0.01" value={line.quantity} onChange={e => updateLine(index, 'quantity', e.target.value)}/>
        <input type="number" min="0" step="0.01" value={line.price} onChange={e => updateLine(index, 'price', e.target.value)} placeholder={tx('Prix', 'السعر')}/>
        <button className="purchase-delete" onClick={() => setLines(rows => rows.filter((_, i) => i !== index))} aria-label={tx('Supprimer la ligne', 'حذف السطر')}><Trash2 size={15}/></button>
      </div>)}
      <div className="purchase-line-footer">
        <button className="purchase-secondary" onClick={() => setLines(rows => [...rows, blankLine()])}><Plus size={15}/>{tx('Ajouter un article', 'إضافة منتج')}</button>
        <b>{tx('Total', 'المجموع')}: {money(total)}</b>
        <button className="purchase-primary" onClick={save}><Save size={15}/>{tx('Enregistrer la vente', 'حفظ البيع')}</button>
      </div>
    </section>
    <section className="purchase-panel">
      <div className="purchase-list-head"><h3>{tx('Dernières ventes comptoir', 'أحدث المبيعات المباشرة')}</h3></div>
      {!invoices.some(x => x.source === 'counter') ? <p className="purchase-empty">{tx('Aucune vente comptoir enregistrée.', 'لا توجد مبيعات مباشرة مسجلة.')}</p> :
        <div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>{tx('Facture', 'الفاتورة')}</th><th>{tx('Date', 'التاريخ')}</th><th>{tx('Client', 'الزبون')}</th><th>{tx('Articles', 'المنتجات')}</th><th>{tx('Total', 'المجموع')}</th></tr></thead><tbody>{invoices.filter(x => x.source === 'counter').slice(0, 12).map(invoice => <tr key={invoice.id}><td><b>{invoice.number}</b></td><td>{invoice.date}</td><td>{customers.find(c => String(c.id) === String(invoice.customerId))?.name || tx('Client divers', 'زبون متنوع')}</td><td>{invoice.lines?.length || 0}</td><td>{money(invoice.total)}</td></tr>)}</tbody></table></div>}
    </section>
    <p className="purchase-footnote">{tx('Le numéro est généré à partir de la date et du dernier numéro local. Vérifiez la numérotation et les règles de facturation applicables avant utilisation officielle.', 'يتم توليد الرقم حسب التاريخ وآخر رقم محلي. تحقق من الترقيم والقواعد القانونية للفوترة قبل الاستعمال الرسمي.')}</p>
  </div></LanguageBoundary>;
}
