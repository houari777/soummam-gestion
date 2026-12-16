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

// Stored machine codes (statuses, kinds, conflicts, audit actions, error
// codes) must never reach the screen raw: every display site goes through
// codeLabel(), which falls back to a readable form of the code itself.
export const CODE_LABELS = {
  draft: { fr: 'Brouillon', ar: 'مسودة' },
  'on-tour': { fr: 'En tournée', ar: 'في الجولة' },
  settled: { fr: 'Tournée réglée', ar: 'جولة مسوّاة' },
  open: { fr: 'Ouverte', ar: 'مفتوحة' },
  closed: { fr: 'Fermée', ar: 'مغلقة' },
  pending: { fr: 'En attente', ar: 'معلّق' },
  confirmed: { fr: 'Confirmé', ar: 'مؤكد' },
  rejected: { fr: 'Rejeté', ar: 'مرفوض' },
  unknown: { fr: 'Inconnu', ar: 'غير معروف' },
  matched: { fr: 'Produit reconnu', ar: 'منتج معروف' },
  unpriced: { fr: 'Sans prix approuvé', ar: 'بلا سعر معتمد' },
  analyzed: { fr: 'Analysé', ar: 'تم تحليله' },
  analysed: { fr: 'Analysé', ar: 'تم تحليله' },
  'order-created': { fr: 'Commande créée', ar: 'أُنشئت الطلبية' },
  'stock.sale': { fr: 'Vente à confirmer', ar: 'بيع بانتظار التأكيد' },
  'stock.return': { fr: 'Retour à confirmer', ar: 'إرجاع بانتظار التأكيد' },
  'concurrent-edit': { fr: 'Modification simultanée', ar: 'تعديل متزامن' },
  'mirror-edited': { fr: 'Copie modifiée localement', ar: 'نسخة معدّلة محليًا' },
  'ownership-violation': { fr: 'Donnée d’un autre poste', ar: 'بيانات جهاز آخر' },
  'product-image-blocked': { fr: 'Image produit bloquée', ar: 'صورة منتج محجوبة' },
  'record.delete': { fr: 'Suppression d’enregistrement', ar: 'حذف سجل' },
  'record.upsert': { fr: 'Enregistrement mis à jour', ar: 'سجل محدّث' },
  // French stored statuses/reasons shown outside the language boundary
  'Réceptionnée': { fr: 'Réceptionnée', ar: 'مستلمة' },
  'Brouillon': { fr: 'Brouillon', ar: 'مسودة' },
  'Contrôlée': { fr: 'Contrôlée', ar: 'مراقبة' },
  'À corriger': { fr: 'À corriger', ar: 'تحتاج تصحيحًا' },
  'Annulée': { fr: 'Annulée', ar: 'ملغاة' },
  'Annulé': { fr: 'Annulé', ar: 'ملغى' },
  'À livrer': { fr: 'À livrer', ar: 'بانتظار التسليم' },
  'Livré': { fr: 'Livré', ar: 'تم التسليم' },
  'Partiel': { fr: 'Partiel', ar: 'تسليم جزئي' },
  'Échec': { fr: 'Échec', ar: 'تعذر التسليم' },
  'Produit endommagé': { fr: 'Produit endommagé', ar: 'منتج تالف' },
  'Produit périmé': { fr: 'Produit périmé', ar: 'منتج منتهي الصلاحية' },
  'Erreur de commande': { fr: 'Erreur de commande', ar: 'خطأ في الطلبية' },
  'Quantité excédentaire': { fr: 'Quantité excédentaire', ar: 'كمية زائدة' },
  'Autre': { fr: 'Autre', ar: 'أخرى' },
  'Espèces': { fr: 'Espèces', ar: 'نقدًا' },
  'Chèque': { fr: 'Chèque', ar: 'شيك' },
  'Virement': { fr: 'Virement', ar: 'تحويل' },
  'CCP': { fr: 'CCP', ar: 'حساب بريدي CCP' },
  // error codes returned by the business layer
  'account-disabled': { fr: 'Compte désactivé', ar: 'الحساب معطّل' },
  'account-locked': { fr: 'Compte verrouillé', ar: 'الحساب مقفل' },
  'desktop-required': { fr: 'Application de bureau requise', ar: 'يلزم تطبيق سطح المكتب' },
  'inactive-product': { fr: 'Produit inactif', ar: 'منتج غير نشط' },
  'invalid-credentials': { fr: 'Identifiant ou mot de passe incorrect', ar: 'المعرّف أو كلمة المرور غير صحيحة' },
  'invalid-damage': { fr: 'Saisie d’avarie invalide', ar: 'إدخال التالف غير صالح' },
  'invalid-opening': { fr: 'Fond d’ouverture invalide', ar: 'رصيد الفتح غير صالح' },
  'invalid-order': { fr: 'Commande invalide', ar: 'طلبية غير صالحة' },
  'invalid-price': { fr: 'Prix invalide', ar: 'سعر غير صالح' },
  'invalid-product-image': { fr: 'Image produit invalide', ar: 'صورة المنتج غير صالحة' },
  'invalid-quantity': { fr: 'Quantité invalide', ar: 'كمية غير صالحة' },
  'invalid-rejection': { fr: 'Rejet invalide (motif requis)', ar: 'رفض غير صالح (السبب إلزامي)' },
  'invalid-transfer': { fr: 'Transfert invalide', ar: 'تحويل غير صالح' },
  'invalid-transition': { fr: 'Transition d’état interdite', ar: 'انتقال حالة غير مسموح' },
  'invalid-vehicle-change': { fr: 'Changement de véhicule invalide', ar: 'تغيير المركبة غير صالح' },
  'invalid-voucher': { fr: 'Bon invalide', ar: 'وصل غير صالح' },
  'invoice-locked': { fr: 'Facture verrouillée', ar: 'الفاتورة مقفلة' },
  'lines-not-confirmed': { fr: 'Lignes non confirmées', ar: 'سطور غير مؤكدة' },
  'not-found': { fr: 'Enregistrement introuvable', ar: 'السجل غير موجود' },
  'not-owner': { fr: 'Réservé au propriétaire', ar: 'مخصص للمالك' },
  'not-pending': { fr: 'Plus en attente', ar: 'لم يعد معلّقًا' },
  'order-invoice-mismatch': { fr: 'Facture ne correspond pas à la commande', ar: 'الفاتورة لا تطابق الطلبية' },
  'order-locked': { fr: 'Commande verrouillée', ar: 'الطلبية مقفلة' },
  'popup-blocked': { fr: 'Fenêtre bloquée par le navigateur', ar: 'النافذة محجوبة من المتصفح' },
  'price-not-approved': { fr: 'Prix non approuvé', ar: 'سعر غير معتمد' },
  'product-image-dimensions-too-large': { fr: 'Image trop grande (dimensions)', ar: 'الصورة كبيرة جدًا (الأبعاد)' },
  'product-image-too-large': { fr: 'Image trop lourde', ar: 'الصورة ثقيلة جدًا' },
  'product-image-type-mismatch': { fr: 'Type d’image non conforme', ar: 'نوع الصورة غير مطابق' },
  'product-not-found': { fr: 'Produit introuvable', ar: 'المنتج غير موجود' },
  'reason-required': { fr: 'Motif obligatoire', ar: 'السبب إلزامي' },
  'report-too-large': { fr: 'Rapport trop volumineux', ar: 'التقرير كبير جدًا' },
  'session-already-open': { fr: 'Caisse déjà ouverte', ar: 'الصندوق مفتوح أصلًا' },
  'session-not-open': { fr: 'Caisse non ouverte', ar: 'الصندوق غير مفتوح' },
  'stock-shortage': { fr: 'Stock insuffisant', ar: 'المخزون غير كافٍ' },
  'unknown-product': { fr: 'Produit inconnu au catalogue', ar: 'منتج غير معروف في الكتالوج' },
  'unpriced-product': { fr: 'Produit sans prix approuvé', ar: 'منتج بلا سعر معتمد' },
  'unsupported-product-image-type': { fr: 'Format d’image non pris en charge', ar: 'صيغة الصورة غير مدعومة' },
  'export-not-allowed': { fr: 'Export réservé au propriétaire', ar: 'التصدير مخصص للمالك' },
  'duplicate-payment': { fr: 'Paiement en double possible', ar: 'دفعة مكررة محتملة' },
  'amount-exceeds-balance': { fr: 'Montant supérieur au solde', ar: 'المبلغ يتجاوز الرصيد' },
  'invalid-amount': { fr: 'Montant invalide', ar: 'مبلغ غير صالح' },
  'invalid-date': { fr: 'Date invalide', ar: 'تاريخ غير صالح' },
  'method-required': { fr: 'Mode de paiement requis', ar: 'طريقة الدفع إلزامية' },
  'reference-required': { fr: 'Référence requise', ar: 'المرجع إلزامي' },
  'invoice-cancelled': { fr: 'Facture annulée', ar: 'الفاتورة ملغاة' },
  'auth.login': { fr: 'Connexion', ar: 'تسجيل دخول' },
  'auth.login-failed': { fr: 'Échec de connexion', ar: 'فشل تسجيل الدخول' },
  'demo.seeded': { fr: 'Données démo initialisées', ar: 'تهيئة البيانات التجريبية' },
  'user': { fr: 'Utilisateur', ar: 'مستخدم' },
  'sales-order': { fr: 'Commande client', ar: 'طلبية زبون' },
  'order.created': { fr: 'Commande créée', ar: 'إنشاء طلبية' },
  'order.cancelled': { fr: 'Commande annulée', ar: 'إلغاء طلبية' },
  'invoice.created': { fr: 'Facture émise', ar: 'إصدار فاتورة' },
  'customer.created': { fr: 'Client créé', ar: 'إضافة زبون' },
  'truck-load.created': { fr: 'Bon de chargement vendeur', ar: 'وصل تحميل البائع' },
  'truck-load.settled': { fr: 'Retour de tournée réglé', ar: 'تسوية نهاية الجولة' },
  'truck-load.cancelled': { fr: 'Bon de chargement annulé', ar: 'إلغاء وصل تحميل' },
  'invoice.cancelled': { fr: 'Facture annulée', ar: 'إلغاء فاتورة' },
  'payment.created': { fr: 'Encaissement enregistré', ar: 'تسجيل تحصيل' },
  'payment.cancelled': { fr: 'Encaissement annulé', ar: 'إلغاء تحصيل' },
  'customer-return.created': { fr: 'Retour client enregistré', ar: 'تسجيل إرجاع زبون' },
  'customer-return.cancelled': { fr: 'Retour client annulé', ar: 'إلغاء إرجاع زبون' },
  'purchase-invoice.created': { fr: 'Facture fournisseur créée', ar: 'إنشاء فاتورة مورد' },
  'purchase-invoice.cancelled': { fr: 'Facture fournisseur annulée', ar: 'إلغاء فاتورة مورد' },
  'purchase.received': { fr: 'Réception de marchandises', ar: 'استلام بضائع' },
  'export.sensitive': { fr: 'Export sensible', ar: 'تصدير حساس' },
  'backup.exported': { fr: 'Sauvegarde exportée', ar: 'تصدير نسخة احتياطية' },
  'backup.restored': { fr: 'Sauvegarde restaurée', ar: 'استعادة نسخة احتياطية' },
  'cash.opened': { fr: 'Caisse ouverte', ar: 'فتح الصندوق' },
  'cash.closed': { fr: 'Caisse fermée', ar: 'إغلاق الصندوق' },
  'cash.expense': { fr: 'Dépense de caisse', ar: 'مصروف صندوق' },
  'receipt.created': { fr: 'Bon de réception créé', ar: 'إنشاء وصل استلام' },
  'supplier.payment': { fr: 'Paiement fournisseur', ar: 'تسديد مورد' },
  'vehicle.changed': { fr: 'Véhicule changé', ar: 'تغيير مركبة' },
  'whatsapp.analyzed': { fr: 'Message WhatsApp analysé', ar: 'تحليل رسالة واتساب' },
  'order.created.whatsapp': { fr: 'Commande WhatsApp créée', ar: 'إنشاء طلبية واتساب' },
  'user.created': { fr: 'Utilisateur créé', ar: 'إنشاء مستخدم' },
  'user.password-reset': { fr: 'Mot de passe réinitialisé', ar: 'إعادة تعيين كلمة المرور' },
  'owner.created': { fr: 'Compte propriétaire créé', ar: 'إنشاء حساب المالك' },
  'exchange.import-confirmed': { fr: 'Import confirmé', ar: 'تأكيد استيراد' },
  'exchange.import-rejected': { fr: 'Import rejeté', ar: 'رفض استيراد' },
  'sync.configured': { fr: 'Synchronisation configurée', ar: 'ضبط المزامنة' },
  'sync.completed': { fr: 'Synchronisation terminée', ar: 'اكتمال المزامنة' },
  'sync.applied': { fr: 'Synchronisation appliquée', ar: 'تطبيق المزامنة' },
  'sync.conflict-resolved': { fr: 'Conflit résolu', ar: 'حل تعارض' },
  'admin.allocation-policy': { fr: 'Politique de sortie de stock', ar: 'سياسة صرف المخزون' },
  'audit.archive-exported': { fr: 'Archive d’audit exportée', ar: 'تصدير أرشيف التدقيق' },
  'audit.archive-cleared': { fr: 'Archive d’audit vidée', ar: 'تفريغ أرشيف التدقيق' },
  'sent': { fr: 'Envoyé', ar: 'أُرسل' },
  'catalogue': { fr: 'Catalogue et prix approuvés', ar: 'الكتالوج والأسعار المعتمدة' },
  'admin-to-sales': { fr: 'Administration → Ventes', ar: 'الإدارة ← المبيعات' },
  'sales-to-admin': { fr: 'Ventes → Administration', ar: 'المبيعات ← الإدارة' },
  'demo': { fr: 'Démo', ar: 'تجريبي' },
  'fictional': { fr: 'Données fictives', ar: 'بيانات وهمية' },
  'username': { fr: 'Identifiant', ar: 'المعرّف' },
  'role': { fr: 'Rôle', ar: 'الدور' },
  'entries': { fr: 'Entrées', ar: 'قيود' },
  'period': { fr: 'Période', ar: 'الفترة' },
  'format': { fr: 'Format', ar: 'الصيغة' },
  'rows': { fr: 'Lignes', ar: 'سطور' },
  'kind': { fr: 'Type', ar: 'النوع' },
  'amount': { fr: 'Montant', ar: 'المبلغ' },
  'method': { fr: 'Mode', ar: 'الطريقة' },
  'invoice-not-found': { fr: 'Facture introuvable', ar: 'الفاتورة غير موجودة' },
};
export function codeLabel(code, language = 'ar') {
  const key = String(code ?? '');
  const entry = CODE_LABELS[key];
  if (entry) return entry[language === 'fr' ? 'fr' : 'ar'];
  // Audit/action codes (auth.login, invoice.created…) read as words.
  return key.replace(/[._-]+/g, ' ').trim() || '—';
}

/** Product name in the interface language (bilingual catalogue). */
export function productDisplayName(product, language = 'ar') {
  if (!product) return '';
  return language === 'fr'
    ? (product.nameFr || product.name || product.nameAr || '')
    : (product.nameAr || product.name || product.nameFr || '');
}
