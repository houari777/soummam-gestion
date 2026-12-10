# Soummam Gestion

Application de gestion commerciale et de distribution des produits Soummam, organisée en deux postes Windows autonomes.

## Deux applications distinctes

- **Soummam Administration** : nomenclature, fournisseurs, achats, factures fournisseurs, réceptions, lots, mouvements de stock, inventaires et retours fournisseurs.
- **Soummam Ventes** : clients, commandes, préparation, véhicules, tournées, bons de livraison, factures, encaissements, retours, WhatsApp et surveillance documentaire.

Chaque installateur possède son propre identifiant d'application Windows et son propre profil de données local. Chaque ordinateur ouvre donc sa propre base SQLite dans son dossier utilisateur. Aucun fichier SQLite n'est partagé entre les deux ordinateurs.

## Développement

    npm install
    npm run electron:dev

Le mode de développement sans profil dédié conserve les deux espaces dans une même interface pour les essais.

## Générer les deux installateurs Windows

Sur Windows avec Node.js 20 :

    npm install
    npm run dist:admin
    npm run dist:sales

- release/admin/ : installateur Administration.
- release/sales/ : installateur Ventes.

Pour générer un build renderer seul : npm run build:admin ou npm run build:sales.

L'ancien script npm run dist:win reste disponible pour le build combiné de développement, pas pour le déploiement recommandé à deux postes.

## Stockage local et migration

- Le moteur SQLite local est initialisé dans le profil utilisateur Electron.
- Les modules historiques continuent d'utiliser l'API localStorage comme cache de compatibilité. Au premier démarrage desktop, les clés existantes sont migrées vers SQLite si la base est vide, puis les modifications sont recopiées dans SQLite via le pont IPC validé.
- Le fichier de base n'est pas placé dans le dépôt du projet et ne doit jamais être envoyé à Git.
- Cette migration est une étape de transition : les modules métier n'ont pas encore tous été convertis vers des dépôts SQL relationnels dédiés.

## Sauvegarde et restauration

Dans le menu **Fichier** :

- **Sauvegarder les données…** exporte les données locales dans un fichier JSON.
- **Restaurer une sauvegarde…** restaure un fichier JSON compatible après confirmation.
- Une sauvegarde automatique quotidienne est créée dans le dossier utilisateur de l'application ; les 30 dernières sont conservées.

**Migration depuis l'ancienne application combinée :** avant de la remplacer, exportez une sauvegarde JSON depuis son menu Fichier. Installez ensuite les deux applications séparément et restaurez ce même fichier sur chaque poste. Le programme filtre les clés connues selon le rôle Administration ou Ventes afin de ne pas recopier les données métier de l'autre poste. Vérifiez les totaux et les fiches après restauration.

Copiez régulièrement les sauvegardes vers un disque externe. Une sauvegarde sur le même ordinateur ne protège pas contre une panne du disque.

## Liaison réseau locale entre les deux postes

1. Installez Administration et Ventes sur deux ordinateurs connectés au même réseau local privé.
2. Dans le pare-feu Windows, autorisez le port TCP **43821** sur le profil **Privé** uniquement. N'ajoutez aucune redirection de port sur le routeur et n'exposez pas ce service à Internet.
3. Ouvrez **Mise en réseau / Synchronisation LAN** sur le poste Administration et générez un code de jumelage.
4. Sur le poste Ventes, ouvrez le même module, saisissez l'adresse LAN affichée par Administration (par exemple `http://192.168.1.20:43821`) et le code, puis associez les appareils.
5. Répétez le contrôle dans le centre de synchronisation des deux postes. Les échanges sont ensuite tentés automatiquement environ toutes les 20 secondes ; le bouton **Synchroniser maintenant** permet de lancer un échange manuel.

Le poste Administration transmet au poste Ventes le catalogue commercial (sans prix d'achat ni fournisseur) et une projection des quantités disponibles. Le poste Ventes transmet à Administration des instantanés de clients, commandes, factures, paiements et retours. Le prix de vente doit être renseigné et validé sur le poste Administration.

Si l'adresse IP privée du poste change, redémarrez son application pour réinitialiser l'écoute réseau. Les deux bases SQLite restent séparées.

**Limite importante :** la synchronisation actuelle transporte des instantanés de clés de stockage. Elle ne remplace pas encore la synchronisation transactionnelle normalisée ni un test réel sur deux ordinateurs. Les conflits et erreurs de séquence doivent être examinés ; ne l'utilisez pas encore pour des opérations commerciales critiques.

## État des fonctionnalités et limites

- Interface React + Vite intégrée dans Electron, avec thème visuel Neon unifié.
- SQLite locale, métadonnées de poste, سجل تدقيق مبدئي، وصناديق outbox/inbox وفضاء تعارضات المزامنة.
- تم تنفيذ اقتران LAN ومزامنة إسقاطات البيانات بين الجهازين عبر المنفذ TCP 43821، مع مركز لعرض الأحداث المرفوضة وإعادة المحاولة. لا توجد آلية لتجاوز أرقام التسلسل؛ يجب معالجة سبب الرفض قبل استمرار المزامنة.
- جهاز الإدارة يرسل لقطة من الكميات المتاحة إلى جهاز المبيعات، وجهاز المبيعات يعيد إرسال لقطات الطلبيات والفواتير والتحصيلات. هذا ليس مخزوناً مركزياً لحظياً، ولا يوجد حجز أو خصم فوري مشترك للكميات بين الجهازين.
- المزامنة الحالية تنقل لقطات مفاتيح التخزين، وليست بعدُ مزامنة معاملات SQL مستقلة لكل عملية تجارية. البروتوكول HTTP داخل الشبكة المحلية فقط؛ لا تعرض المنفذ للإنترنت.
- WhatsApp الحالي سير عمل مساعد محلي وليس تكاملاً مثبتاً مع WhatsApp Business API.
- إعدادات المراقبة لا تعني أن بث كاميرات DVR أصبح متاحاً؛ يلزم تحديد جهاز DVR واختبار بروتوكوله.
- لا تعتبر النسخة جاهزة للمعاملات التجارية قبل استكمال ترحيل الوحدات إلى مستودعات SQL مترابطة، وإضافة حسابات المستخدمين والصلاحيات، والتحقق من النسخ والاستعادة، وإجراء اختبار قبول كامل على جهازين حقيقيين.

## الاختبارات

    npm test
    npm run build:admin
    npm run build:sales

تعمل اختبارات CI على Windows. يجب مراجعة نتيجة GitHub Actions قبل اعتماد أي إصدار.


## اختبار القبول قبل الإنتاج

يجب تنفيذ وتوثيق جميع الاختبارات على **حاسوبين حقيقيين** قبل أي استعمال تجاري. راجع [قائمة اختبار قبول الجهازين](docs/TWO-WORKSTATION-ACCEPTANCE.md). تشمل القائمة عزل قواعد البيانات، صلاحيات الأدوار، اقتران الشبكة، إسقاط المخزون، الفواتير والتحصيلات، المرتجعات، الصندوق، النسخ والاستعادة، واختبارات انقطاع الاتصال.

**تنبيه محاسبي للصندوق:** فُصل الآن إجراء **تصحيح قيد التحصيل** عن إجراء **ردّ نقدي فعلي**. التصحيح يزيل التحصيل من رصيد الفاتورة ويضيف قيد تصحيح مستقل دون تغيير النقد الفعلي المتوقع. ردّ النقد متاح للتحصيلات النقدية فقط، ويتطلب تأكيداً صريحاً بأن المال سُلّم فعلياً للزبون، ويسجل قيد ردّ في جلسة الصندوق المفتوحة. لا تستخدم ردّ النقد لتصحيح خطأ إدخال لم تحدث معه حركة نقدية. أما التحصيلات غير النقدية فتُعالج بتصحيح القيد، لا بردّ نقدي. وتظل المزامنة الحالية قائمة على لقطات بيانات وليست حجز مخزون فورياً أو مزامنة معاملات لحظية.
