import { useMemo, useState } from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import { readKey, writeKeys, isCorrupted } from './storage.js';
import { Search, Plus, Pencil, Trash2, AlertTriangle, CheckCircle2, Download, X, Save, ClipboardCheck, History, Send } from 'lucide-react';

const PRODUCTS_KEY = 'soummam-nomenclature-v1';
const LOTS_KEY = 'soummam-stock-lots-v1';
const ORDERS_KEY = 'soummam-sales-orders-v1';
const PURCHASES_KEY = 'soummam-purchase-invoices-v1';

const demoProducts = [
  { id: 1, code: 'DEMO-001', barcode: '000000000001', name: 'Produit exemple A', format: 'Pot', pack: '12 unités / carton', unit: 'Carton', referencePrice: 850, lastPrice: 830, supplier: 'Fournisseur exemple', salePrice: '', vat: '', priceHistory: [] },
  { id: 2, code: 'DEMO-002', barcode: '000000000002', name: 'Produit exemple B', format: '1 L', pack: '6 unités / carton', unit: 'Carton', referencePrice: 1200, lastPrice: 1180, supplier: 'Fournisseur exemple', salePrice: '', vat: '', priceHistory: [] },
  { id: 3, code: 'DEMO-003', barcode: '000000000003', name: 'Produit exemple C', format: 'Yaourt', pack: '24 unités / carton', unit: 'Carton', referencePrice: 960, lastPrice: 960, supplier: 'Fournisseur exemple', salePrice: '', vat: '', priceHistory: [] }
];
const empty = { code: '', barcode: '', name: '', format: '', pack: '', unit: 'Carton', referencePrice: '', lastPrice: '', supplier: '', salePrice: '', vat: '' };
const money = n => Number(n || 0).toLocaleString('fr-FR', { maximumFractionDigits: 2 }) + ' DA';
const sameCode = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
const vatLabel = v => v === '' || v == null ? '—' : v + ' %';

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
  const [historyOf, setHistoryOf] = useState(null);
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
  const edit = p => { setForm({ ...empty, ...p, referencePrice: String(p.referencePrice ?? ''), lastPrice: String(p.lastPrice ?? ''), salePrice: String(p.salePrice ?? ''), vat: p.vat === '' || p.vat == null ? '' : String(p.vat) }); setEditing(p.id); setShowForm(true); };

  const save = e => {
    e.preventDefault();
    const code = form.code.trim(), barcode = String(form.barcode || '').trim();
    if (!code || !form.name.trim()) { setNotice(tx('Code article et désignation obligatoires.', 'رمز المنتج والتسمية إلزاميان.')); return; }
    if (products.some(p => p.id !== editing && sameCode(p.code, code))) { setNotice(tx('Ce code article existe déjà.', 'رمز المنتج موجود مسبقاً.')); return; }
    if (barcode && products.some(p => p.id !== editing && String(p.barcode || '').trim() === barcode)) { setNotice(tx('Ce code-barres est déjà attribué à un autre article.', 'هذا الرمز الشريطي مسجل لمنتج آخر.')); return; }
    const old = editing ? products.find(p => p.id === editing) : null;
    if (old && !sameCode(old.code, code) && usage(old.code).used) { setNotice(tx('Impossible de changer le code : cet article figure déjà dans le stock ou les opérations.', 'لا يمكن تغيير الرمز: هذا المنتج مستعمل في المخزون أو العمليات.')); return; }

    const salePrice = form.salePrice === '' ? '' : Number(form.salePrice);
    const vat = form.vat === '' ? '' : Number(form.vat);
    if (salePrice !== '' && (!Number.isFinite(salePrice) || salePrice < 0)) { setNotice(tx('Prix de vente invalide.', 'سعر البيع غير صالح.')); return; }
    // Price changes never overwrite history: every change adds one entry.
    const history = [...(old?.priceHistory || [])];
    const oldSale = old ? (old.salePrice === '' || old.salePrice == null ? '' : Number(old.salePrice)) : '';
    const oldVat = old ? (old.vat === '' || old.vat == null ? '' : Number(old.vat)) : '';
    if ((salePrice !== '' || old) && (oldSale !== salePrice || oldVat !== vat)) {
      history.push({ date: new Date().toISOString(), salePrice: { from: oldSale, to: salePrice }, vat: { from: oldVat, to: vat } });
    }
    const item = { ...form, id: editing || Date.now(), code, barcode, name: form.name.trim(), referencePrice: Number(form.referencePrice) || 0, lastPrice: Number(form.lastPrice) || 0, salePrice, vat, priceHistory: history };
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

  const download = (name, text, type) => {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement('a'); a.href = url; a.download = name; a.click(); URL.revokeObjectURL(url);
  };

  const exportCsv = () => {
    const keys = ['code', 'barcode', 'name', 'format', 'pack', 'unit', 'referencePrice', 'lastPrice', 'salePrice', 'vat', 'supplier'];
    const csv = [keys.join(';'), ...products.map(p => keys.map(k => '"' + String(p[k] ?? '').replace(/"/g, '""') + '"').join(';'))].join('\n');
    download('soummam-nomenclature.csv', '\ufeff' + csv, 'text/csv;charset=utf-8');
  };

  // Price list for the sales program. It never contains purchase prices or costs.
  const exportPriceList = () => {
    const priced = products.filter(p => p.salePrice !== '' && p.salePrice != null);
    if (!priced.length) { setNotice(tx('Aucun article n’a de prix de vente.', 'لا يوجد منتج له سعر بيع.')); return; }
    const missingVat = priced.filter(p => p.vat === '' || p.vat == null);
    if (missingVat.length) { setNotice(tx('Taux de TVA manquant pour : ', 'نسبة الضريبة غير محددة لـ: ') + missingVat.map(p => p.code).join(', ')); return; }
    const payload = {
      type: 'PRICE_LIST', version: new Date().toISOString(),
      products: priced.map(p => ({ code: p.code, barcode: p.barcode || '', name: p.name, format: p.format || '', pack: p.pack || '', unit: p.unit || 'Carton', salePrice: Number(p.salePrice), vat: Number(p.vat) }))
    };
    download('liste-prix-soummam-' + payload.version.slice(0, 10) + '.json', JSON.stringify(payload, null, 2), 'application/json');
    setNotice(tx('Liste de prix exportée (sans prix d’achat). À importer sur le poste Ventes.', 'تم تصدير قائمة الأسعار (بدون أسعار الشراء). استوردها في برنامج المبيعات.'));
  };

  const historyProduct = products.find(p => p.id === historyOf);

  return <LanguageBoundary language={language}><div className="nom-wrap">
    <div className="nom-toolbar"><div className="nom-tabs"><button className={tab === 'catalogue' ? 'chosen' : ''} onClick={() => setTab('catalogue')}>{tx('Catalogue articles', 'كتالوج المنتجات')}</button><button className={tab === 'controle' ? 'chosen' : ''} onClick={() => { setTab('controle'); setChecked(false); }}>{tx('Contrôle facture fournisseur', 'مراقبة فاتورة المورد')}</button></div><span className="nom-local">● {tx('Base locale indépendante', 'قاعدة محلية مستقلة')}</span></div>
    <div className="nom-notice"><AlertTriangle size={16}/><span>{notice}</span></div>
    {tab === 'catalogue' ? <>
      <div className="nom-actions"><div className="nom-search"><Search size={17}/><input value={search} onChange={e => setSearch(e.target.value)} placeholder={tx('Code, désignation, code-barres…', 'الرمز أو التسمية أو الرمز الشريطي…')}/></div><button className="nom-btn light" onClick={exportCsv}><Download size={16}/> CSV</button><button className="nom-btn light" onClick={exportPriceList}><Send size={16}/> {tx('Liste de prix → Ventes', 'قائمة الأسعار ← المبيعات')}</button><button className="nom-btn primary" onClick={startNew}><Plus size={16}/> {tx('Nouvel article', 'منتج جديد')}</button></div>
      <div className="nom-summary"><div><small>{tx('Articles référencés', 'المنتجات المسجلة')}</small><strong>{products.length}</strong></div><div><small>{tx('Avec prix de vente', 'لها سعر بيع')}</small><strong>{products.filter(p => p.salePrice !== '' && p.salePrice != null).length}</strong></div><div><small>{tx('Stockage', 'التخزين')}</small><strong>{tx('Ce poste', 'هذا الجهاز')}</strong></div></div>
      <div className="nom-table-scroll"><table className="nom-table"><thead><tr><th>{tx('Code / Code-barres', 'الرمز / الرمز الشريطي')}</th><th>{tx('Désignation', 'التسمية')}</th><th>{tx('Format & conditionnement', 'الشكل والتعبئة')}</th><th>{tx('Prix référence (achat)', 'السعر المرجعي (شراء)')}</th><th>{tx('Prix de vente HT', 'سعر البيع HT')}</th><th>{tx('TVA', 'الضريبة')}</th><th>{tx('Fournisseur', 'المورد')}</th><th>{tx('Actions', 'الإجراءات')}</th></tr></thead><tbody>{filtered.map(p => <tr key={p.id}><td><b>{p.code}</b><small>{p.barcode || '—'}</small></td><td>{p.name}</td><td>{p.format || '—'}<small>{p.pack || '—'}</small></td><td className="nom-price">{money(p.referencePrice)}<small>{tx('Dernier achat', 'آخر شراء')} : {money(p.lastPrice)}</small></td><td className="nom-price">{p.salePrice === '' || p.salePrice == null ? '—' : money(p.salePrice)}</td><td>{vatLabel(p.vat)}</td><td>{p.supplier || '—'}</td><td><div className="nom-row-actions"><button onClick={() => edit(p)} title={tx('Modifier', 'تعديل')}><Pencil size={15}/></button><button onClick={() => setHistoryOf(p.id)} title={tx('Historique des prix', 'سجل الأسعار')}><History size={15}/></button><button onClick={() => remove(p)} title={tx('Supprimer', 'حذف')} className={pendingDelete === p.id ? 'danger' : ''}><Trash2 size={15}/></button></div></td></tr>)}{!filtered.length && <tr><td colSpan="8" className="nom-empty">{tx('Aucun article correspondant.', 'لا توجد منتجات مطابقة.')}</td></tr>}</tbody></table></div>
      {historyProduct && <section className="purchase-panel"><div className="purchase-list-head"><h3><History size={17}/> {tx('Historique des prix', 'سجل الأسعار')} — {historyProduct.code}</h3><button className="nom-btn light" onClick={() => setHistoryOf(null)}><X size={14}/></button></div>{!(historyProduct.priceHistory || []).length ? <p className="purchase-empty">{tx('Aucun changement de prix enregistré.', 'لا توجد تغييرات أسعار مسجلة.')}</p> : <div className="purchase-table-scroll"><table className="purchase-table"><thead><tr><th>{tx('Date', 'التاريخ')}</th><th>{tx('Prix de vente', 'سعر البيع')}</th><th>{tx('TVA', 'الضريبة')}</th></tr></thead><tbody>{[...historyProduct.priceHistory].reverse().map((h, i) => <tr key={i}><td>{String(h.date).replace('T', ' ').slice(0, 16)}</td><td>{h.salePrice.from === '' ? '—' : money(h.salePrice.from)} → <b>{h.salePrice.to === '' ? '—' : money(h.salePrice.to)}</b></td><td>{vatLabel(h.vat.from)} → <b>{vatLabel(h.vat.to)}</b></td></tr>)}</tbody></table></div>}</section>}
      {showForm && <div className="nom-modal-backdrop"><form className="nom-form" onSubmit={save}><div className="nom-form-head"><div><b>{editing ? tx('Modifier l’article', 'تعديل المنتج') : tx('Nouvel article', 'منتج جديد')}</b><small>{tx('Code et désignation obligatoires', 'الرمز والتسمية إلزاميان')}</small></div><button type="button" onClick={() => setShowForm(false)}><X size={18}/></button></div><div className="nom-fields">{[['code', 'Code article *'], ['barcode', 'Code-barres'], ['name', 'Désignation *'], ['format', 'Format'], ['pack', 'Conditionnement'], ['referencePrice', 'Prix référence achat (DA)'], ['lastPrice', 'Dernier achat (DA)'], ['salePrice', 'Prix de vente HT (DA)'], ['supplier', 'Fournisseur habituel']].map(([k, label]) => <label key={k}>{label}<input required={k === 'code' || k === 'name'} type={k.includes('Price') ? 'number' : 'text'} min={k.includes('Price') ? '0' : undefined} step="0.01" value={form[k] ?? ''} onChange={e => setForm({ ...form, [k]: e.target.value })}/></label>)}<label>{tx('Taux de TVA', 'نسبة الضريبة')}<select value={form.vat} onChange={e => setForm({ ...form, vat: e.target.value })}><option value="">{tx('À définir', 'غير محدد')}</option><option value="0">0 %</option><option value="9">9 %</option><option value="19">19 %</option></select></label><label>{tx('Unité', 'الوحدة')}<select value={form.unit} onChange={e => setForm({ ...form, unit: e.target.value })}><option>Carton</option><option>{tx('Unité', 'الوحدة')}</option><option>Palette</option><option>{tx('Autre', 'أخرى')}</option></select></label></div><div className="nom-form-foot"><button type="button" className="nom-btn light" onClick={() => setShowForm(false)}>{tx('Annuler', 'إلغاء')}</button><button className="nom-btn primary"><Save size={16}/> {tx('Enregistrer', 'حفظ')}</button></div></form></div>}
    </> : <>
      <div className="nom-invoice-intro"><ClipboardCheck size={22}/><div><b>{tx('Comparer une facture avec la nomenclature', 'مقارنة فاتورة مع قائمة المنتجات')}</b><p>{tx('Entrez le code ou code-barres, la quantité et le prix unitaire de la facture. Aucune réception n’est validée automatiquement.', 'أدخل رمز المنتج أو الرمز الشريطي والكمية وسعر الوحدة في الفاتورة. لا يتم تأكيد الاستلام تلقائياً.')}</p></div></div>
      <div className="nom-invoice-lines"><div className="nom-invoice-head"><span>{tx('Code / code-barres', 'الرمز / الرمز الشريطي')}</span><span>{tx('Quantité', 'الكمية')}</span><span>{tx('Prix unitaire (DA)', 'سعر الوحدة (دج)')}</span><span></span></div>{invoice.map((r, i) => <div className="nom-invoice-row" key={i}><input placeholder={tx('Code article ou code-barres', 'رمز المنتج أو الرمز الشريطي')} value={r.code} onChange={e => updateLine(i, 'code', e.target.value)}/><input type="number" min="0" step="0.01" value={r.quantity} onChange={e => updateLine(i, 'quantity', e.target.value)}/><input type="number" min="0" step="0.01" placeholder={tx('Prix', 'السعر')} value={r.price} onChange={e => updateLine(i, 'price', e.target.value)}/><button onClick={() => { setInvoice(rows => rows.filter((_, j) => j !== i)); setChecked(false); }}><Trash2 size={16}/></button></div>)}<button className="nom-add-line" onClick={() => { setInvoice(rows => [...rows, { code: '', quantity: '1', price: '' }]); setChecked(false); }}><Plus size={15}/> {tx('Ajouter une ligne', 'إضافة سطر')}</button></div>
      <div className="nom-check-action"><button className="nom-btn primary" onClick={() => setChecked(true)}><ClipboardCheck size={16}/> {tx('Lancer la comparaison', 'بدء المقارنة')}</button></div>
      {checked && <div className="nom-results"><h3>{tx('Résultat du contrôle', 'نتيجة المراقبة')}</h3>{results.map((r, i) => <div className="nom-result-row" key={i}>{!r.product ? <><AlertTriangle color="#c18b37"/><div><b>{r.code || tx('Ligne sans code', 'سطر بلا رمز')} — {tx('Produit non reconnu', 'منتج غير معروف')}</b><small>{tx('Ajouter ou corriger la référence avant validation.', 'أضف المنتج أو صحح الرمز قبل الاعتماد.')}</small></div><strong className="warn">{tx('À vérifier', 'يحتاج إلى مراجعة')}</strong></> : <><CheckCircle2 color="#65956b"/><div><b>{r.product.name} ({r.product.code})</b><small>{tx('Référence', 'المرجع')} : {money(r.product.referencePrice)} · {tx('Dernier achat', 'آخر شراء')} : {money(r.product.lastPrice)} · {tx('Quantité', 'الكمية')} : {r.quantity}</small></div><strong className={r.diff > 0 ? 'warn' : r.diff < 0 ? 'good' : ''}>{r.diff > 0 ? '+' : ''}{money(r.diff)}{r.diff === 0 ? ' ' + tx('Conforme', 'مطابق') : ' ' + tx('écart', 'فارق')}</strong></>}</div>)}<p className="nom-disclaimer">{tx('Contrôle indicatif : vérifier unités, remises, taxes, quantités et conditions fournisseur avant validation comptable ou entrée en stock.', 'مراقبة استرشادية: تحقق من الوحدات والتخفيضات والضرائب والكميات وشروط المورد قبل الاعتماد المحاسبي أو إدخال المخزون.')}</p></div>}
    </>}
  </div></LanguageBoundary>;
}
