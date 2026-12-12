// Explicit translation keys for critical copy (sign-in, backups,
// documented cancellation, alerts). These strings are looked up by key —
// never by matching rendered text — so rewording one language cannot
// silently break the other, and user data is never translated.
// The legacy literal dictionary in LanguageBoundary.jsx still covers
// older module copy and is being retired gradually, module by module.

export const CRITICAL_MESSAGES = {
  'auth.signInTitle': {
    fr: 'Connexion à ce poste',
    ar: 'تسجيل الدخول إلى هذا الجهاز',
  },
  'auth.createOwnerTitle': {
    fr: 'Créer le compte propriétaire',
    ar: 'إنشاء حساب المالك',
  },
  'auth.passwordMismatch': {
    fr: 'Les deux mots de passe ne correspondent pas.',
    ar: 'كلمتا المرور غير متطابقتين.',
  },
  'auth.weakPassword': {
    fr: 'Mot de passe : {min} caractères minimum.',
    ar: 'كلمة المرور: {min} أحرف على الأقل.',
  },
  'auth.invalidCredentials': {
    fr: 'Identifiant ou mot de passe incorrect.',
    ar: 'المعرّف أو كلمة المرور غير صحيحة.',
  },
  'auth.accountDisabled': {
    fr: 'Ce compte est désactivé. Contactez le propriétaire.',
    ar: 'هذا الحساب معطّل. اتصل بالمالك.',
  },
  'auth.accountLocked': {
    fr: 'Compte temporairement verrouillé après trop d’échecs. Réessayez dans {minutes} minute(s).',
    ar: 'الحساب مقفل مؤقتًا بعد محاولات فاشلة كثيرة. أعد المحاولة بعد {minutes} دقيقة.',
  },
  'auth.ownerSaveFailed': {
    fr: 'Échec de sauvegarde du compte propriétaire.',
    ar: 'تعذر حفظ حساب المالك.',
  },
  'backup.passwordTooShort': {
    fr: 'Mot de passe de sauvegarde : {min} caractères minimum.',
    ar: 'كلمة مرور النسخة: {min} أحرف على الأقل.',
  },
  'backup.passwordMismatch': {
    fr: 'Les deux mots de passe ne correspondent pas.',
    ar: 'كلمتا المرور غير متطابقتين.',
  },
  'backup.exported': {
    fr: 'Sauvegarde chiffrée créée : {file}. Copiez-la hors de cet ordinateur et conservez son mot de passe séparément.',
    ar: 'أُنشئت النسخة المشفرة: {file}. انسخها خارج هذا الحاسوب واحفظ كلمة مرورها منفصلة عنها.',
  },
  'backup.exportFailed': {
    fr: 'Échec de la sauvegarde chiffrée : {error}',
    ar: 'تعذّر إنشاء النسخة المشفرة: {error}',
  },
  'backup.legacyPlainWarning': {
    fr: 'Attention : sauvegarde JSON ancienne NON chiffrée. Elle a passé la validation structurelle, mais son contenu était lisible par quiconque possède le fichier.',
    ar: 'تنبيه: نسخة JSON قديمة غير مشفرة. اجتازت التحقق البنيوي، لكن محتواها كان مقروءًا لأي شخص يملك الملف.',
  },
  'backup.recognized': {
    fr: 'Fichier reconnu. Rien n’a encore été remplacé : confirmez après vérification.',
    ar: 'تم التعرف على الملف. لم يُستبدل شيء بعد: أكّد بعد التحقق.',
  },
  'backup.invalidStructure': {
    fr: 'Fichier refusé : structure de données incompatible. Les données actuelles sont intactes.',
    ar: 'رُفض الملف: بنية بيانات غير متوافقة. البيانات الحالية سليمة لم تُمس.',
  },
  'backup.unreadable': {
    fr: 'Fichier refusé ou illisible : {error}. Les données actuelles sont intactes.',
    ar: 'رُفض الملف أو تعذّرت قراءته: {error}. البيانات الحالية سليمة لم تُمس.',
  },
  'cancel.reasonLabel': {
    fr: 'Motif de l’annulation (obligatoire, conservé dans l’historique)',
    ar: 'سبب الإلغاء (إلزامي، يُحفظ في السجل)',
  },
  'cancel.reasonPlaceholder': {
    fr: 'Ex. erreur de saisie constatée avec le client…',
    ar: 'مثال: خطأ إدخال تم التأكد منه مع الزبون…',
  },
  'cancel.keepRecordNote': {
    fr: 'Le document restera visible, marqué annulé, avec ce motif.',
    ar: 'سيبقى المستند ظاهرًا موسومًا ملغى مع هذا السبب.',
  },
  'common.cancel': { fr: 'Annuler', ar: 'إلغاء' },
  'common.close': { fr: 'Fermer', ar: 'إغلاق' },
  'alert.permissionDeniedTitle': {
    fr: 'Permission insuffisante',
    ar: 'صلاحية غير كافية',
  },
  'alert.permissionDenied': {
    fr: 'Action refusée : votre rôle ne permet pas cette écriture. Rien n’a été enregistré.',
    ar: 'تم رفض العملية: دورك الحالي لا يسمح بهذه الكتابة. لم يُحفظ شيء.',
  },
  'alert.corruptDataTitle': {
    fr: 'Alerte : données locales corrompues',
    ar: 'تنبيه: بيانات محلية تالفة',
  },
  'alert.corruptData': {
    fr: 'Valeurs invalides détectées dans : {keys}. Rien n’a été supprimé : une copie est conservée sous une clé .corrupt et les modules concernés démarrent à vide. Restaurez une sauvegarde saine avant toute nouvelle saisie.',
    ar: 'تم العثور على قيم غير صالحة في: {keys}. لم يُحذف شيء: حُفظت نسخة للفحص تحت مفتاح ينتهي بـ .corrupt، وتعمل الوحدات المتأثرة بقيم فارغة مؤقتًا. استعد نسخة احتياطية سليمة أو راجع النسخة المحفوظة قبل إدخال بيانات جديدة.',
  },
  'sync.exchangeTitle': {
    fr: 'Journal des échanges (protocole v{version})',
    ar: 'سجل التبادل (بروتوكول v{version})',
  },
  'sync.exchangeEmpty': {
    fr: 'Aucun échange enregistré sur ce poste pour le moment.',
    ar: 'لا تبادل مسجل على هذا الجهاز بعد.',
  },
  'sync.pendingImports': { fr: 'Imports en attente', ar: 'استيرادات معلّقة' },
  'sync.confirmedImports': { fr: 'Imports confirmés', ar: 'استيرادات مؤكدة' },
  'sync.rejectedImports': { fr: 'Imports rejetés', ar: 'استيرادات مرفوضة' },
  'sync.lastImport': { fr: 'Dernier import reçu', ar: 'آخر استيراد مستلم' },
  'sync.dataVersion': { fr: 'Version des données échangées', ar: 'إصدار البيانات المتبادلة' },
  'sync.resumeState': { fr: 'Reprise après erreur', ar: 'الاستئناف بعد الخطأ' },
  'sync.resumePending': {
    fr: '{count} opération(s) en attente : elles repartiront automatiquement au retour du réseau, sans doublon.',
    ar: '{count} عملية في الانتظار: ستُرسل تلقائيًا عند عودة الشبكة دون تكرار.',
  },
  'sync.resumeIdle': {
    fr: 'Aucune opération en attente de reprise.',
    ar: 'لا عملية تنتظر الاستئناف.',
  },
  'sync.never': { fr: 'Jamais', ar: 'أبدًا' },
  'sync.direction.salesToAdmin': { fr: 'Ventes → Administration', ar: 'المبيعات ← الإدارة' },
  'sync.direction.adminConfirmation': { fr: 'Confirmation Administration', ar: 'تأكيد الإدارة' },
  'sync.type.stockSale': { fr: 'Vente (stock à confirmer)', ar: 'بيع (مخزون بانتظار التأكيد)' },
  'sync.type.stockReturn': { fr: 'Retour client (stock à confirmer)', ar: 'إرجاع زبون (مخزون بانتظار التأكيد)' },
  'sync.type.exchangeReport': { fr: 'Rapport de commande/facture', ar: 'تقرير طلبية/فاتورة' },
  'sync.type.recordUpsert': { fr: 'Enregistrement mis à jour', ar: 'سجل محدّث' },
  'sync.type.recordDelete': { fr: 'Enregistrement supprimé', ar: 'سجل محذوف' },
  'sync.result.pendingImport': { fr: 'En attente de confirmation', ar: 'بانتظار التأكيد' },
  'sync.result.confirmed': { fr: 'Confirmé', ar: 'مؤكد' },
  'sync.result.rejected': { fr: 'Rejeté', ar: 'مرفوض' },
  'sync.result.duplicateConfirmed': { fr: 'Doublon déjà confirmé', ar: 'مكرر مؤكد سابقًا' },
  'backup.logTitle': { fr: 'Journal sauvegarde / restauration', ar: 'سجل النسخ والاستعادة' },
  'backup.logEmpty': { fr: 'Aucune opération enregistrée.', ar: 'لا عمليات مسجلة بعد.' },
  'backup.logOperation': { fr: 'Opération', ar: 'العملية' },
  'backup.logFile': { fr: 'Fichier', ar: 'الملف' },
  'backup.logTime': { fr: 'Date et heure', ar: 'التاريخ والوقت' },
  'backup.logActor': { fr: 'Utilisateur', ar: 'المستخدم' },
  'backup.logResult': { fr: 'Résultat / vérification', ar: 'النتيجة / التحقق' },
  'backup.logProgram': { fr: 'Programme', ar: 'البرنامج' },
  'backup.op.exported': { fr: 'Sauvegarde exportée', ar: 'تصدير نسخة' },
  'backup.op.restored': { fr: 'Sauvegarde restaurée', ar: 'استعادة نسخة' },
  'backup.op.exportFailed': { fr: 'Échec d’export', ar: 'فشل التصدير' },
  'backup.op.restoreFailed': { fr: 'Échec de restauration', ar: 'فشل الاستعادة' },
  'backup.op.restoreRejected': { fr: 'Fichier refusé à la vérification', ar: 'ملف مرفوض عند التحقق' },
  'backup.result.successEncrypted': { fr: 'Réussie · chiffrée AES-256-GCM', ar: 'ناجحة · مشفرة AES-256-GCM' },
  'backup.result.successDevice': { fr: 'Réussie · copie automatique de l’appareil', ar: 'ناجحة · نسخة تلقائية من الجهاز' },
  'backup.result.successLegacyPlain': { fr: 'Réussie · ancienne copie JSON non chiffrée', ar: 'ناجحة · نسخة JSON قديمة غير مشفرة' },
  'backup.result.success': { fr: 'Réussie', ar: 'ناجحة' },
  'backup.result.failed': { fr: 'Échouée · données actuelles intactes', ar: 'فاشلة · البيانات الحالية سليمة' },
  'backup.result.unknown': { fr: 'Non renseigné', ar: 'غير مسجل' },
  'demo.banner': {
    fr: 'Articles DEMO d’exemple, en lecture seule : ils ne sont ni enregistrés ni utilisables dans les achats. Créez un article réel pour les faire disparaître.',
    ar: 'منتجات DEMO تجريبية للعرض فقط: لا تُحفظ ولا تُستعمل في المشتريات. أنشئ منتجًا حقيقيًا لتختفي.',
  },
  'demo.badge': { fr: 'DEMO', ar: 'تجريبي' },
};

/**
 * Look up a critical message by key. Unknown keys return the key itself
 * (visible in QA, never a silent blank); {param} placeholders are filled
 * from `params`, and user-supplied values are inserted verbatim.
 */
export function translateKey(key, language = 'ar', params = {}) {
  const entry = CRITICAL_MESSAGES[key];
  if (!entry) return key;
  const template = entry[language] || entry.fr || key;
  return template.replace(/\{(\w+)\}/g, (match, name) => (
    params[name] === undefined ? match : String(params[name])
  ));
}

/** True when every critical key has both French and Arabic copy. */
export function criticalMessagesComplete() {
  return Object.values(CRITICAL_MESSAGES).every(
    (entry) => Boolean(entry.fr?.trim()) && Boolean(entry.ar?.trim()),
  );
}
