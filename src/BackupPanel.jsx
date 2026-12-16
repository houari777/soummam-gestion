import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle, Archive, Download, HardDriveDownload, KeyRound,
  ShieldCheck, Upload,
} from 'lucide-react';
import { getScopedStorage, readData as read, recordAudit, writeData } from './lib/data.js';
import { BACKUP_LOG_KEY } from './lib/admin.js';
import { newId } from './lib/phase5.js';
import { getPostConfig } from './lib/post.js';
import { AUDIT_KEY } from './lib/access.js';
import { buildAuditEntry } from './lib/phase3.js';
import { todayAlgiers } from './lib/phase5.js';
import { translateKey } from './lib/i18n.js';
import {
  AUDIT_ACTIVE_LIMIT, AUDIT_ARCHIVE_KEY, BACKUP_EXTENSION,
  MIN_BACKUP_PASSWORD_LENGTH, appendAuditWithArchive, applyRestoreToStorage,
  buildBackupPayload, decryptBackupEnvelope, encryptBackupPayload, filterBackupData,
  inspectBackupText, snapshotStorage, validateBackupData,
} from './lib/phase4.js';

// Owner-only backup centre (Phase 4).
//
// Manual export is always password-encrypted (AES-256-GCM, PBKDF2) in the
// renderer; the password is held only in this form's state, never stored.
// The Electron main process only shows file dialogs, writes/reads the
// chosen file, protects the pre-restore safety snapshot and the automatic
// daily backups with safeStorage when available, and refuses every one of
// those operations unless the signed-in session is the owner.
//
// Restore order is deliberate: pick -> classify/validate (and decrypt for
// encrypted files) -> explicit confirmation -> safety snapshot of the
// current data written to disk -> only then replace local data. A wrong
// password, a tampered file or a foreign file never touches current data.
// Legacy plain JSON backups remain restorable with a loud warning.
export default function BackupPanel({ language = 'ar', actor, requestedAction }) {
  const ar = language === 'ar';
  const tx = (fr, arText) => (ar ? arText : fr);
  const desktop = typeof window !== 'undefined' ? window.soummamDesktop : null;
  const [status, setStatus] = useState(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [exportForm, setExportForm] = useState({ password: '', confirm: '' });
  const [pendingRestore, setPendingRestore] = useState(null);
  const [restorePassword, setRestorePassword] = useState('');
  const exportPasswordRef = useRef(null);
  const restorePasswordRef = useRef(null);
  const archiveCount = read(AUDIT_ARCHIVE_KEY, []).length;
  const [backupLog, setBackupLog] = useState(() => read(BACKUP_LOG_KEY, []));
  // Journal entries carry metadata only (operation, file name, time,
  // actor, result/verification, program) — never a password, never any
  // backup content. Callers pass whitelisted fields only.
  const appendBackupLog = (entry) => { const next=[{id:newId('backup-log-'),at:new Date().toISOString(),actorUsername:actor?.username,program:getPostConfig().productName,...entry},...read(BACKUP_LOG_KEY,[])].slice(0,500); if(writeData(BACKUP_LOG_KEY,next)) setBackupLog(next); };
  const auditCount = read(AUDIT_KEY, []).length;

  const refreshStatus = useCallback(async () => {
    try {
      setStatus(await desktop?.backup?.status?.());
    } catch {
      setStatus(null);
    }
  }, [desktop]);

  useEffect(() => { refreshStatus(); }, [refreshStatus]);

  // File-menu entries land here: focus the matching section.
  useEffect(() => {
    if (!requestedAction?.action) return;
    if (requestedAction.action === 'export') exportPasswordRef.current?.focus();
    if (requestedAction.action === 'restore') restorePasswordRef.current?.focus();
  }, [requestedAction]);

  const fail = (message) => { setError(message); setNotice(''); };
  const done = (message) => { setNotice(message); setError(''); };

  const exportEncrypted = async (event) => {
    event.preventDefault();
    if (!desktop?.backup) return;
    if (exportForm.password.length < MIN_BACKUP_PASSWORD_LENGTH) {
      fail(translateKey('backup.passwordTooShort', language, { min: MIN_BACKUP_PASSWORD_LENGTH }));
      return;
    }
    if (exportForm.password !== exportForm.confirm) {
      fail(translateKey('backup.passwordMismatch', language));
      return;
    }
    setBusy(true);
    try {
      const { data, excluded } = filterBackupData(snapshotStorage(getScopedStorage()));
      const payload = await buildBackupPayload(data, { application: getPostConfig().productName });
      const envelope = await encryptBackupPayload(payload, exportForm.password);
      const result = await desktop.backup.saveExport({
        fileName: `Soummam-Gestion-backup-${todayAlgiers()}.${BACKUP_EXTENSION}`,
        contents: JSON.stringify(envelope, null, 2),
      });
      if (result?.canceled) return;
      if (!result?.ok) throw new Error(result?.error || 'save-failed');
      appendBackupLog({action:'exported',fileName:result.fileName,encrypted:true,result:'success',verification:'encrypted-envelope',formatVersion:envelope.version});
      recordAudit({
        action: 'backup.exported', entity: 'backup',
        details: {
          fileName: result.fileName, encrypted: true, formatVersion: envelope.version,
          excludedKeys: excluded.map((e) => e.key).join(','),
        },
      });
      setExportForm({ password: '', confirm: '' });
      done(translateKey('backup.exported', language, { file: result.fileName }));
    } catch (caught) {
      appendBackupLog({action:'export-failed',result:'failed',errorCode:caught.code||'export-failed'});
      fail(translateKey('backup.exportFailed', language, { error: caught.message }));
    } finally {
      setBusy(false);
    }
  };

  const pickRestore = async () => {
    if (!desktop?.backup) return;
    setBusy(true);
    setPendingRestore(null);
    setRestorePassword('');
    try {
      const result = await desktop.backup.pickRestore();
      if (result?.canceled) return;
      if (!result?.ok) throw new Error(result?.error || 'pick-failed');
      const inspected = await inspectBackupText(result.contents);
      setPendingRestore({ ...inspected, fileName: result.fileName, deviceUnwrapped: Boolean(result.deviceUnwrapped) });
      setError('');
      setNotice(translateKey(inspected.kind === 'plain' ? 'backup.legacyPlainWarning' : 'backup.recognized', language));
    } catch (caught) {
      appendBackupLog({action:'restore-rejected',result:'failed',verification:'structure-check',errorCode:caught.code||'unreadable-file'});
      fail(caught.code === 'invalid-backup-data'
        ? translateKey('backup.invalidStructure', language)
        : translateKey('backup.unreadable', language, { error: caught.message }));
    } finally {
      setBusy(false);
    }
  };

  const confirmRestore = async () => {
    if (!desktop?.backup || !pendingRestore) return;
    setBusy(true);
    try {
      let payload;
      let validation;
      if (pendingRestore.kind === 'encrypted') {
        ({ payload, validation } = await decryptBackupEnvelope(pendingRestore.envelope, restorePassword));
      } else {
        payload = pendingRestore.payload;
        validation = pendingRestore.validation;
      }
      // A backup from the other split program (or the old unified app with
      // a mismatched identity) must not replace this program's database.
      // Legacy unified backups ('Soummam Gestion') stay restorable: their
      // keys migrate into this post's namespace.
      const backupApp = payload.application || pendingRestore.envelope?.application;
      const knownApps = ['Soummam Achats & Stock', 'Soummam Ventes & Distribution', 'SOUMMAM GESTION — ADMINISTRATION & STOCK', 'SOUMMAM GESTION — SALES & DISTRIBUTION'];
      const legacyNames = {'Soummam Achats & Stock':'SOUMMAM GESTION — ADMINISTRATION & STOCK','Soummam Ventes & Distribution':'SOUMMAM GESTION — SALES & DISTRIBUTION'};
      const normalizedBackupApp = legacyNames[backupApp] || backupApp;
      if (knownApps.includes(backupApp) && normalizedBackupApp !== getPostConfig().productName) {
        throw new Error(tx(
          `Sauvegarde de ${backupApp} : restaurez-la dans ce programme-là, pas ici.`,
          `نسخة من ${backupApp}: استعدها في ذلك البرنامج، لا هنا.`,
        ));
      }
      // Safety snapshot of the CURRENT data first, protected on disk by the
      // main process (safeStorage when available). No safety file, no wipe.
      const { data: currentData } = filterBackupData(snapshotStorage(getScopedStorage()));
      const safetyPayload = await buildBackupPayload(currentData, {
        application: getPostConfig().productName,
      });
      const safety = await desktop.backup.writeSafety({
        contents: JSON.stringify(safetyPayload),
      });
      if (!safety?.ok) throw new Error(safety?.error || 'safety-backup-failed');

      // Record the restore inside the restored audit log, attributed to
      // the owner performing it, archive-aware like every audit append.
      const restoredData = { ...payload.data };
      let restoredAudit = [];
      let restoredArchive = [];
      try { restoredAudit = JSON.parse(restoredData[AUDIT_KEY] || '[]'); } catch { restoredAudit = []; }
      try { restoredArchive = JSON.parse(restoredData[AUDIT_ARCHIVE_KEY] || '[]'); } catch { restoredArchive = []; }
      const entry = buildAuditEntry({
        actor,
        action: 'backup.restored',
        entity: 'backup',
        details: {
          fileName: pendingRestore.fileName,
          encrypted: pendingRestore.kind === 'encrypted',
          legacyPlain: pendingRestore.kind === 'plain',
          deviceBackup: pendingRestore.deviceUnwrapped,
          safetyFileName: safety.fileName,
          safetyProtection: safety.protection,
          warnings: validation.warnings.slice(0, 10).join(','),
        },
      });
      const archived = appendAuditWithArchive(
        Array.isArray(restoredAudit) ? restoredAudit : [],
        entry,
        Array.isArray(restoredArchive) ? restoredArchive : [],
      );
      let restoredBackupLog=[]; try{restoredBackupLog=JSON.parse(restoredData[BACKUP_LOG_KEY]||'[]')}catch{restoredBackupLog=[]}
      restoredData[BACKUP_LOG_KEY]=JSON.stringify([{id:newId('backup-log-'),at:new Date().toISOString(),action:'restored',fileName:pendingRestore.fileName,actorUsername:actor?.username,program:getPostConfig().productName,result:'success',encrypted:pendingRestore.kind==='encrypted',legacyPlain:pendingRestore.kind==='plain'&&!pendingRestore.deviceUnwrapped,deviceBackup:Boolean(pendingRestore.deviceUnwrapped),safetyFileName:safety.fileName,verification:'validated-before-restore',warningsCount:validation.warnings.length},...(Array.isArray(restoredBackupLog)?restoredBackupLog:[])].slice(0,500));
      restoredData[AUDIT_KEY] = JSON.stringify(archived.entries);
      if (archived.archived > 0) restoredData[AUDIT_ARCHIVE_KEY] = JSON.stringify(archived.archive);

      applyRestoreToStorage(getScopedStorage(), restoredData);
      setPendingRestore(null);
      setRestorePassword('');
      done(tx(
        `Restauration terminée. Copie de sécurité de l’état précédent : ${safety.fileName}. Rechargement… reconnectez-vous avec un compte de la sauvegarde restaurée.`,
        `اكتملت الاستعادة. نسخة أمان الحالة السابقة: ${safety.fileName}. جارٍ إعادة التحميل… سجّل الدخول بحساب من النسخة المستعادة.`,
      ));
      window.setTimeout(() => window.location.reload(), 1200);
    } catch (caught) {
      appendBackupLog({action:'restore-failed',fileName:pendingRestore.fileName,result:'failed',encrypted:pendingRestore.kind==='encrypted',errorCode:caught.code||'restore-refused'});
      fail(caught.code === 'wrong-password-or-tampered'
        ? tx(
          'Mot de passe incorrect ou fichier modifié. Les données actuelles sont intactes.',
          'كلمة المرور خاطئة أو الملف معدّل. البيانات الحالية سليمة لم تُمس.',
        )
        : tx(
          `Restauration refusée : ${caught.message}. Les données actuelles sont intactes.`,
          `رُفضت الاستعادة: ${caught.message}. البيانات الحالية سليمة لم تُمس.`,
        ));
    } finally {
      setBusy(false);
    }
  };

  const autoProtection = status?.automaticProtection;

  if (actor?.role !== 'owner') {
    return (
      <div className="billing-wrap backup-wrap">
        <p>{tx('Sauvegardes réservées au propriétaire.', 'النسخ الاحتياطية مخصصة للمالك فقط.')}</p>
      </div>
    );
  }

  // Whitelisted metadata only: unknown fields of a journal entry (old or
  // foreign) are never rendered, so no password or backup content can
  // leak through this table.
  const operationLabel = (action) => ({
    exported: translateKey('backup.op.exported', language),
    restored: translateKey('backup.op.restored', language),
    'export-failed': translateKey('backup.op.exportFailed', language),
    'restore-failed': translateKey('backup.op.restoreFailed', language),
    'restore-rejected': translateKey('backup.op.restoreRejected', language),
  }[action] || action || '—');
  const resultLabel = (entry) => {
    if (entry.result === 'failed' || String(entry.action || '').endsWith('failed') || entry.action === 'restore-rejected') {
      return translateKey('backup.result.failed', language)
        + (entry.errorCode ? ` · ${entry.errorCode}` : '');
    }
    if (entry.encrypted) return translateKey('backup.result.successEncrypted', language);
    if (entry.deviceBackup) return translateKey('backup.result.successDevice', language);
    if (entry.legacyPlain) return translateKey('backup.result.successLegacyPlain', language);
    if (entry.result === 'success' || entry.action === 'exported' || entry.action === 'restored') {
      return translateKey('backup.result.success', language);
    }
    return translateKey('backup.result.unknown', language);
  };
  return (
    <div className="billing-wrap backup-wrap">
      <div className="billing-notice">
        <ShieldCheck size={16} />
        <span>{tx(
          'Sauvegardes réservées au propriétaire. L’export manuel est toujours chiffré par mot de passe (AES-256-GCM) ; copiez le fichier hors de cet ordinateur, gardez le mot de passe séparément, et testez une restauration de temps en temps. Sans le mot de passe, la sauvegarde chiffrée est irrécupérable.',
          'النسخ الاحتياطية للمالك فقط. التصدير اليدوي مشفر دائمًا بكلمة مرور (AES-256-GCM)؛ انسخ الملف خارج هذا الحاسوب، واحفظ كلمة المرور منفصلة عنه، وجرّب الاستعادة من وقت لآخر. بلا كلمة المرور لا يمكن استرجاع النسخة المشفرة أبدًا.',
        )}</span>
      </div>
      {!desktop?.backup && (
        <div className="data-corrupt-alert" role="alert">
          <AlertTriangle size={18} />
          <div><b>{tx('Application de bureau requise', 'يلزم تطبيق سطح المكتب')}</b>
            <span>{tx(
              'La sauvegarde et la restauration de fichiers sont disponibles dans l’application Windows, pas dans l’aperçu navigateur.',
              'حفظ النسخ واستعادتها من ملفات متاحان في تطبيق Windows، لا في معاينة المتصفح.',
            )}</span></div>
        </div>
      )}
      {notice && <p className="backup-notice" role="status">{notice}</p>}
      {error && <p className="auth-error" role="alert">{error}</p>}

      <section className="purchase-panel">
        <div className="purchase-list-head">
          <h3><Download size={17} /> {tx('Sauvegarde manuelle chiffrée', 'نسخة يدوية مشفرة')}</h3>
        </div>
        <form className="admin-form backup-form" onSubmit={exportEncrypted}>
          <label>{tx('Mot de passe de la sauvegarde', 'كلمة مرور النسخة')}
            <input
              ref={exportPasswordRef}
              type="password"
              autoComplete="new-password"
              value={exportForm.password}
              onChange={(e) => setExportForm({ ...exportForm, password: e.target.value })}
              placeholder={tx(`${MIN_BACKUP_PASSWORD_LENGTH} caractères minimum`, `${MIN_BACKUP_PASSWORD_LENGTH} أحرف على الأقل`)}
            />
          </label>
          <label>{tx('Confirmer le mot de passe', 'تأكيد كلمة المرور')}
            <input
              type="password"
              autoComplete="new-password"
              value={exportForm.confirm}
              onChange={(e) => setExportForm({ ...exportForm, confirm: e.target.value })}
            />
          </label>
          <button className="purchase-primary" disabled={busy || !desktop?.backup}>
            <KeyRound size={15} /> {tx('Exporter la sauvegarde chiffrée', 'تصدير النسخة المشفرة')}
          </button>
        </form>
        <p className="billing-help">{tx(
          `Extension .${BACKUP_EXTENSION} — le mot de passe n’est ni enregistré ni affiché. Perdu, il ne peut pas être retrouvé par l’application.`,
          `الامتداد .${BACKUP_EXTENSION} — كلمة المرور لا تُحفظ ولا تُعرض. إن فُقدت لا يستطيع التطبيق استرجاعها.`,
        )}</p>
      </section>

      <section className="purchase-panel">
        <div className="purchase-list-head">
          <h3><Upload size={17} /> {tx('Restaurer une sauvegarde', 'استعادة نسخة احتياطية')}</h3>
        </div>
        <p className="billing-help">{tx(
          'Le fichier est validé (et déchiffré) avant tout remplacement, puis une copie de sécurité de l’état actuel est écrite sur le disque. Un fichier étranger, abîmé ou modifié est refusé sans toucher aux données actuelles. Les anciennes sauvegardes JSON non chiffrées restent acceptées avec avertissement.',
          'يُتحقق من الملف (ويُفك تشفيره) قبل أي استبدال، ثم تُكتب نسخة أمان من الحالة الحالية على القرص. الملف الغريب أو التالف أو المعدّل يُرفض دون مساس بالبيانات الحالية. النسخ القديمة JSON غير المشفرة تبقى مقبولة مع تحذير.',
        )}</p>
        <div className="backup-actions">
          <button className="secondary-btn" disabled={busy || !desktop?.backup} onClick={pickRestore}>
            <Upload size={15} /> {tx('Choisir le fichier de sauvegarde…', 'اختر ملف النسخة…')}
          </button>
        </div>
        {pendingRestore && (
          <div className="backup-pending">
            <p>
              <b dir="ltr">{pendingRestore.fileName}</b>
              {pendingRestore.createdAt && (
                <small> — {new Date(pendingRestore.createdAt).toLocaleString(ar ? 'ar-DZ' : 'fr-FR')}</small>
              )}
              <small>{pendingRestore.kind === 'encrypted'
                ? tx(' · sauvegarde chiffrée par mot de passe', ' · نسخة مشفرة بكلمة مرور')
                : pendingRestore.deviceUnwrapped
                  ? tx(' · sauvegarde automatique de cet appareil', ' · نسخة تلقائية من هذا الجهاز')
                  : tx(' · ancienne sauvegarde JSON NON chiffrée', ' · نسخة JSON قديمة غير مشفرة')}</small>
            </p>
            {pendingRestore.validation?.warnings?.includes('no-users') && (
              <p className="auth-error" role="alert">{tx(
                'Cette sauvegarde ne contient aucun compte : après restauration, la création du propriétaire prendra en charge ces données.',
                'هذه النسخة لا تحتوي أي حساب: بعد الاستعادة سيتولى إنشاء المالك هذه البيانات.',
              )}</p>
            )}
            {pendingRestore.kind === 'encrypted' && (
              <label className="cancel-reason-label">{tx('Mot de passe de la sauvegarde', 'كلمة مرور النسخة')}
                <input
                  ref={restorePasswordRef}
                  type="password"
                  autoComplete="off"
                  value={restorePassword}
                  onChange={(e) => setRestorePassword(e.target.value)}
                />
              </label>
            )}
            <div className="backup-actions">
              <button className="secondary-btn" disabled={busy} onClick={() => { setPendingRestore(null); setRestorePassword(''); }}>
                {tx('Annuler', 'إلغاء')}
              </button>
              <button
                className="mizan-btn-danger"
                disabled={busy || (pendingRestore.kind === 'encrypted' && !restorePassword)}
                onClick={confirmRestore}
              >
                {tx('Remplacer les données par cette sauvegarde', 'استبدال البيانات بهذه النسخة')}
              </button>
            </div>
          </div>
        )}
      </section>

      <section className="purchase-panel">
        <div className="purchase-list-head">
          <h3><Archive size={17} /> {tx('Sauvegardes automatiques et journal', 'النسخ التلقائية والسجل')}</h3>
        </div>
        <p className="billing-help">
          {autoProtection === 'safeStorage'
            ? tx(
              'Sauvegarde automatique quotidienne protégée par le coffre du système (DPAPI sous Windows) : le fichier copié seul est illisible, mais elle ne protège pas contre une personne connectée au même compte Windows, et elle ne se restaure que sur cet appareil/compte. Les 30 dernières sont conservées.',
              'النسخة التلقائية اليومية محمية بخزنة النظام (DPAPI على Windows): الملف المنسوخ وحده غير مقروء، لكنها لا تحمي ممن سجّل دخوله بحساب Windows نفسه، ولا تُستعاد إلا على هذا الجهاز/الحساب. تُحفظ آخر 30 نسخة.',
            )
            : autoProtection === 'plain'
              ? tx(
                'Attention : le coffre du système n’est pas disponible sur cet appareil, les sauvegardes automatiques quotidiennes restent donc en JSON lisible (permissions de fichier restreintes). Exportez régulièrement une sauvegarde manuelle chiffrée hors de cet ordinateur.',
                'تنبيه: خزنة النظام غير متاحة على هذا الجهاز، فالنسخ التلقائية اليومية تبقى JSON مقروءًا (بصلاحيات ملف مقيدة). صدّر بانتظام نسخة يدوية مشفرة خارج هذا الحاسوب.',
              )
              : tx(
                'État de protection des sauvegardes automatiques inconnu dans cet aperçu.',
                'حالة حماية النسخ التلقائية غير معروفة في هذه المعاينة.',
              )}
        </p>
        <p className="billing-help">
          <HardDriveDownload size={14} /> {tx(
            `Journal d’audit : ${auditCount} entrées actives (limite ${AUDIT_ACTIVE_LIMIT}), ${archiveCount} archivées. L’archive est incluse dans chaque sauvegarde ; exportez-la ou purgez-la explicitement depuis le journal d’audit.`,
            `سجل التدقيق: ${auditCount} قيدًا نشطًا (الحد ${AUDIT_ACTIVE_LIMIT}) و${archiveCount} مؤرشفًا. الأرشيف مشمول في كل نسخة احتياطية؛ صدّره أو امسحه صراحة من سجل التدقيق.`,
          )}
        </p>
        <h4>{translateKey('backup.logTitle', language)}</h4>
        {!backupLog.length
          ? <p>{translateKey('backup.logEmpty', language)}</p>
          : (
            <div className="purchase-table-scroll">
              <table className="purchase-table">
                <thead><tr>
                  <th>{translateKey('backup.logOperation', language)}</th>
                  <th>{translateKey('backup.logFile', language)}</th>
                  <th>{translateKey('backup.logTime', language)}</th>
                  <th>{translateKey('backup.logActor', language)}</th>
                  <th>{translateKey('backup.logResult', language)}</th>
                  <th>{translateKey('backup.logProgram', language)}</th>
                </tr></thead>
                <tbody>
                  {backupLog.slice(0, 100).map((entry) => (
                    <tr key={entry.id}>
                      <td>{operationLabel(entry.action)}</td>
                      <td><b dir="ltr">{entry.fileName || '—'}</b>
                        {entry.safetyFileName && <small dir="ltr">{entry.safetyFileName}</small>}</td>
                      <td>{entry.at ? new Date(entry.at).toLocaleString(ar ? 'ar-DZ' : 'fr-FR') : '—'}</td>
                      <td>{entry.actorUsername || '—'}</td>
                      <td>{resultLabel(entry)}
                        {entry.warningsCount > 0 && (
                          <small>{tx(`${entry.warningsCount} avertissement(s) de validation`, `${entry.warningsCount} تحذير تحقق`)}</small>
                        )}</td>
                      <td>{entry.program || translateKey('backup.result.unknown', language)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </section>
    </div>
  );
}
