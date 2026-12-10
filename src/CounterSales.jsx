import { useEffect, useState } from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import { Plus, Trash2, Save, ShoppingCart, AlertTriangle, PackageCheck } from 'lucide-react';
import { findSalesCatalogProduct, normalizeSalesCatalog, prepareCounterSaleLines } from './sales-catalog.js';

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
  const [catalog, setCatalog] = useState(() => normalizeSalesCatalog(read('soummam-shared-catalog-v1')));
  const [lines, setLines] = useState([blankLine()]);
  const [customerId, setCustomerId] = useState('');
  const [date, setDate] = useState(today());
  const [reference, setReference] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    const unsubscribe = window.soummamDesktop?.sync?.onProjectionUpdated?.(({ targetKey, value }) => {
      if (targetKey !== 'soummam-shared-catalog-v1') return;
      try { setCatalog(normalizeSalesCatalog(value === null ? [] : JSON.parse(value))); }
      catch { setCatalog([]); setNotice(tx('Le catalogue synchronisé est invalide. Relancez la synchronisation depuis Administration.', 'قائمة المنتجات المتزامنة غير صالحة. أعد المزامنة من جهاز الإدارة.')); }
    });
    return () => unsubscribe?.();
  }, []);
  const total = lines.reduce((sum, line) => sum + (Number(line.quantity) || 0) * (findSalesCatalogProduct(catalog, line.code)?.salePrice || 0), 0);
  const updateLine = (index, field, value) => setLines(rows => rows.map((row, i) => i === index ? { ...row, [field]: value } : row));
  const updateProductCode = (index, value) => {
    const product = findSalesCatalogProduct(catalog, value);
    setLines(rows => rows.map((row, i) => i === index ? {
      ...row, code: product ? product.code : value, name: product?.name || '', price: product ? String(product.salePrice) : ''
    } : row));
    setNotice(product ? tx('Article sélectionné depuis le catalogue approuvé : ', 'تم اختيار المنتج من الكتالوج المعتمد: ') + product.name : value.trim() ? tx('Code non reconnu dans le catalogue synchronisé.', 'الرمز غير موجود في قائمة المنتجات المتزامنة.') : '');
  };

  const save = () => {
    let saleLines;
    try { saleLines = prepareCounterSaleLines(lines, catalog); }
    catch (error) { setNotice(tx('Vente refusée : ', 'تم رفض البيع: ') + String(error?.message || error)); return; }
    const saleTotal = saleLines.reduce((sum, line) => sum + line.quantity * line.price, 0);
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
      lines: saleLines,
      total: saleTotal,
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
    <div className="purchase-notice"><AlertTriangle size={16}/><span>{notice || tx('Les articles et prix proviennent du catalogue approuvé par Administration. Le stock du poste Administration n’est pas décrémenté automatiquement par cette vente comptoir.', 'المنتجات والأسعار مأخوذة من الكتالوج المعتمد من الإدارة. البيع المباشر لا يخصم مخزون جهاز الإدارة تلقائياً.')}</span></div>
    <section className="purchase-panel counter-catalog-status"><PackageCheck size={18}/><b>{tx('Catalogue de vente synchronisé', 'كتالوج البيع المتزامن')}</b><strong>{catalog.length}</strong><span>{tx('articles tarifés disponibles', 'منتجاً بسعر معتمد')}</span>{!catalog.length&&<em>{tx('Synchronisez le catalogue depuis le poste Administration avant de vendre.', 'زامن قائمة المنتجات من جهاز الإدارة قبل البيع.')}</em>}</section>
    <section className="purchase-panel">
      <h3><ShoppingCart size={17}/>{tx('Nouvelle vente comptoir', 'تسجيل بيع مباشر')}</h3>
      <div className="purchase-fields">
        <label>{tx('Date', 'التاريخ')}<input type="date" value={date} onChange={e => setDate(e.target.value)}/></label>
        <label>{tx('Client (facultatif)', 'الزبون (اختياري)')}<select value={customerId} onChange={e => setCustomerId(e.target.value)}><option value="">{tx('Vente comptant / client divers', 'بيع نقدي / زبون متنوع')}</option>{customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label>{tx('Référence / remarque', 'مرجع / ملاحظة')}<input value={reference} onChange={e => setReference(e.target.value)} maxLength={120}/></label>
      </div>
      <h4>{tx('Articles vendus', 'المنتجات المباعة')}</h4>
      <datalist id="counter-catalogue">{catalog.flatMap(product => [<option key={product.code} value={product.code}>{product.name}</option>, product.barcode ? <option key={product.barcode} value={product.barcode}>{product.name}</option> : null])}</datalist>
      <div className="purchase-line-head"><span>{tx('Code', 'الرمز')}</span><span>{tx('Désignation', 'التسمية')}</span><span>{tx('Quantité', 'الكمية')}</span><span>{tx('Prix unitaire DA', 'سعر الوحدة دج')}</span><span></span></div>
      {lines.map((line, index) => <div className="purchase-line counter-line" key={index}>
        <input list="counter-catalogue" value={line.code} onChange={e => updateProductCode(index, e.target.value)} placeholder={tx('Scanner / saisir le code', 'امسح أو أدخل رمز المنتج')} autoComplete="off"/>
        <input value={line.name} readOnly placeholder={tx('Rempli depuis le catalogue', 'يملأ من الكتالوج')}/>
        <input type="number" min="0.01" step="0.01" value={line.quantity} onChange={e => updateLine(index, 'quantity', e.target.value)}/>
        <input type="number" value={line.price} readOnly placeholder={tx('Prix Administration', 'سعر الإدارة')}/>
        <button className="purchase-delete" onClick={() => setLines(rows => rows.filter((_, i) => i !== index))} aria-label={tx('Supprimer la ligne', 'حذف السطر')}><Trash2 size={15}/></button>
      </div>)}
      <div className="purchase-line-footer">
        <button className="purchase-secondary" onClick={() => setLines(rows => [...rows, blankLine()])}><Plus size={15}/>{tx('Ajouter un article', 'إضافة منتج')}</button>
        <b>{tx('Total', 'المجموع')}: {money(total)}</b>
        <button className="purchase-primary" disabled={!catalog.length || !lines.length} onClick={save}><Save size={15}/>{tx('Enregistrer la vente', 'حفظ البيع')}</button>
      </div>
    </section>
    <section className="purchase-panel">
      <div className="purchase-list-head"><h3>{tx('Dernières ventes comptoir', 'أحدث المبيعات المباشرة')}</h3></div>
      {!invoices.some(x => x.source === 'counter') ? <p className="purchase-empty">{tx('Aucune vente comptoir enregistrée.', 'لا توجد مبيعات مباشرة مسجلة.')}</p> :
        <div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>{tx('Facture', 'الفاتورة')}</th><th>{tx('Date', 'التاريخ')}</th><th>{tx('Client', 'الزبون')}</th><th>{tx('Articles', 'المنتجات')}</th><th>{tx('Total', 'المجموع')}</th></tr></thead><tbody>{invoices.filter(x => x.source === 'counter').slice(0, 12).map(invoice => <tr key={invoice.id}><td><b>{invoice.number}</b></td><td>{invoice.date}</td><td>{customers.find(c => String(c.id) === String(invoice.customerId))?.name || tx('Client divers', 'زبون متنوع')}</td><td>{invoice.lines?.length || 0}</td><td>{money(invoice.total)}</td></tr>)}</tbody></table></div>}
    </section>
    <p className="purchase-footnote">{tx('Le prix et la désignation sont remplacés par les valeurs du catalogue d’Administration lors de l’enregistrement. Aucun produit non synchronisé ne peut être facturé. Cette vente comptoir crée la facture sur le poste Ventes ; la sortie de stock doit être autorisée sur Administration.', 'عند الحفظ يعتمد البرنامج الاسم والسعر المنشورين في كتالوج الإدارة. لا يمكن فوترة منتج غير متزامن. ينشئ البيع الفاتورة على جهاز المبيعات، أما إخراج المخزون فيجب اعتماده على جهاز الإدارة.')}</p>
  </div></LanguageBoundary>;
}
