import { useMemo, useState } from 'react';
import {
  AlertTriangle, Building2, ClipboardList, Download, FileText, History,
  Package, Save, Search, ShieldCheck, UserPlus, Users, Wallet,
} from 'lucide-react';
import { readData as read, recordAudit, writeData } from './lib/data.js';
import { AUDIT_KEY, ROLE_LABELS, ROLES, USERS_KEY, can } from './lib/access.js';
import { roleAllowedInPost } from './lib/post.js';
import {
  MIN_PASSWORD_LENGTH, buildUser, filterAudit, hashPassword, isCancelled,
  publicUser, validateNewUser,
} from './lib/phase3.js';
import { invoiceBalance } from './lib/phase1.js';
import { AUDIT_ACTIVE_LIMIT, AUDIT_ARCHIVE_KEY } from './lib/phase4.js';
import { Badge, ConfirmDialog, EmptyState } from './components/ui.jsx';
import { formatMoney, newId, todayAlgiers, addDays } from './lib/phase5.js';
import { codeLabel } from './lib/i18n.js';

const money = formatMoney;
const today = todayAlgiers;
const csvCell = (value) => {
  let text = String(value ?? '');
  if (/^\s*[=+\-@|%]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
};

function Notice({ children }) {
  return <div className="billing-notice"><AlertTriangle size={16} /><span>{children}</span></div>;
}

// ------------------------------------------------------------ users admin ---

export function UsersAdmin({ language = 'ar', actor, onUsersChanged }) {
  const ar = language === 'ar';
  const tx = (fr, arText) => (ar ? arText : fr);
  const [users, setUsers] = useState(() => read(USERS_KEY, []));
  const [form, setForm] = useState({ displayName: '', username: '', password: '', role: 'viewer' });
  const [reset, setReset] = useState({ userId: '', password: '' });
  const [notice, setNotice] = useState(tx(
    'Comptes locaux de ce poste uniquement. Les mots de passe sont hachés (PBKDF2) et ne sont jamais affichés.',
    'حسابات محلية لهذا الجهاز فقط. كلمات المرور مجزأة (PBKDF2) ولا تُعرض أبدًا.',
  ));
  const owners = users.filter((u) => u.role === 'owner' && u.active !== false);

  const persistUsers = (next, auditEvent) => {
    if (!writeData(USERS_KEY, next)) {
      setNotice(tx('Échec de sauvegarde des utilisateurs.', 'تعذر حفظ المستخدمين.'));
      return false;
    }
    setUsers(next);
    if (auditEvent) recordAudit(auditEvent);
    if (onUsersChanged) onUsersChanged();
    return true;
  };

  const createUser = async (event) => {
    event.preventDefault();
    const errors = validateNewUser({ ...form, users });
    if (errors.length) {
      setNotice(errors.includes('duplicate-username')
        ? tx('Ce nom d’utilisateur existe déjà.', 'اسم المستخدم موجود مسبقًا.')
        : errors.includes('weak-password')
          ? tx(`Mot de passe : ${MIN_PASSWORD_LENGTH} caractères minimum.`, `كلمة المرور: ${MIN_PASSWORD_LENGTH} أحرف على الأقل.`)
          : tx('Vérifiez le nom, l’identifiant (lettres latines, chiffres, . _ -) et le rôle.', 'تحقق من الاسم والمعرّف (حروف لاتينية وأرقام و . _ -) والدور.'));
      return;
    }
    const user = await buildUser(form);
    if (persistUsers([...users, user], {
      action: 'user.created', entity: 'user', entityId: user.id,
      details: { username: user.username, role: user.role },
    })) {
      setForm({ displayName: '', username: '', password: '', role: 'viewer' });
      setNotice(tx('Utilisateur créé.', 'تم إنشاء المستخدم.'));
    }
  };

  const updateUser = (user, patch, action, details = {}) => {
    const isLastOwner = user.role === 'owner' && owners.length <= 1;
    if (isLastOwner && (patch.active === false || (patch.role && patch.role !== 'owner'))) {
      setNotice(tx(
        'Impossible : c’est le dernier propriétaire actif. Créez un autre propriétaire d’abord.',
        'غير ممكن: هذا آخر مالك نشط. أنشئ مالكًا آخر أولًا.',
      ));
      return;
    }
    if (String(user.id) === String(actor?.id) && patch.active === false) {
      setNotice(tx('Vous ne pouvez pas désactiver votre propre compte.', 'لا يمكنك تعطيل حسابك أنت.'));
      return;
    }
    const next = users.map((u) => (String(u.id) === String(user.id) ? { ...u, ...patch } : u));
    if (persistUsers(next, {
      action, entity: 'user', entityId: user.id,
      details: { username: user.username, ...details },
    })) {
      setNotice(tx('Utilisateur mis à jour.', 'تم تحديث المستخدم.'));
    }
  };

  const resetPassword = async (event) => {
    event.preventDefault();
    const user = users.find((u) => String(u.id) === String(reset.userId));
    if (!user) return;
    if (reset.password.length < MIN_PASSWORD_LENGTH) {
      setNotice(tx(`Mot de passe : ${MIN_PASSWORD_LENGTH} caractères minimum.`, `كلمة المرور: ${MIN_PASSWORD_LENGTH} أحرف على الأقل.`));
      return;
    }
    const credential = await hashPassword(reset.password);
    const next = users.map((u) => (String(u.id) === String(user.id)
      ? { ...u, credential, failedAttempts: 0, lockedUntil: null }
      : u));
    if (persistUsers(next, {
      action: 'user.password-reset', entity: 'user', entityId: user.id,
      details: { username: user.username },
    })) {
      setReset({ userId: '', password: '' });
      setNotice(tx('Mot de passe réinitialisé.', 'تمت إعادة تعيين كلمة المرور.'));
    }
  };

  return (
    <div className="billing-wrap">
      <Notice>{notice}</Notice>
      <section className="purchase-panel">
        <h3><ShieldCheck size={17} /> {tx('Limite de sécurité locale', 'حد الأمان المحلي')}</h3>
        <p className="billing-help">{tx(
          'Ces comptes protègent l’application sur ce poste et attribuent chaque action sensible. Ils ne remplacent pas la sécurité du système : toute personne pouvant lire ou modifier les fichiers de cet ordinateur peut contourner cette protection. Verrouillez la session Windows et conservez les sauvegardes en lieu sûr.',
          'هذه الحسابات تحمي التطبيق على هذا الجهاز وتنسب كل عملية حساسة لصاحبها، لكنها لا تعوّض أمان النظام: من يستطيع قراءة ملفات هذا الحاسوب أو تعديلها يستطيع تجاوزها. اقفل جلسة Windows واحفظ النسخ الاحتياطية في مكان آمن.',
        )}</p>
      </section>
      <section className="purchase-panel">
        <h3><UserPlus size={17} /> {tx('Nouvel utilisateur', 'مستخدم جديد')}</h3>
        <form className="admin-form" onSubmit={createUser}>
          <label>{tx('Nom affiché', 'الاسم المعروض')}<input required value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} /></label>
          <label>{tx('Identifiant', 'معرّف الدخول')}<input required dir="ltr" autoComplete="off" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder="ex. amine.stock" /></label>
          <label>{tx('Mot de passe', 'كلمة المرور')}<input required type="password" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></label>
          <label>{tx('Rôle', 'الدور')}
            <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
              {ROLES.filter((role) => roleAllowedInPost(role)).map((role) => <option key={role} value={role}>{ROLE_LABELS[role][ar ? 'ar' : 'fr']}</option>)}
            </select>
          </label>
          <button className="purchase-primary"><Save size={14} /> {tx('Créer l’utilisateur', 'إنشاء المستخدم')}</button>
        </form>
      </section>
      <section className="purchase-panel">
        <h3><Users size={17} /> {tx('Utilisateurs de ce poste', 'مستخدمو هذا الجهاز')}</h3>
        <div className="purchase-table-scroll"><table className="purchase-table">
          <thead><tr>
            <th>{tx('Nom', 'الاسم')}</th><th>{tx('Identifiant', 'المعرّف')}</th>
            <th>{tx('Rôle', 'الدور')}</th><th>{tx('État', 'الحالة')}</th>
            <th>{tx('Dernière connexion', 'آخر دخول')}</th><th>{tx('Actions', 'الإجراءات')}</th>
          </tr></thead>
          <tbody>{users.map((raw) => {
            const user = publicUser(raw);
            return (
              <tr key={user.id}>
                <td><b>{user.displayName}</b></td>
                <td dir="ltr">{user.username}</td>
                <td>
                  <select
                    aria-label={tx('Rôle', 'الدور')}
                    value={user.role}
                    onChange={(e) => updateUser(raw, { role: e.target.value }, 'user.role-changed', { from: user.role, to: e.target.value })}
                  >
                    {ROLES.filter((role) => roleAllowedInPost(role)).map((role) => <option key={role} value={role}>{ROLE_LABELS[role][ar ? 'ar' : 'fr']}</option>)}
                  </select>
                </td>
                <td><Badge tone={user.active ? 'success' : 'warning'}>{user.active ? tx('Actif', 'نشط') : tx('Désactivé', 'معطّل')}</Badge></td>
                <td>{user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleString(ar ? 'ar-DZ' : 'fr-FR') : '—'}</td>
                <td><div className="billing-actions">
                  <button className="billing-action" onClick={() => setReset({ userId: user.id, password: '' })}>
                    {tx('Réinitialiser le mot de passe', 'إعادة تعيين كلمة المرور')}
                  </button>
                  <button
                    className="billing-action"
                    onClick={() => updateUser(raw, { active: !user.active }, user.active ? 'user.disabled' : 'user.enabled')}
                  >
                    {user.active ? tx('Désactiver', 'تعطيل') : tx('Réactiver', 'إعادة تفعيل')}
                  </button>
                </div></td>
              </tr>
            );
          })}</tbody>
        </table></div>
        {reset.userId && (
          <form className="admin-form admin-reset" onSubmit={resetPassword}>
            <label>{tx('Nouveau mot de passe', 'كلمة المرور الجديدة')}
              <input required type="password" autoComplete="new-password" value={reset.password} onChange={(e) => setReset({ ...reset, password: e.target.value })} />
            </label>
            <button className="purchase-primary"><Save size={14} /> {tx('Confirmer la réinitialisation', 'تأكيد إعادة التعيين')}</button>
            <button type="button" className="purchase-secondary" onClick={() => setReset({ userId: '', password: '' })}>{tx('Annuler', 'إلغاء')}</button>
          </form>
        )}
      </section>
    </div>
  );
}

// --------------------------------------------------------------- audit log ---

export function AuditLog({ language = 'ar', actor }) {
  const ar = language === 'ar';
  const tx = (fr, arText) => (ar ? arText : fr);
  const [entries, setEntries] = useState(() => read(AUDIT_KEY, []));
  const [archive, setArchive] = useState(() => read(AUDIT_ARCHIVE_KEY, []));
  const [archiveNotice, setArchiveNotice] = useState('');
  const [confirmClearArchive, setConfirmClearArchive] = useState(false);
  const exportArchive = () => {
    const blob = new Blob([JSON.stringify({
      format: 'soummam-audit-archive', version: 1,
      exportedAt: new Date().toISOString(), exportedBy: actor?.username || null,
      entries: archive,
    }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Soummam-audit-archive-${today()}.json`;
    link.click();
    URL.revokeObjectURL(url);
    recordAudit({
      action: 'audit.archive-exported', entity: 'audit-archive',
      details: { entries: archive.length },
    });
    setEntries(read(AUDIT_KEY, []));
    setArchiveNotice(tx(
      'Archive du journal exportée. Conservez-la avec vos sauvegardes chiffrées.',
      'صُدّر أرشيف السجل. احفظه مع نسخك المشفرة.',
    ));
  };
  const clearArchive = () => {
    if (!writeData(AUDIT_ARCHIVE_KEY, [], undefined, {
      audit: {
        action: 'audit.archive-cleared', entity: 'audit-archive',
        details: { entries: archive.length },
      },
    })) {
      setArchiveNotice(tx('Échec de purge de l’archive.', 'تعذر مسح الأرشيف.'));
      setConfirmClearArchive(false);
      return;
    }
    setArchive([]);
    setEntries(read(AUDIT_KEY, []));
    setConfirmClearArchive(false);
    setArchiveNotice(tx('Archive du journal purgée après export explicite.', 'مُسح أرشيف السجل بعد تصدير صريح.'));
  };
  const [actorFilter, setActorFilter] = useState('');
  const [actionFilter, setActionFilter] = useState('');
  const [query, setQuery] = useState('');
  const actors = useMemo(() => [...new Set(entries.map((e) => e.actorUsername).filter(Boolean))], [entries]);
  const actions = useMemo(() => [...new Set(entries.map((e) => e.action).filter(Boolean))].sort(), [entries]);
  const visible = filterAudit(entries, { actorUsername: actorFilter, action: actionFilter, query }).slice(0, 300);

  return (
    <div className="billing-wrap">
      <Notice>{tx(
        `Journal local en ajout seul : il ne se modifie pas depuis l’application. Il attribue les actions sensibles, sans jamais contenir de mot de passe. Au-delà de ${AUDIT_ACTIVE_LIMIT} entrées actives, les plus anciennes passent dans l’archive ci-dessous (incluse dans chaque sauvegarde) au lieu d’être perdues.`,
        `سجل محلي بالإضافة فقط: لا يُعدَّل من داخل التطبيق، وينسب العمليات الحساسة لأصحابها دون أن يحتوي أي كلمة مرور. عند تجاوز ${AUDIT_ACTIVE_LIMIT} قيدًا نشطًا تنتقل الأقدم إلى الأرشيف أدناه (المشمول في كل نسخة احتياطية) بدل فقدها.`,
      )}</Notice>
      <section className="purchase-panel">
        <div className="purchase-list-head">
          <h3>{tx('Archive du journal', 'أرشيف السجل')} ({archive.length})</h3>
          <div className="backup-actions">
            <button className="secondary-btn" disabled={!archive.length} onClick={exportArchive}>
              <Download size={15} /> {tx('Exporter l’archive', 'تصدير الأرشيف')}
            </button>
            <button className="secondary-btn danger-action" disabled={!archive.length} onClick={() => setConfirmClearArchive(true)}>
              {tx('Purger l’archive…', 'مسح الأرشيف…')}
            </button>
          </div>
        </div>
        {archiveNotice && <p className="backup-notice" role="status">{archiveNotice}</p>}
        <p className="billing-help">{tx(
          'Exportez l’archive avant toute purge : la purge est définitive sur ce poste et elle-même inscrite au journal actif.',
          'صدّر الأرشيف قبل أي مسح: المسح نهائي على هذا الجهاز ويُقيد نفسه في السجل النشط.',
        )}</p>
      </section>
      <ConfirmDialog
        open={confirmClearArchive}
        title={tx('Purger l’archive du journal ?', 'مسح أرشيف السجل؟')}
        message={tx(
          `${archive.length} entrées archivées seront définitivement supprimées de ce poste. Exportez-les d’abord si vous devez les conserver.`,
          `سيُحذف ${archive.length} قيدًا مؤرشفًا نهائيًا من هذا الجهاز. صدّره أولًا إن احتجت الاحتفاظ به.`,
        )}
        confirmLabel={tx('Purger l’archive', 'مسح الأرشيف')}
        cancelLabel={tx('Annuler', 'إلغاء')}
        onCancel={() => setConfirmClearArchive(false)}
        onConfirm={clearArchive}
      />
      <section className="purchase-panel">
        <div className="purchase-list-head">
          <h3><History size={17} /> {tx('Journal d’audit', 'سجل التدقيق')} ({entries.length})</h3>
          <div className="audit-filters">
            <label className="module-search audit-search"><Search size={15} />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tx('Rechercher…', 'بحث…')} />
            </label>
            <select aria-label={tx('Utilisateur', 'المستخدم')} value={actorFilter} onChange={(e) => setActorFilter(e.target.value)}>
              <option value="">{tx('Tous les utilisateurs', 'كل المستخدمين')}</option>
              {actors.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
            <select aria-label={tx('Action', 'العملية')} value={actionFilter} onChange={(e) => setActionFilter(e.target.value)}>
              <option value="">{tx('Toutes les actions', 'كل العمليات')}</option>
              {actions.map((action) => <option key={action} value={action}>{codeLabel(action, language)}</option>)}
            </select>
          </div>
        </div>
        {!visible.length
          ? <EmptyState>{tx('Aucune entrée correspondante.', 'لا توجد قيود مطابقة.')}</EmptyState>
          : (
            <div className="purchase-table-scroll"><table className="purchase-table">
              <thead><tr>
                <th>{tx('Date et heure', 'التاريخ والوقت')}</th><th>{tx('Utilisateur', 'المستخدم')}</th>
                <th>{tx('Action', 'العملية')}</th><th>{tx('Élément', 'العنصر')}</th>
                <th>{tx('Motif', 'السبب')}</th><th>{tx('Détails', 'التفاصيل')}</th>
              </tr></thead>
              <tbody>{visible.map((entry) => (
                <tr key={entry.id}>
                  <td>{new Date(entry.at).toLocaleString(ar ? 'ar-DZ' : 'fr-FR')}</td>
                  <td><b>{entry.actorUsername}</b><small>{ROLE_LABELS[entry.actorRole]?.[ar ? 'ar' : 'fr'] || entry.actorRole}</small></td>
                  <td>{codeLabel(entry.action, language)}</td>
                  <td>{codeLabel(entry.entity, language)}{entry.entityId ? <small dir="ltr">{entry.entityId}</small> : null}</td>
                  <td>{entry.reason || '—'}</td>
                  <td><small className="audit-details">{Object.entries(entry.details || {})
                    .map(([key, value]) => `${codeLabel(key, language)}: ${typeof value === 'boolean' ? (value ? tx('Oui', 'نعم') : tx('Non', 'لا')) : typeof value === 'object' ? JSON.stringify(value) : value}`)
                    .join(' · ') || '—'}</small></td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        {entries.length > visible.length && (
          <p className="billing-help">{tx(
            `Affichage des ${visible.length} entrées les plus récentes correspondant aux filtres.`,
            `يُعرض أحدث ${visible.length} قيدًا مطابقًا للتصفية.`,
          )}</p>
        )}
      </section>
    </div>
  );
}

// ------------------------------------------- honest basic modules (Phase 3) ---

export function SuppliersModule({ language = 'ar' }) {
  const ar = language === 'ar';
  const tx = (fr, arText) => (ar ? arText : fr);
  const [suppliers] = useState(() => read('soummam-suppliers-v1', []));
  const [invoices] = useState(() => read('soummam-purchase-invoices-v1', []));
  const [returns] = useState(() => read('soummam-supplier-returns-v1', []));
  const [query, setQuery] = useState('');
  const rows = suppliers
    .map((supplier) => {
      const own = invoices.filter((i) => String(i.supplierId) === String(supplier.id));
      const received = own.filter((i) => i.status === 'Réceptionnée');
      const ownReturns = returns.filter((r) => String(r.supplierId) === String(supplier.id) && !isCancelled(r));
      return {
        supplier,
        invoiceCount: own.length,
        receivedTotal: received.reduce((s, i) => s + Number(i.total || 0), 0),
        pending: own.filter((i) => i.status !== 'Réceptionnée').length,
        returnsTotal: ownReturns.reduce((s, r) => s + Number(r.total || 0), 0),
      };
    })
    .filter(({ supplier }) => supplier.name.toLowerCase().includes(query.toLowerCase()));

  return (
    <div className="billing-wrap">
      <Notice>{tx(
        'Vue calculée depuis les factures et retours de ce poste. La création d’un fournisseur se fait dans « Factures fournisseurs ».',
        'عرض محسوب من فواتير هذا الجهاز وإرجاعاته. إنشاء مورد جديد يتم من قسم «فواتير الموردين».',
      )}</Notice>
      <section className="purchase-panel">
        <div className="purchase-list-head">
          <h3><Building2 size={17} /> {tx('Fournisseurs', 'الموردون')} ({suppliers.length})</h3>
          <label className="module-search audit-search"><Search size={15} />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tx('Rechercher…', 'بحث…')} />
          </label>
        </div>
        {!rows.length
          ? <EmptyState>{tx('Aucun fournisseur enregistré.', 'لا يوجد موردون مسجلون.')}</EmptyState>
          : (
            <div className="purchase-table-scroll"><table className="purchase-table">
              <thead><tr>
                <th>{tx('Fournisseur', 'المورد')}</th><th>{tx('Téléphone', 'الهاتف')}</th>
                <th>NIF</th><th>{tx('Factures', 'الفواتير')}</th>
                <th>{tx('Total réceptionné', 'إجمالي المستلم')}</th>
                <th>{tx('En attente', 'قيد الانتظار')}</th><th>{tx('Retours', 'الإرجاعات')}</th>
              </tr></thead>
              <tbody>{rows.map(({ supplier, invoiceCount, receivedTotal, pending, returnsTotal }) => (
                <tr key={supplier.id}>
                  <td><b>{supplier.name}</b></td><td>{supplier.phone || '—'}</td>
                  <td>{supplier.taxId || '—'}</td><td>{invoiceCount}</td>
                  <td>{money(receivedTotal)}</td><td>{pending}</td><td>{money(returnsTotal)}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
      </section>
    </div>
  );
}

export function PurchaseReports({ language = 'ar', actor }) {
  const ar = language === 'ar';
  const tx = (fr, arText) => (ar ? arText : fr);
  const [invoices] = useState(() => read('soummam-purchase-invoices-v1', []));
  const [lots] = useState(() => read('soummam-stock-lots-v1', []));
  const [movements] = useState(() => read('soummam-stock-movements-v1', []));
  const [returns] = useState(() => read('soummam-supplier-returns-v1', []));
  const [suppliers] = useState(() => read('soummam-suppliers-v1', []));
  const [period, setPeriod] = useState('month');
  const inPeriod = (value) => {
    const day = String(value || '').slice(0, 10);
    if (!day || period === 'all') return period === 'all';
    return period === 'today' ? day === today() : day.slice(0, 7) === today().slice(0, 7);
  };
  const periodInvoices = invoices.filter((i) => inPeriod(i.date || i.createdAt));
  const received = periodInvoices.filter((i) => i.status === 'Réceptionnée');
  const periodReturns = returns.filter((r) => inPeriod(r.date || r.createdAt) && !isCancelled(r));
  const periodMovements = movements.filter((m) => inPeriod(m.date || m.createdAt) && !isCancelled(m));
  const stockValue = lots.reduce((s, l) => s + Math.max(0, Number(l.remaining) || 0) * (Number(l.unitPrice) || 0), 0);
  const stockUnits = lots.reduce((s, l) => s + Math.max(0, Number(l.remaining) || 0), 0);
  const soon = addDays(todayAlgiers(), 30);
  const expiryAlerts = lots.filter((l) => Number(l.remaining) > 0 && l.expiry && l.expiry <= soon).length;

  const exportCsv = () => {
    if (!can(actor?.role, 'export.sensitive')) return;
    const rows = [
      [tx('Rapport achats', 'تقرير المشتريات'), tx({today:'Aujourd’hui',month:'Ce mois',all:'Tout l’historique'}[period]||period, {today:'اليوم',month:'هذا الشهر',all:'كل السجل'}[period]||period)], [],
      [tx('Facture', 'الفاتورة'), tx('Date', 'التاريخ'), tx('Fournisseur (id)', 'المورد (المعرّف)'), tx('Total', 'الإجمالي'), tx('État', 'الحالة')],
      ...periodInvoices.map((i) => [i.number, i.date, suppliers.find((s) => String(s.id) === String(i.supplierId))?.name || i.supplierId, i.total, codeLabel(i.status, language)]),
      [], [tx('Retours fournisseurs', 'مرتجعات الموردين'), tx('Date', 'التاريخ'), tx('Valeur estimée', 'القيمة التقديرية')],
      ...periodReturns.map((r) => [r.number, r.date, r.total]),
    ];
    const csv = `\uFEFF${rows.map((row) => row.map(csvCell).join(';')).join('\r\n')}`;
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `soummam-rapport-achats-${today()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    recordAudit({ action: 'export.sensitive', entity: 'purchase-report', details: { period } });
  };

  return (
    <div className="billing-wrap">
      <Notice>{tx(
        'Indicateurs calculés depuis les données locales de ce poste. L’export CSV est réservé au propriétaire.',
        'مؤشرات محسوبة من بيانات هذا الجهاز المحلية. تصدير CSV مقصور على المالك.',
      )}</Notice>
      <div className="billing-kpis">
        <div><small>{tx('Factures de la période', 'فواتير الفترة')}</small><b>{periodInvoices.length}</b></div>
        <div><small>{tx('Total réceptionné', 'إجمالي المستلم')}</small><b>{money(received.reduce((s, i) => s + Number(i.total || 0), 0))}</b></div>
        <div><small>{tx('Valeur du stock restant', 'قيمة المخزون المتبقي')}</small><b>{money(stockValue)}</b></div>
        <div><small>{tx('Unités en stock', 'وحدات المخزون')}</small><b>{stockUnits.toLocaleString('fr-FR')}</b></div>
      </div>
      <section className="purchase-panel">
        <div className="purchase-list-head">
          <h3><ClipboardList size={17} /> {tx('Rapports achats', 'تقارير المشتريات')}</h3>
          <div className="audit-filters">
            <select aria-label={tx('Période', 'الفترة')} value={period} onChange={(e) => setPeriod(e.target.value)}>
              <option value="today">{tx('Aujourd’hui', 'اليوم')}</option>
              <option value="month">{tx('Ce mois', 'هذا الشهر')}</option>
              <option value="all">{tx('Tout l’historique', 'كل السجل')}</option>
            </select>
            {can(actor?.role, 'export.sensitive') && (
              <button className="purchase-secondary" onClick={exportCsv}>
                <Download size={14} /> {tx('Exporter CSV', 'تصدير CSV')}
              </button>
            )}
          </div>
        </div>
        <div className="purchase-table-scroll"><table className="purchase-table">
          <tbody>
            <tr><td>{tx('Factures en brouillon / à corriger', 'فواتير مسودة / للتصحيح')}</td><td><b>{periodInvoices.filter((i) => i.status !== 'Réceptionnée').length}</b></td></tr>
            <tr><td>{tx('Retours fournisseurs (valeur estimée)', 'إرجاعات الموردين (قيمة تقديرية)')}</td><td><b>{money(periodReturns.reduce((s, r) => s + Number(r.total || 0), 0))}</b></td></tr>
            <tr><td>{tx('Mouvements de stock de la période', 'حركات مخزون الفترة')}</td><td><b>{periodMovements.length}</b></td></tr>
            <tr><td>{tx('Lots expirés ou expirant sous 30 jours', 'دفعات منتهية أو تنتهي خلال 30 يومًا')}</td><td><b>{expiryAlerts}</b></td></tr>
          </tbody>
        </table></div>
      </section>
      <section className="purchase-panel">
        <h3><FileText size={17} /> {tx('Factures de la période', 'فواتير الفترة')}</h3>
        {!periodInvoices.length
          ? <EmptyState>{tx('Aucune facture sur cette période.', 'لا فواتير في هذه الفترة.')}</EmptyState>
          : (
            <div className="purchase-table-scroll"><table className="purchase-table">
              <thead><tr><th>{tx('Facture', 'الفاتورة')}</th><th>{tx('Date', 'التاريخ')}</th><th>{tx('Lignes', 'السطور')}</th><th>{tx('Total', 'الإجمالي')}</th><th>{tx('État', 'الحالة')}</th></tr></thead>
              <tbody>{periodInvoices.map((invoice) => (
                <tr key={invoice.id}>
                  <td><b>{invoice.number}</b></td><td>{invoice.date}</td>
                  <td>{(invoice.lines || []).length}</td><td>{money(invoice.total)}</td>
                  <td><Badge tone={invoice.status === 'Réceptionnée' ? 'success' : 'warning'}>{codeLabel(invoice.status, language)}</Badge></td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
      </section>
    </div>
  );
}

export function CustomersModule({ language = 'ar', actor }) {
  const ar = language === 'ar';
  const tx = (fr, arText) => (ar ? arText : fr);
  const [customers, setCustomers] = useState(() => read('soummam-sales-customers-v1', []));
  const [orders] = useState(() => read('soummam-sales-orders-v1', []));
  const [invoices] = useState(() => read('soummam-sales-invoices-v1', []));
  const [payments] = useState(() => read('soummam-sales-payments-v1', []));
  const [creditNotes] = useState(() => read('soummam-sales-credit-notes-v1', []));
  const [query, setQuery] = useState('');
  const canWrite = can(actor?.role, 'sales.write');
  const [customerForm, setCustomerForm] = useState({ name: '', phone: '', address: '', zone: '', tradeRegister: '' });
  const [formNotice, setFormNotice] = useState('');
  const addCustomer = (e) => {
    e.preventDefault();
    const name = customerForm.name.trim();
    if (!name) return;
    const duplicate = customers.some((c) => c.name.trim().toLowerCase() === name.toLowerCase()
      && String(c.phone || '').trim() === customerForm.phone.trim() && customerForm.phone.trim());
    if (duplicate) { setFormNotice(tx('Un client avec ce nom et ce téléphone existe déjà.', 'يوجد زبون بنفس الاسم والهاتف مسبقًا.')); return; }
    const customer = { ...customerForm, name, id: newId() };
    if (!writeData('soummam-sales-customers-v1', [customer, ...customers], undefined,
      { audit: { action: 'customer.created', entity: 'sales-customer', entityId: customer.id, details: { name } } })) {
      setFormNotice(tx('Enregistrement local impossible, rien n’a été enregistré.', 'تعذر الحفظ المحلي ولم يُسجَّل شيء.'));
      return;
    }
    setCustomers([customer, ...customers]);
    setCustomerForm({ name: '', phone: '', address: '', zone: '', tradeRegister: '' });
    setFormNotice(tx(`Client « ${name} » ajouté. Il apparaît maintenant dans les commandes, la commande rapide et les dettes de tournée.`, `أُضيف الزبون «${name}». يظهر الآن في الطلبيات والطلب السريع وديون الجولة.`));
  };
  const rows = customers
    .map((customer) => {
      const ownInvoices = invoices.filter((i) => String(i.customerId) === String(customer.id) && !isCancelled(i));
      const ownPayments = payments.filter((p) => String(p.customerId) === String(customer.id) && !isCancelled(p));
      return {
        customer,
        orderCount: orders.filter((o) => String(o.customerId) === String(customer.id) && !isCancelled(o)).length,
        invoiced: ownInvoices.reduce((s, i) => s + Number(i.total || 0), 0),
        collected: ownPayments.reduce((s, p) => s + Number(p.amount || 0), 0),
        balance: ownInvoices.reduce((s, i) => s + invoiceBalance(i, payments, creditNotes), 0),
      };
    })
    .filter(({ customer }) => `${customer.name} ${customer.phone || ''}`.toLowerCase().includes(query.toLowerCase()));
  const totalBalance = rows.reduce((s, r) => s + r.balance, 0);

  return (
    <div className="billing-wrap">
      <Notice>{tx(
        'Soldes calculés depuis les factures, encaissements et avoirs actifs de ce poste (les annulations documentées sont exclues).',
        'أرصدة محسوبة من الفواتير والتحصيلات وإشعارات الدائن النشطة على هذا الجهاز (الإلغاءات الموثقة مستبعدة).',
      )}</Notice>
      {canWrite && (
        <section className="purchase-panel">
          <h3><UserPlus size={17} /> {tx('Ajouter un client', 'إضافة زبون جديد')}</h3>
          {formNotice && <p className="billing-help">{formNotice}</p>}
          <form className="dispatch-form dispatch-customer-form" onSubmit={addCustomer}>
            <input required placeholder={tx('Nom du client / magasin *', 'اسم الزبون / المحل *')} value={customerForm.name}
              onChange={(e) => setCustomerForm({ ...customerForm, name: e.target.value })} />
            <input placeholder={tx('Téléphone', 'الهاتف')} value={customerForm.phone}
              onChange={(e) => setCustomerForm({ ...customerForm, phone: e.target.value })} />
            <input placeholder={tx('Adresse', 'العنوان')} value={customerForm.address}
              onChange={(e) => setCustomerForm({ ...customerForm, address: e.target.value })} />
            <input placeholder={tx('Zone / quartier', 'المنطقة / الحي')} value={customerForm.zone}
              onChange={(e) => setCustomerForm({ ...customerForm, zone: e.target.value })} />
            <input placeholder={tx('Registre de commerce', 'السجل التجاري')} value={customerForm.tradeRegister}
              onChange={(e) => setCustomerForm({ ...customerForm, tradeRegister: e.target.value })} />
            <button className="purchase-primary"><Save size={14} /> {tx('Enregistrer le client', 'حفظ الزبون')}</button>
          </form>
        </section>
      )}
      <div className="billing-kpis">
        <div><small>{tx('Clients référencés', 'الزبائن المسجلون')}</small><b>{customers.length}</b></div>
        <div><small>{tx('Dettes ouvertes', 'الديون المفتوحة')}</small><b>{money(totalBalance)}</b></div>
        <div><small>{tx('Factures actives', 'الفواتير النشطة')}</small><b>{invoices.filter((i) => !isCancelled(i)).length}</b></div>
        <div><small>{tx('Commandes actives', 'الطلبيات النشطة')}</small><b>{orders.filter((o) => !isCancelled(o)).length}</b></div>
      </div>
      <section className="purchase-panel">
        <div className="purchase-list-head">
          <h3><Wallet size={17} /> {tx('Clients & soldes', 'الزبائن والأرصدة')}</h3>
          <label className="module-search audit-search"><Search size={15} />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tx('Rechercher…', 'بحث…')} />
          </label>
        </div>
        {!rows.length
          ? <EmptyState>{tx('Aucun client enregistré.', 'لا يوجد زبائن مسجلون.')}</EmptyState>
          : (
            <div className="purchase-table-scroll"><table className="purchase-table">
              <thead><tr>
                <th>{tx('Client', 'الزبون')}</th><th>{tx('Téléphone', 'الهاتف')}</th>
                <th>{tx('Adresse', 'العنوان')}</th><th>{tx('Commandes', 'الطلبيات')}</th>
                <th>{tx('Facturé', 'المفوتر')}</th><th>{tx('Encaissé', 'المحصّل')}</th>
                <th>{tx('Solde dû', 'الرصيد المستحق')}</th>
              </tr></thead>
              <tbody>{rows.map(({ customer, orderCount, invoiced, collected, balance }) => (
                <tr key={customer.id}>
                  <td><b>{customer.name}</b></td><td>{customer.phone || '—'}</td>
                  <td>{customer.address || '—'}</td><td>{orderCount}</td>
                  <td>{money(invoiced)}</td><td>{money(collected)}</td>
                  <td><b>{money(balance)}</b></td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
      </section>
      <p className="purchase-footnote"><Package size={13} /> {tx(
        'Les ventes comptoir ne sont pas proposées : aucun flux de caisse comptoir n’existe encore entre les deux postes.',
        'مبيعات المحل غير معروضة: لا يوجد بعد مسار صندوق محل بين المنصبين.',
      )}</p>
    </div>
  );
}
