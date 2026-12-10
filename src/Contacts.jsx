import { useEffect, useMemo, useState } from 'react';
import LanguageBoundary from './LanguageBoundary.jsx';
import { Plus, Search, Save, Trash2, Pencil, X, Users, Building2 } from 'lucide-react';

const read = key => {
  try { const value = JSON.parse(localStorage.getItem(key) || '[]'); return Array.isArray(value) ? value : []; }
  catch { return []; }
};

export default function Contacts({ kind = 'customers', language = 'ar' }) {
  const ar = language === 'ar';
  const supplier = kind === 'suppliers';
  const key = supplier ? 'soummam-suppliers-v1' : 'soummam-sales-customers-v1';
  const [items, setItems] = useState(() => read(key));
  useEffect(() => {
    if (!supplier) return;
    let alive = true;
    (async () => {
      try {
        const api = window.soummamDesktop?.suppliers;
        if (!api) return;
        await api.migrateLegacy();
        const rows = await api.list();
        if (alive) setItems(rows);
      } catch (error) {
        if (alive) setNotice('SQLite: ' + String(error?.message || error));
      }
    })();
    return () => { alive = false; };
  }, [supplier]);
  const [query, setQuery] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [notice, setNotice] = useState('');
  const empty = { name: '', phone: '', address: '', taxId: '', route: '', creditLimit: '' };
  const [form, setForm] = useState(empty);
  const tx = (fr, arText) => ar ? arText : fr;
  const title = supplier ? tx('Fournisseurs', 'الموردون') : tx('Clients', 'الزبائن');
  const visible = useMemo(() => items.filter(item => item.active !== 0 &&
    [item.name, item.phone, item.address, item.taxId, item.route].join(' ').toLowerCase().includes(query.toLowerCase())
  ), [items, query]);

  const persist = async next => {
    try {
      if (supplier && window.soummamDesktop?.suppliers) {
        await window.soummamDesktop.suppliers.save(next.filter(row => row.active !== 0));
      } else {
        localStorage.setItem(key, JSON.stringify(next));
      }
      if (supplier && window.soummamDesktop?.suppliers) setItems(await window.soummamDesktop.suppliers.list());
      else setItems(next);
      setNotice(tx('Enregistrement SQLite effectué sur ce poste.', 'تم الحفظ في قاعدة SQLite على جهاز الإدارة.'));
      return true;
    } catch (error) {
      setNotice(tx('Échec de sauvegarde : ', 'تعذر الحفظ: ') + String(error?.message || error));
      return false;
    }
  };

  const submit = async event => {
    event.preventDefault();
    if (!form.name.trim()) return;
    const normalized = {
      ...form,
      name: form.name.trim(),
      phone: form.phone.trim(),
      address: form.address.trim(),
      ...(supplier ? { taxId: form.taxId.trim() } : {
        route: form.route.trim(),
        creditLimit: form.creditLimit === '' ? 0 : Math.max(0, Number(form.creditLimit) || 0)
      })
    };
    const next = editingId === null
      ? [{ ...normalized, id: Date.now() }, ...items]
      : items.map(item => String(item.id) === String(editingId) ? { ...item, ...normalized } : item);
    if (await persist(next)) { setForm(empty); setEditingId(null); }
  };

  const edit = item => {
    setEditingId(item.id);
    setForm({ ...empty, ...item, creditLimit: item.creditLimit ?? '' });
    setNotice(tx('Modification en cours.', 'تعديل بيانات السجل.'));
  };

  const remove = async item => {
    const message = supplier ? 'حذف المورد؟' : 'حذف الزبون؟';
    if (!window.confirm(message)) return;
    const next = items.filter(row => String(row.id) !== String(item.id));
    if (await persist(next) && String(editingId) === String(item.id)) { setEditingId(null); setForm(empty); }
  };

  const Icon = supplier ? Building2 : Users;
  return <LanguageBoundary language={language}>
    <div className="purchase-wrap contacts-wrap">
      <div className="purchase-notice"><Icon size={16}/><span>{notice || tx('Les fiches sont enregistrées localement sur ce poste.', 'تُحفظ البطاقات في قاعدة بيانات هذا الجهاز فقط.')}</span></div>
      <section className="purchase-panel">
        <h3><Plus size={17}/>{editingId === null ? tx('Nouvelle fiche', 'إضافة سجل جديد') : tx('Modifier la fiche', 'تعديل السجل')}</h3>
        <form className="purchase-fields contacts-form" onSubmit={submit}>
          <label>{tx('Nom / Raison sociale *', 'الاسم / التسمية *')}<input required maxLength="160" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })}/></label>
          <label>{tx('Téléphone', 'الهاتف')}<input maxLength="40" value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })}/></label>
          <label>{tx('Adresse', 'العنوان')}<input maxLength="240" value={form.address} onChange={e => setForm({ ...form, address: e.target.value })}/></label>
          {supplier
            ? <label>{tx('NIF', 'الرقم الجبائي')}<input maxLength="80" value={form.taxId} onChange={e => setForm({ ...form, taxId: e.target.value })}/></label>
            : <>
              <label>{tx('Tournée / Secteur', 'الجولة / القطاع')}<input maxLength="120" value={form.route} onChange={e => setForm({ ...form, route: e.target.value })}/></label>
              <label>{tx('Plafond de crédit (DA)', 'سقف الدين (دج)')}<input type="number" min="0" step="0.01" value={form.creditLimit} onChange={e => setForm({ ...form, creditLimit: e.target.value })}/></label>
            </>}
          <div className="contacts-actions">
            <button className="purchase-primary" type="submit"><Save size={15}/>{editingId === null ? tx('Enregistrer', 'حفظ') : tx('Mettre à jour', 'تحديث')}</button>
            {editingId !== null && <button className="purchase-secondary" type="button" onClick={() => { setEditingId(null); setForm(empty); }}><X size={15}/>{tx('Annuler', 'إلغاء')}</button>}
          </div>
        </form>
      </section>
      <section className="purchase-panel">
        <div className="purchase-list-head"><h3>{title} ({items.filter(item => item.active !== 0).length})</h3><div className="purchase-search"><Search size={15}/><input placeholder={tx('Rechercher...', 'بحث...')} value={query} onChange={e => setQuery(e.target.value)}/></div></div>
        {!visible.length ? <p className="purchase-empty">{tx('Aucun résultat.', 'لا توجد سجلات مطابقة.')}</p> :
          <div className="purchase-table-scroll"><table className="purchase-table"><thead><tr>
            <th>{tx('Nom', 'الاسم')}</th><th>{tx('Téléphone', 'الهاتف')}</th><th>{tx('Adresse', 'العنوان')}</th>
            <th>{supplier ? tx('NIF', 'الرقم الجبائي') : tx('Secteur', 'القطاع')}</th>
            {!supplier && <th>{tx('Plafond crédit', 'سقف الدين')}</th>}
            <th>{tx('Actions', 'الإجراءات')}</th>
          </tr></thead><tbody>{visible.map(item => <tr key={item.id}>
            <td><b>{item.name}</b></td><td>{item.phone || '—'}</td><td>{item.address || '—'}</td>
            <td>{supplier ? item.taxId || '—' : item.route || '—'}</td>
            {!supplier && <td>{Number(item.creditLimit || 0).toLocaleString('fr-FR')} DA</td>}
            <td><div className="purchase-actions"><button type="button" onClick={() => edit(item)}><Pencil size={14}/>{tx('Modifier', 'تعديل')}</button><button type="button" onClick={() => remove(item)}><Trash2 size={14}/>{tx('Supprimer', 'حذف')}</button></div></td>
          </tr>)}</tbody></table></div>}
      </section>
      <p className="purchase-footnote">{tx('La suppression d’une fiche ne supprime pas les factures historiques. Vérifiez les documents associés avant toute suppression.', 'حذف البطاقة لا يعني حذف الفواتير التاريخية. راجع الوثائق المرتبطة قبل الحذف.')}</p>
    </div>
  </LanguageBoundary>;
}
