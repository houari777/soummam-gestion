import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, RefreshCw, ShieldCheck, Wifi } from 'lucide-react';
import LanguageBoundary from './LanguageBoundary.jsx';
import { getCurrentPost, getPostConfig, otherPost } from './lib/post.js';
import { listConflicts, localSyncStatus, resolveConflict, runClientSync } from './lib/sync-client.js';
import { readData, recordAudit } from './lib/data.js';
import { EXCHANGE_LOG_KEY, PENDING_IMPORTS_KEY } from './lib/admin.js';
import { SYNC_PROTOCOL_VERSION } from './lib/sync.js';
import { codeLabel, translateKey } from './lib/i18n.js';

// Owner-only LAN sync centre, present in both programs. Purchasing hosts the
// server; sales connects to it. The pairing code is typed here once, sent to
// the Electron main process, and never shown again (server keeps a scrypt
// hash; client keeps it in the OS vault when available).
export default function SyncPanel({ language = 'ar', actor }) {
  const ar = language === 'ar';
  const tx = (fr, arText) => (ar ? arText : fr);
  const post = getCurrentPost();
  const config = getPostConfig(post);
  const isServer = config.syncRole === 'server';
  const [desktopStatus, setDesktopStatus] = useState(null);
  const [localStatus, setLocalStatus] = useState(() => localSyncStatus());
  const [conflicts, setConflicts] = useState(() => listConflicts());
  const [exchangeLog, setExchangeLog] = useState(() => readData(EXCHANGE_LOG_KEY, []));
  const [pendingImports, setPendingImports] = useState(() => readData(PENDING_IMPORTS_KEY, []));
  const [form, setForm] = useState({ host: '', port: 47831, pairingCode: '' });
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const desktop = window.soummamDesktop?.sync;

  const refresh = useCallback(async () => {
    setLocalStatus(localSyncStatus());
    setConflicts(listConflicts());
    const log = readData(EXCHANGE_LOG_KEY, []);
    setExchangeLog(Array.isArray(log) ? log : []);
    const imports = readData(PENDING_IMPORTS_KEY, []);
    setPendingImports(Array.isArray(imports) ? imports : []);
    if (desktop?.status) {
      try {
        const status = await desktop.status();
        setDesktopStatus(status);
        setForm((current) => ({
          ...current,
          host: current.host || status?.host || '',
          port: current.port || status?.port || 47831,
        }));
      } catch { /* status stays as last known */ }
    }
  }, [desktop]);

  useEffect(() => {
    refresh();
    const timer = window.setInterval(refresh, 5000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  if (actor?.role !== 'owner') {
    return (
      <LanguageBoundary language={language}>
        <section className="panel">
          <p>{tx('Synchronisation réservée au propriétaire.', 'المزامنة مخصصة للمالك فقط.')}</p>
        </section>
      </LanguageBoundary>
    );
  }

  const saveConfig = async (event) => {
    event.preventDefault();
    if (!desktop?.configure) {
      setNotice(tx('Disponible uniquement dans l’application de bureau.', 'متاحة فقط في تطبيق سطح المكتب.'));
      return;
    }
    setBusy(true);
    try {
      const result = await desktop.configure({
        host: form.host.trim(),
        port: Number(form.port) || 47831,
        pairingCode: form.pairingCode || undefined,
      });
      setForm((current) => ({ ...current, pairingCode: '' }));
      if (result?.ok) {
        recordAudit({
          action: 'sync.configured', entity: 'sync',
          details: { role: config.syncRole, host: isServer ? null : form.host.trim(), port: Number(form.port) || 47831, pairingChanged: Boolean(form.pairingCode) },
        });
        setNotice(tx('Configuration enregistrée.', 'تم حفظ الإعدادات.'));
      } else {
        setNotice(tx(`Échec : ${result?.error || 'inconnu'}`, `فشل: ${result?.error || 'غير معروف'}`));
      }
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const testConnection = async () => {
    if (!desktop?.test) return;
    setBusy(true);
    try {
      const result = await desktop.test();
      setNotice(result?.ok
        ? tx(`Connexion réussie avec ${result.post}.`, `نجح الاتصال مع ${result.post}.`)
        : tx(`Connexion échouée : ${result?.error || 'inconnu'}`, `فشل الاتصال: ${result?.error || 'غير معروف'}`));
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const syncNow = async () => {
    setBusy(true);
    try {
      if (isServer) {
        await refresh();
        setNotice(tx(
          'Ce poste héberge le serveur : la synchronisation part du poste Ventes (bouton « Synchroniser maintenant » là-bas, plus automatique).',
          'هذا الجهاز يستضيف الخادم: المزامنة تبدأ من جهاز المبيعات (زر «مزامنة الآن» هناك، إضافة إلى المزامنة التلقائية).',
        ));
        return;
      }
      const result = await runClientSync();
      setNotice(result.ok
        ? tx(`Synchronisation terminée : ${result.pushed} envoyé(s), ${result.pulled} reçu(s).`,
          `اكتملت المزامنة: أُرسل ${result.pushed} واستُقبل ${result.pulled}.`)
        : tx(`Synchronisation échouée : ${result.error}. Les opérations restent en attente.`,
          `فشلت المزامنة: ${result.error}. العمليات تبقى في الانتظار.`));
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const openConflicts = conflicts.filter((c) => !c.resolvedAt);
  const addresses = desktopStatus?.serverAddresses || [];

  // Exchange journal (owner-only screen): pending imports are the sales
  // documents awaiting an explicit administration confirmation; the log
  // is the readable trace of every exchange, newest first. Only metadata
  // is shown — never document contents or the pairing code.
  const importCounts = {
    pending: pendingImports.filter((i) => i.status === 'pending').length,
    confirmed: pendingImports.filter((i) => i.status === 'confirmed').length,
    rejected: pendingImports.filter((i) => i.status === 'rejected').length,
  };
  const lastImportAt = [
    ...pendingImports.map((i) => i.receivedAt),
    ...exchangeLog.filter((e) => e.direction === 'sales-to-admin').map((e) => e.at),
  ].filter(Boolean).sort().at(-1) || null;
  const formatAt = (value) => (value
    ? new Date(value).toLocaleString(ar ? 'ar-DZ' : 'fr-FR')
    : translateKey('sync.never', language));
  const directionLabel = (direction) => ({
    'sales-to-admin': translateKey('sync.direction.salesToAdmin', language),
    'admin-confirmation': translateKey('sync.direction.adminConfirmation', language),
  }[direction] || codeLabel(direction, language));
  const typeLabel = (type) => ({
    'stock.sale': translateKey('sync.type.stockSale', language),
    'stock.return': translateKey('sync.type.stockReturn', language),
    'exchange.report': translateKey('sync.type.exchangeReport', language),
    'record.upsert': translateKey('sync.type.recordUpsert', language),
    'record.delete': translateKey('sync.type.recordDelete', language),
  }[type] || codeLabel(type, language));
  const resultLabel = (result) => ({
    'pending-import': translateKey('sync.result.pendingImport', language),
    confirmed: translateKey('sync.result.confirmed', language),
    rejected: translateKey('sync.result.rejected', language),
    'duplicate-confirmed': translateKey('sync.result.duplicateConfirmed', language),
  }[result] || codeLabel(result, language));

  return (
    <LanguageBoundary language={language}>
      <section className="panel sync-panel">
        <div className="panel-heading">
          <div>
            <h3><Wifi size={18} /> {tx('Synchronisation réseau local', 'المزامنة عبر الشبكة المحلية')}</h3>
            <p>
              {isServer
                ? tx('Ce programme héberge le serveur de synchronisation. Le poste Ventes s’y connecte avec le code d’appairage.',
                  'هذا البرنامج يستضيف خادم المزامنة. جهاز المبيعات يتصل به برمز الإقران.')
                : tx('Ce programme se connecte au serveur du poste Achats & Stock pour échanger les données.',
                  'هذا البرنامج يتصل بخادم جهاز المشتريات والمخزون لتبادل البيانات.')}
            </p>
          </div>
          <ShieldCheck size={20} />
        </div>

        <div className="sync-status-grid">
          <div><b>{tx('Programme', 'البرنامج')}</b><span>{config.productName}</span></div>
          <div><b>{tx('Rôle', 'الدور')}</b><span>{isServer ? tx('Serveur', 'خادم') : tx('Client', 'عميل')}</span></div>
          <div><b>{tx('Appairage', 'الإقران')}</b><span>{desktopStatus?.paired
            ? tx('Configuré', 'مضبوط')
            : tx('Non configuré', 'غير مضبوط')}</span></div>
          <div><b>{tx('En attente', 'في الانتظار')}</b><span>{localStatus.pending}</span></div>
          <div><b>{tx('Dernière synchronisation', 'آخر مزامنة ناجحة')}</b><span>{localStatus.lastSyncAt
            ? new Date(localStatus.lastSyncAt).toLocaleString(ar ? 'ar-DZ' : 'fr-FR')
            : tx('Jamais', 'أبدًا')}</span></div>
          <div><b>{tx('Conflits ouverts', 'تعارضات مفتوحة')}</b><span>{openConflicts.length}</span></div>
        </div>
        {localStatus.lastError && (
          <p className="auth-error" role="alert">
            <AlertTriangle size={15} /> {tx('Dernière erreur', 'آخر خطأ')}: {localStatus.lastError}
          </p>
        )}
        {isServer && addresses.length > 0 && (
          <p>
            {tx('Adresses de ce poste sur le réseau local (à saisir sur le poste Ventes) :',
              'عناوين هذا الجهاز على الشبكة المحلية (تُدخل في جهاز المبيعات):')}{' '}
            <b dir="ltr">{addresses.join(' · ')}</b>
            {' '}{tx('port', 'المنفذ')} <b dir="ltr">{desktopStatus?.port || form.port}</b>
          </p>
        )}

        <form className="auth-form sync-form" onSubmit={saveConfig}>
          {!isServer && (
            <label>{tx('Adresse IP du poste Achats', 'عنوان IP لجهاز المشتريات')}
              <input dir="ltr" required placeholder="192.168.1.20" value={form.host}
                onChange={(e) => setForm({ ...form, host: e.target.value })} />
            </label>
          )}
          <label>{tx('Port', 'المنفذ')}
            <input dir="ltr" type="number" min="1024" max="65535" value={form.port}
              onChange={(e) => setForm({ ...form, port: e.target.value })} />
          </label>
          <label>{desktopStatus?.paired
            ? tx('Nouveau code d’appairage (laisser vide pour garder l’actuel)', 'رمز إقران جديد (اتركه فارغًا للإبقاء على الحالي)')
            : tx('Code d’appairage (le même sur les deux postes, 8 caractères minimum)', 'رمز الإقران (نفسه في الجهازين، 8 أحرف على الأقل)')}
            <input type="password" autoComplete="new-password" value={form.pairingCode}
              onChange={(e) => setForm({ ...form, pairingCode: e.target.value })} />
          </label>
          <div className="sync-actions">
            <button className="purchase-primary" disabled={busy}>
              <ShieldCheck size={15} /> {tx('Enregistrer', 'حفظ الإعدادات')}
            </button>
            {!isServer && (
              <button type="button" className="purchase-secondary" disabled={busy} onClick={testConnection}>
                {tx('Tester la connexion', 'اختبار الاتصال')}
              </button>
            )}
            <button type="button" className="purchase-secondary" disabled={busy} onClick={syncNow}>
              <RefreshCw size={15} /> {tx('Synchroniser maintenant', 'مزامنة الآن')}
            </button>
          </div>
        </form>
        {notice && <p role="status"><CheckCircle2 size={15} /> {notice}</p>}
        <p className="auth-limit">
          {tx(
            'Réseau local de confiance uniquement : ne redirigez jamais ce port depuis Internet. Autorisez le programme dans le pare-feu Windows sur le réseau privé. Sans connexion, les opérations attendent et partent automatiquement au retour du réseau.',
            'شبكة محلية موثوقة فقط: لا تحوّل هذا المنفذ من الإنترنت أبدًا. اسمح للبرنامج في جدار حماية Windows على الشبكة الخاصة. دون اتصال، تنتظر العمليات وتُرسل تلقائيًا عند عودة الشبكة.',
          )}
        </p>

        {openConflicts.length > 0 && (
          <div className="sync-conflicts">
            <h4>{tx('Conflits à trancher (propriétaire)', 'تعارضات تحتاج قرار المالك')}</h4>
            <p>{tx(
              'Par défaut, la version du poste propriétaire de la donnée gagne. « Garder la version locale » n’est possible que pour les données de ce programme.',
              'افتراضيًا تفوز نسخة الجهاز المالك للبيانات. «الاحتفاظ بالنسخة المحلية» ممكن فقط لبيانات هذا البرنامج.',
            )}</p>
            {openConflicts.map((conflict) => (
              <div className="integrity-row" key={conflict.id}>
                <span className="integrity-check"><AlertTriangle size={16} /></span>
                <div>
                  <b>{codeLabel(conflict.type, language)}</b>
                  <small>{codeLabel(conflict.collection, language)} · <span dir="ltr">{conflict.recordId}</span></small>
                  {conflict.details?.code && (
                    <small>{tx('Article', 'المنتج')} {conflict.details.code} — {tx('manquant', 'النقص')} {conflict.details.shortage}</small>
                  )}
                </div>
                <button type="button" className="purchase-secondary"
                  onClick={async () => { resolveConflict(conflict.id, 'keep-owner'); await refresh(); }}>
                  {tx('Garder la version du propriétaire', 'الاحتفاظ بنسخة المالك')}
                </button>
                <button type="button" className="purchase-secondary"
                  onClick={async () => {
                    const result = resolveConflict(conflict.id, 'keep-local');
                    if (!result.ok) {
                      setNotice(tx('Impossible : cette donnée appartient à l’autre poste.',
                        'غير ممكن: هذه البيانات ملك الجهاز الآخر.'));
                    }
                    await refresh();
                  }}>
                  {tx('Garder la version locale', 'الاحتفاظ بالنسخة المحلية')}
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="sync-exchange">
          <h4>{translateKey('sync.exchangeTitle', language, { version: SYNC_PROTOCOL_VERSION })}</h4>
          <div className="sync-status-grid">
            <div><b>{translateKey('sync.pendingImports', language)}</b><span>{importCounts.pending}</span></div>
            <div><b>{translateKey('sync.confirmedImports', language)}</b><span>{importCounts.confirmed}</span></div>
            <div><b>{translateKey('sync.rejectedImports', language)}</b><span>{importCounts.rejected}</span></div>
            <div><b>{translateKey('sync.lastImport', language)}</b><span>{formatAt(lastImportAt)}</span></div>
            <div><b>{translateKey('sync.dataVersion', language)}</b>
              <span>{tx(
                `Protocole v${SYNC_PROTOCOL_VERSION} · curseur de réception ${localStatus.pullCursor ?? 0}`,
                `بروتوكول v${SYNC_PROTOCOL_VERSION} · مؤشر الاستلام ${localStatus.pullCursor ?? 0}`,
              )}</span></div>
            <div><b>{translateKey('sync.resumeState', language)}</b>
              <span>{localStatus.pending > 0
                ? translateKey('sync.resumePending', language, { count: localStatus.pending })
                : translateKey('sync.resumeIdle', language)}</span></div>
          </div>
          {localStatus.lastError && (
            <p className="auth-error" role="alert">
              <AlertTriangle size={15} /> {tx('Dernière erreur', 'آخر خطأ')}: <span dir="ltr">{localStatus.lastError}</span>
              {' · '}{tx('Dernière synchronisation réussie', 'آخر مزامنة ناجحة')}: {formatAt(localStatus.lastSyncAt)}
            </p>
          )}
          {!exchangeLog.length
            ? <p>{translateKey('sync.exchangeEmpty', language)}</p>
            : (
              <div className="purchase-table-scroll">
                <table className="purchase-table">
                  <thead><tr>
                    <th>{tx('Date et heure', 'التاريخ والوقت')}</th>
                    <th>{tx('Sens', 'الاتجاه')}</th>
                    <th>{tx('Type', 'النوع')}</th>
                    <th>{tx('Document', 'المستند')}</th>
                    <th>{tx('Résultat', 'النتيجة')}</th>
                    <th>{tx('Utilisateur / règle', 'المستخدم / القاعدة')}</th>
                  </tr></thead>
                  <tbody>
                    {exchangeLog.slice(0, 50).map((entry) => (
                      <tr key={entry.id || entry.eventId}>
                        <td>{formatAt(entry.at)}</td>
                        <td>{directionLabel(entry.direction)}</td>
                        <td>{typeLabel(entry.type)}
                          {entry.collection && <small>{codeLabel(entry.collection, language)}</small>}</td>
                        <td><b dir="ltr">{entry.sourceNumber || entry.recordId || '—'}</b></td>
                        <td>{resultLabel(entry.result)}</td>
                        <td>{entry.actorUsername || '—'}{entry.policy ? ` · ${entry.policy}` : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
        </div>
        <p className="auth-limit">
          {tx(`Poste distant attendu : ${otherPost(post)}.`, `الجهاز المقابل المتوقع: ${otherPost(post)}.`)}
        </p>
      </section>
    </LanguageBoundary>
  );
}
