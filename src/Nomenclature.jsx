import { useMemo, useState } from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import { readKey, writeKeys, isCorrupted } from './storage.js';
import { Search, Plus, Pencil, Trash2, AlertTriangle, CheckCircle2, Download, X, Save, ClipboardCheck } from 'lucide-react';

const PRODUCTS_KEY = 'soummam-nomenclature-v1';
const LOTS_KEY = 'soummam-stock-lots-v1';
const ORDERS_KEY = 'soummam-sales-orders-v1';
const PURCHASES_KEY = 'soummam-purchase-invoices-v1';

const demoProducts = [
  { id: 1, code: 'DEMO-001', barcode: '000000000001', name: 'Produit exemple A', format: 'Pot', pack: '12 unités / carton', unit: 'Carton', referencePrice: 850, lastPrice: 830, supplier: 'Fournisseur exemple' },
  { id: 2, code: 'DEMO-002', barcode: '000000000002', name: 'Produit exemple B', format: '1 L', pack: '6 unités / carton', unit: 'Carton', referencePrice: 1200, lastPrice: 1180, supplier: 'Fournisseur exemple' },
  { id: 3, code: 'DEMO-003', barcode: '000000000003', name: 'Produit exemple C', format: 'Yaourt', pack: '24 unités / carton', unit: 'Carton', referencePrice: 960, lastPrice: 960, supplier: 'Fournisseur exemple' }
];
const empty = { code: '', barcode: '', name: '', format: '', pack: '', unit: 'Carton', referencePrice: '', lastPrice: '', supplier: '' };
const money = n => Number(n || 0).toLocaleString('fr-FR', { maximumFractionDigits: 2 }) + ' DA';
const sameCode = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

export default function Nomenclature({ language = 'ar' }) {
  const ar = language === 'ar';
  const tx = (fr, arText) => ar ? arText : fr;

  // The stored list is used when it exists; demo rows are shown only on a fresh installation.
  const [products, setProducts] = useState(() => readKey(PRODUCTS_KEY, null) ?? demoProducts);
  const [search, setSearch] = useState('');
  const [form, setForm] = useState(empty);
  const [editing, setEditing] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [pendingDelete, setPendingDelete] = useState(null);
  const [invoice, setInvoice] = useState([{ code: '', quantity: '1', price: '' }]);
  const [checked, setChecked] = useState(false);
  const [tab, setTab] = useState('catalogue');
  const [notice, setNotice] = useState(ar ? 'البيانات الأولية تجريبية؛ استبدلها بقائمة منتجات صومام الحقيقية.' : 'Les références initiales sont fictives : remplacez-les par la nomenclature réelle Soummam.');

  const persist = next => {
    if (isCorrupted(PRODUCTS_KEY)) { setNotice(tx('Données corrompues : aucune écriture effectuée.', 'بيانات تالفة على هذا الجهاز: لم يتم أي حفظ.')); return false; }
    if (!writeKeys([[PRODUCTS_KEY, next]])) { setNotice(tx('Échec de sauvegarde locale. Rien n’a été modifié.', 'تعذر الحفظ المحلي. لم يتغير شيء.')); return false; }
    setProducts(next);
    setNotice(tx('Enregistré dans le stockage local de ce poste.', 'تم الحفظ محلياً على هذا الجهاز.'));
    return true;
  };

  // A product used in stock, orders or purchase invoices cannot be deleted; that would orphan history.
  const usage = code => {
    const lots = readKey(LOTS_KEY, []);
    const orders = readKey(ORDERS_KEY, []);
    const purchases = readKey(PURCHASES_KEY, []);
    const inLots = lots.some(l => sameCode(l.code, code));
    const inOrders = orders.some(o => (o.lines || []).some(l => sameCode(l.code, code)));
    const inPurchases = purchases.some(i => (i.lines || []).some(l => sameCode(l.code, code)));
    return { inLots, inOrders, inPurchases, used: inLots || inOrders || inPurchases };
  };

  const filtered = useMemo(() => products.filter(p => [p.code, p.barcode, p.name, p.supplier].join(' ').toLowerCase().includes(search.toLowerCase())), [products, search]);
  const startNew = () => { setForm(empty); setEditing(null); setShowForm(true); };
  const edit = p => { setForm({ ...p, referencePrice: String(p.referencePrice), lastPrice: String(p.lastPrice) }); setEditing(p.id); setShowForm(true); };

  const save = e => {
    e.preventDefault();
    const code = form.code.trim(), barcode = String(form.barcode || '').trim();
    if (!code || !form.name.trim()) { setNotice(tx('Code article et désignation obligatoires.', 'رمز المنتج والتسمية إلزاميان.')); return; }
    if (products.some(p => p.id !== editing && sameCode(p.code, code))) { setNotice(tx('Ce code article existe déjà.', 'رمز المنتج موجود مسبقاً.')); return; }
    if (barcode && products.some(p => p.id !== editing && String(p.barcode || '').trim() === barcode)) { setNotice(tx('Ce code-barres est déjà attribué à un autre article.', 'هذا الرمز الشريطي مسجل لمنتج آخر.')); return; }
    if (editing) {
      const old = products.find(p => p.id === editing);
      if (old && !sameCode(old.code, code) && usage(old.code).used) { setNotice(tx('Impossible de changer le code : cet article figure déjà dans le stock ou les opérations.', 'لا يمكن تغيير الرمز: هذا المنتج مستعمل في المخزون أو العمليات.')); return; }
    }
    const item = { ...form, id: editing || Date.now(), code, barcode, name: form.name.trim(), referencePrice: Number(form.referencePrice) || 0, lastPrice: Number(form.lastPrice) || 0 };
    if (persist(editing ? products.map(p => p.id === editing ? item : p) : [item, ...products])) setShowForm(false);
  };

  const remove = p => {
    if (pendingDelete !== p.id) { setPendingDelete(p.id); setNotice(tx('Cliquez une seconde fois pour confirmer la suppression.', 'اضغط مرة ثانية لتأكيد الحذف.')); return; }
    setPendingDelete(null);
    const u = usage(p.code);
    if (u.used) { setNotice(tx('Suppression refusée : cet article figure dans le stock, les commandes ou les factures.', 'تم رفض الحذف: المنتج مستعمل في المخزون أو الطلبيات أو فواتير الشراء.')); return; }
    persist(products.filter(x => x.id !== p.id));
  };

  const updateLine = (i, k, v) => { setInvoice(rows => rows.map((r, j) => j === i ? { ...r, [k]: v } : r)); setChecked(false); };
  const results = invoice.map(row => {
    const code = String(row.code || '').trim();
    const product = products.find(p => sameCode(p.code, code) || (p.barcode && String(p.barcode) === code));
    const diff = product && row.price !== '' && product.referencePrice ? Number(row.price) - Number(product.referencePrice) : 0;
    return { ...row, product, diff };
  });

  const exportCsv = () => {
    const keys = ['code', 'barcode', 'name', 'format', 'pack', 'unit', 'referencePrice', 'lastPrice', 'supplier'];
    const csv = [keys.join(';'), ...products.map(p => keys.map(k => '"' + String(p[k] ?? '').replace(/"/g, '""') + '"').join(';'))].join('\n');
    const url = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = 'soummam-nomenclature.csv'; a.click(); URL.revokeObjectURL(url);
  };

  return <LanguageBoundary language={language}><div className="nom-wrap">
    <div className="nom-toolbar"><div className="nom-tabs"><button className={tab === 'catalogue' ? 'chosen' : ''} onClick={() => setTab('catalogue')}>{tx('Catalogue articles', 'كتالوج المنتجات')}</button><button className={tab === 'controle' ? 'chosen' : ''} onClick={() => { setTab('controle'); setChecked(false); }}>{tx('Contrôle facture fournisseur', 'مراقبة فاتورة المورد')}</button></div><span className="nom-local">● {tx('Base locale indépendante', 'قاعدة محلية مستقلة')}</span></div>
    <div className="nom-notice"><AlertTriangle size={16}/><span>{notice}</span></div>
    {tab === 'catalogue' ? <>
      <div className="nom-actions"><div className="nom-search"><Search size={17}/><input value={search} onChange={e => setSearch(e.target.value)} placeholder={tx('Code, désignation, code-barres…', 'الرمز أو التسمية أو الرمز الشريطي…')}/></div><button className="nom-btn light" onClick={exportCsv}><Download size={16}/> Exporter CSV</button><button className="nom-btn primary" onClick={startNew}><Plus size={16}/> Nouvel article</button></div>
      <div className="nom-summary"><div><small>{tx('Articles référencés', 'المنتجات المسجلة')}</small><strong>{products.length}</strong></div><div><small>{tx('Résultats affichés', 'النتائج المعروضة')}</small><strong>{filtered.length}</strong></div><div><small>{tx('Stockage', 'التخزين')}</small><strong>{tx('Ce poste', 'هذا الجهاز')}</strong></div></div>
      <div className="nom-table-scroll"><table className="nom-table"><thead><tr><th>{tx('Code / Code-barres', 'الرمز / الرمز الشريطي')}</th><th>{tx('Désignation', 'التسمية')}</th><th>{tx('Format & conditionnement', 'الشكل والتعبئة')}</th><th>{tx('Prix référence', 'السعر المرجعي')}</th><th>{tx('Dernier achat', 'آخر شراء')}</th><th>{tx('Fournisseur', 'المورد')}</th><th>{tx('Actions', 'الإجراءات')}</th></tr></thead><tbody>{filtered.map(p => <tr key={p.id}><td><b>{p.code}</b><small>{p.barcode || '—'}</small></td><td>{p.name}</td><td>{p.format || '—'}<small>{p.pack || '—'}</small></td><td className="nom-price">{money(p.referencePrice)}</td><td>{money(p.lastPrice)}</td><td>{p.supplier || '—'}</td><td><div className="nom-row-actions"><button onClick={() => edit(p)} title={tx('Modifier', 'تعديل')}><Pencil size={15}/></button><button onClick={() => remove(p)} title={tx('Supprimer', 'حذف')} className={pendingDelete === p.id ? 'danger' : ''}><Trash2 size={15}/></button></div></td></tr>)}{!filtered.length && <tr><td colSpan="7" className="nom-empty">{tx('Aucun article correspondant.', 'لا توجد منتجات مطابقة.')}</td></tr>}</tbody></table></div>
      {showForm && <div className="nom-modal-backdrop"><form className="nom-form" onSubmit={save}><div className="nom-form-head"><div><b>{editing ? 'Modifier l’article' : 'Nouvel article'}</b><small>{tx('Code et désignation obligatoires', 'الرمز والتسمية إلزاميان')}</small></div><button type="button" onClick={() => setShowForm(false)}><X size={18}/></button></div><div className="nom-fields">{[['code', 'Code article *'], ['barcode', 'Code-barres'], ['name', 'Désignation *'], ['format', 'Format'], ['pack', 'Conditionnement'], ['referencePrice', 'Prix référence (DA)'], ['lastPrice', 'Dernier achat (DA)'], ['supplier', 'Fournisseur habituel']].map(([k, label]) => <label key={k}>{label}<input required={k === 'code' || k === 'name'} type={k.includes('Price') ? 'number' : 'text'} min={k.includes('Price') ? '0' : undefined} step="0.01" value={form[k] ?? ''} onChange={e => setForm({ ...form, [k]: e.target.value })}/></label>)}<label>{tx('Unité', 'الوحدة')}<select value={form.unit} onChange={e => setForm({ ...form, unit: e.target.value })}><option>Carton</option><option>{tx('Unité', 'الوحدة')}</option><option>Palette</option><option>{tx('Autre', 'أخرى')}</option></select></label></div><div className="nom-form-foot"><button type="button" className="nom-btn light" onClick={() => setShowForm(false)}>{tx('Annuler', 'إلغاء')}</button><button className="nom-btn primary"><Save size={16}/> Enregistrer</button></div></form></div>}
    </> : <>
      <div className="nom-invoice-intro"><ClipboardCheck size={22}/><div><b>{tx('Comparer une facture avec la nomenclature', 'مقارنة فاتورة مع قائمة المنتجات')}</b><p>{tx('Entrez le code ou code-barres, la quantité et le prix unitaire de la facture. Aucune réception n’est validée automatiquement.', 'أدخل رمز المنتج أو الرمز الشريطي والكمية وسعر الوحدة في الفاتورة. لا يتم تأكيد الاستلام تلقائياً.')}</p></div></div>
      <div className="nom-invoice-lines"><div className="nom-invoice-head"><span>{tx('Code / code-barres', 'الرمز / الرمز الشريطي')}</span><span>{tx('Quantité', 'الكمية')}</span><span>{tx('Prix unitaire (DA)', 'سعر الوحدة (دج)')}</span><span></span></div>{invoice.map((r, i) => <div className="nom-invoice-row" key={i}><input placeholder={tx('Code article ou code-barres', 'رمز المنتج أو الرمز الشريطي')} value={r.code} onChange={e => updateLine(i, 'code', e.target.value)}/><input type="number" min="0" step="0.01" value={r.quantity} onChange={e => updateLine(i, 'quantity', e.target.value)}/><input type="number" min="0" step="0.01" placeholder={tx('Prix', 'السعر')} value={r.price} onChange={e => updateLine(i, 'price', e.target.value)}/><button onClick={() => { setInvoice(rows => rows.filter((_, j) => j !== i)); setChecked(false); }}><Trash2 size={16}/></button></div>)}<button className="nom-add-line" onClick={() => { setInvoice(rows => [...rows, { code: '', quantity: '1', price: '' }]); setChecked(false); }}><Plus size={15}/> Ajouter une ligne</button></div>
      <div className="nom-check-action"><button className="nom-btn primary" onClick={() => setChecked(true)}><ClipboardCheck size={16}/> Lancer la comparaison</button></div>
      {checked && <div className="nom-results"><h3>{tx('Résultat du contrôle', 'نتيجة المراقبة')}</h3>{results.map((r, i) => <div className="nom-result-row" key={i}>{!r.product ? <><AlertTriangle color="#c18b37"/><div><b>{r.code || 'Ligne sans code'} — {tx('Produit non reconnu', 'منتج غير معروف')}</b><small>{tx('Ajouter ou corriger la référence avant validation.', 'أضف المنتج أو صحح الرمز قبل الاعتماد.')}</small></div><strong className="warn">{tx('À vérifier', 'يحتاج إلى مراجعة')}</strong></> : <><CheckCircle2 color="#65956b"/><div><b>{r.product.name} ({r.product.code})</b><small>{tx('Référence', 'المرجع')} : {money(r.product.referencePrice)} · {tx('Dernier achat', 'آخر شراء')} : {money(r.product.lastPrice)} · {tx('Quantité', 'الكمية')} : {r.quantity}</small></div><strong className={r.diff > 0 ? 'warn' : r.diff < 0 ? 'good' : ''}>{r.diff > 0 ? '+' : ''}{money(r.diff)}{r.diff === 0 ? ' ' + tx('Conforme', 'مطابق') : ' ' + tx('écart', 'فارق')}</strong></>}</div>)}<p className="nom-disclaimer">{tx('Contrôle indicatif : vérifier unités, remises, taxes, quantités et conditions fournisseur avant validation comptable ou entrée en stock.', 'مراقبة استرشادية: تحقق من الوحدات والتخفيضات والضرائب والكميات وشروط المورد قبل الاعتماد المحاسبي أو إدخال المخزون.')}</p></div>}
    </>}
  </div></LanguageBoundary>;
}
