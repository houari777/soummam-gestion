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

## État des fonctionnalités et limites

- Interface React + Vite intégrée dans Electron, avec thème visuel Neon unifié.
- SQLite locale, métadonnées de poste, سجل تدقيق مبدئي، وصناديق outbox/inbox وفضاء تعارضات المزامنة.
- مزامنة LAN الفعلية والاقتران المشفر بين الجهازين لم تُنفذ بعد؛ تبادل طلبات الصرف ما زال يعتمد على ملف وسيط ومراجعة بشرية.
- لا يوجد حتى الآن مخزون مركزي مشترك ولا خصم فوري متبادل بين الجهازين.
- WhatsApp الحالي سير عمل مساعد محلي وليس تكاملاً مثبتاً مع WhatsApp Business API.
- إعدادات المراقبة لا تعني أن بث كاميرات DVR أصبح متاحاً؛ يلزم تحديد جهاز DVR واختبار بروتوكوله.
- لا تعتبر النسخة جاهزة للمعاملات التجارية قبل استكمال ترحيل الوحدات إلى SQLite واختبار الصلاحيات، النسخ والاستعادة، والمزامنة على جهازين حقيقيين.

## الاختبارات

    npm test
    npm run build:admin
    npm run build:sales

تعمل اختبارات CI على Windows. يجب مراجعة نتيجة GitHub Actions قبل اعتماد أي إصدار.
