# Soummam Gestion

Application de gestion commerciale pour une activité de vente et distribution des produits Soummam.

## Deux programmes séparés, synchronisés en réseau local

- **SOUMMAM GESTION — ADMINISTRATION & STOCK** (programme séparé, serveur de sync) :
  nomenclature, fournisseurs, factures, réceptions, lots, mouvements et
  inventaires.
- **SOUMMAM GESTION — SALES & DISTRIBUTION** (programme séparé, client de sync) :
  clients, commandes, préparation, véhicules, tournées, BL, factures,
  encaissements, retours, WhatsApp et surveillance.

Chaque programme a son propre installateur, son appId, son dossier de
données (`userData`) et sa propre base **SQLite**
(`soummam-purchasing.sqlite` / `soummam-sales.sqlite`) : deux bases
locales séparées, même sur un seul PC. Elles se synchronisent sur le
réseau local (appairage par code secret, propriété des données par
poste, file d'attente hors ligne, application idempotente, conflits
visibles par le propriétaire). Guide complet en arabe :
[docs/SYNC_LAN_AR.md](docs/SYNC_LAN_AR.md).

## Application Windows (Electron)

L'application peut être lancée comme une fenêtre de bureau Electron. Les données vivent dans le fichier SQLite du profil Electron de chaque programme ; au premier lancement, l'ancien `localStorage` est importé une fois, après validation, sans être effacé.

### Développement

```bash
npm ci
npm test
npm run electron:dev
```

### Générer les installateurs Windows

Sur Windows (Node.js 20 recommandé) :

```bash
npm ci
npm test
npm run build:purchasing
npm run build:sales
npm run dist:win:purchasing
npm run dist:win:sales
# ou les deux : npm run dist:win
```

Les installateurs NSIS sont générés dans le dossier `release`, un par
programme, chacun avec son raccourci Bureau/menu Démarrer.

### Sauvegarde et restauration

Dans le menu **Fichier** (ou le module **Sauvegardes**), réservé au
**propriétaire** connecté — les entrées sont désactivées pour les autres
rôles et chaque opération de fichier est revérifiée côté application :

- **Sauvegarde chiffrée…** exporte les données locales dans un fichier
  `.soummam-backup` chiffré par un mot de passe choisi par le propriétaire
  (AES-256-GCM, clé dérivée par PBKDF2-HMAC-SHA256 à 600 000 itérations,
  sel et IV aléatoires ; format versionné documenté dans
  `src/lib/phase4.js`). Le mot de passe n’est jamais enregistré : perdu, la
  sauvegarde est irrécupérable. Copiez le fichier **hors de cet ordinateur**
  et conservez son mot de passe **séparément**.
- **Restaurer une sauvegarde…** valide d’abord le fichier (format, version,
  structure de chaque clé, empreinte d’intégrité) et le déchiffre avant tout
  remplacement, puis écrit une **copie de sécurité de l’état actuel** dans
  le dossier `backups` (les 10 dernières sont conservées). Un fichier
  étranger, abîmé, modifié ou un mauvais mot de passe sont refusés sans
  toucher aux données actuelles. Les anciennes sauvegardes JSON non
  chiffrées restent restaurables avec un avertissement explicite. La
  restauration remplace aussi les comptes : reconnectez-vous ensuite avec
  un compte de la sauvegarde restaurée. Export et restauration sont
  inscrits au journal d’audit.
- Une **sauvegarde automatique quotidienne** est créée au démarrage dans le
  dossier utilisateur `backups` (30 dernières conservées). Quand le coffre
  du système est disponible (DPAPI sous Windows, via Electron
  `safeStorage`), elle est protégée par ce coffre : le fichier copié seul
  est illisible et ne se restaure que sur le même appareil/compte Windows.
  Cela ne protège **pas** contre une personne connectée au même compte
  Windows. Si le coffre est indisponible, le fichier quotidien reste du
  JSON lisible avec des permissions restreintes, et le module Sauvegardes
  l’affiche clairement au lieu de prétendre un chiffrement.

Raccourcis : `Ctrl+Shift+S` pour sauvegarder et `Ctrl+Shift+R` pour restaurer.

Le dossier automatique se trouve dans `%APPDATA%/<programme>/backups` (un par programme)
sous Windows (le nom exact du dossier peut dépendre de l’installation).
Une sauvegarde stockée sur le même ordinateur ne protège pas contre une
panne du disque : copiez régulièrement une sauvegarde manuelle chiffrée
vers un disque externe, et **testez une restauration** de temps en temps
sur un profil d’essai. Faites une sauvegarde manuelle avant toute
restauration ou mise à jour importante.

Si une valeur locale est corrompue, elle est mise en quarantaine sous une
clé `.corrupt`, une alerte s’affiche, et toute sauvegarde par-dessus la
valeur corrompue est refusée jusqu’à restauration d’une sauvegarde saine :
rien n’est remplacé en silence.

## Architecture et limites actuelles

- Interface React + Vite intégrée dans Electron.
- Stockage **SQLite** (better-sqlite3 12.x, module natif `asarUnpack`é,
  reconstruit pour Electron 34) : un fichier par programme dans
  `userData`, tables par entité avec colonnes indexées et enregistrements
  JSON, écritures multi-collections en une transaction, WAL +
  `foreign_keys` + `busy_timeout`, contrôle d'intégrité à l'ouverture.
  Le renderer n'accède jamais au fichier : pont IPC synchrone étroit,
  payloads validés et bornés dans le processus principal.
- Les deux programmes s'installent et se sauvegardent séparément ; la synchronisation LAN ne remplace pas les sauvegardes chiffrées.
- WhatsApp nécessite une action de l'utilisateur et une connexion adaptée.
- Les caméras analogiques nécessitent un DVR compatible ; le logiciel ne prétend pas fournir un flux vidéo universel sans connaître le modèle.
- L'installateur n'est pas signé numériquement ; Windows peut afficher un
  avertissement SmartScreen. La signature est une étape de distribution
  qui exige un certificat de signature de code (secrets CI
  `CSC_LINK` / `CSC_KEY_PASSWORD` pour electron-builder) ; tant qu'il
  n'existe pas, aucune signature ne doit être revendiquée.

## Génération automatique

Le workflow **Tests and Windows installer** lance d'abord `npm ci`, les
tests unitaires (`npm test`), le build Vite et un contrôle de syntaxe
Electron ; l'installeur Windows n'est construit que si cette étape réussit
(jamais sur une pull request). Il se lance sur `main`, sur pull request
(tests uniquement) ou manuellement depuis l'onglet Actions. L'installeur
est publié comme artifact du workflow pour téléchargement.

Avant toute mise en service, exécuter la checklist
[docs/WINDOWS_MANUAL_TEST.md](docs/WINDOWS_MANUAL_TEST.md) sur un poste
Windows réel.


## Comptes, rôles et journal d'audit

Au premier démarrage, l'application demande de créer le **compte
propriétaire** ; il prend en charge les données déjà présentes sur le poste.
Le propriétaire crée ensuite les autres comptes dans **Utilisateurs &
rôles**. Rôles disponibles :

- **Propriétaire** : tout, y compris utilisateurs, journal d'audit,
  sauvegarde/restauration, exports PDF/XLSX/CSV sensibles et paramètres fiscaux.
- **Achats & stock** : poste Achats uniquement (articles, fournisseurs,
  réceptions, lots, mouvements, inventaires, retours fournisseurs) et leurs
  annulations documentées.
- **Ventes & distribution** : poste Ventes uniquement (clients, commandes,
  tournées, factures, encaissements, retours clients, WhatsApp, surveillance)
  et leurs annulations documentées.
- **Lecture seule** : consultation des deux postes, recherche et impression,
  sans aucune écriture.

Les mots de passe sont hachés avec PBKDF2-SHA256 et un sel aléatoire, jamais
stockés en clair. Après 5 échecs, le compte est verrouillé temporairement
(délai doublé à chaque verrouillage), et la session se verrouille après
10 minutes d'inactivité. Les écritures métier sont refusées par la couche de
données quand le rôle ne les permet pas, même si l'écran était atteint.

**Limite à connaître** : c'est une protection au niveau de l'application sur
un seul poste, pas une sécurité serveur. Les comptes, le journal d'audit et
les données vivent dans le fichier SQLite de ce poste ; toute personne pouvant
lire ou modifier les fichiers de l'ordinateur peut contourner cette
protection. Les sauvegardes manuelles sont chiffrées par mot de passe et
les quotidiennes protégées par le coffre du système quand il est
disponible (voir plus haut), mais les données vivantes du poste restent
dans son fichier SQLite, non chiffré au repos. Verrouillez la session Windows et conservez les
sauvegardes et leurs mots de passe en lieux sûrs et séparés. Si le mot de passe propriétaire est perdu, il n'y a
pas de récupération intégrée : restaurez une sauvegarde dont vous connaissez
un compte propriétaire, ou repartez d'un profil vierge.

Le **journal d'audit** (propriétaire uniquement) est en ajout seul depuis
l'application : connexions et échecs, changements d'utilisateurs/rôles,
écritures métier, annulations avec motif, exports sensibles et
sauvegarde/restauration, sans jamais contenir de mot de passe.

## Annulations documentées (pas de suppression)

Les enregistrements financiers et de stock ne se suppriment pas : ils
s'annulent avec un motif obligatoire et la permission du rôle, restent
visibles marqués « Annulé », et les soldes/quantités sont restaurés par
l'annulation elle-même. Sont annulables : facture de vente (après annulation
de ses encaissements/avoirs actifs), encaissement, avoir et retour client,
commande (sans facture active), tournée planifiée (avant livraison),
facture fournisseur avant réception, sortie de stock et ajustement
d'inventaire (quantités rendues aux lots d'origine, écriture de contrepassation
ajoutée), et retour fournisseur. Une double annulation est refusée.

Les modules **Fournisseurs**, **Rapports achats** et **Clients** affichent des
vues calculées depuis les données locales du poste. **Ventes comptoir** n'est
pas proposé : aucun flux de caisse comptoir n'existe encore entre les deux
postes.


## Qualité et confort (phase 5)

- Montants arrondis et affichés par une règle unique (`src/lib/phase5.js`),
  identifiants de documents sans collision (`crypto.randomUUID`), et date
  métier « aujourd'hui » toujours en heure d'Afrique/Alger, jamais UTC.
- Les articles DEMO sont des exemples en lecture seule : jamais
  enregistrés, jamais utilisables dans les achats, et ils disparaissent
  dès qu'un article réel existe.
- Mode sombre (préférence conservée), menu latéral réductible en icônes
  et recherche de modules **Ctrl+K**, en français et en arabe (RTL).
- Les textes critiques (connexion, sauvegardes, annulations, alertes)
  sont traduits par clés explicites (`src/lib/i18n.js`) ; les données
  saisies par l'utilisateur ne sont jamais traduites.


## Administration & Stock / Sales & Distribution

- `npm run build:admin` / `npm run dist:admin` — **SOUMMAM GESTION — ADMINISTRATION & STOCK**, installer `Soummam-Administration-Setup.exe`.
- `npm run build:sales` / `npm run dist:sales` — **SOUMMAM GESTION — SALES & DISTRIBUTION**, installer `Soummam-Ventes-Setup.exe`.
- Exchange protocol v2: administration sends only catalogue, approved prices and a display stock snapshot. Sales documents arrive in administration as pending imports; stock is deducted only after explicit administration confirmation. The displayed stock is not a reservation.
- Gap matrices and joint verification: `docs/ADMIN_STOCK_PROMPT_REVIEW_AR.md`, `docs/SALES_DISTRIBUTION_PROMPT_REVIEW_AR.md`, `docs/SOUMMAM_JOINT_VERIFICATION_AR.md`.


## Complete remaining (feature/complete-remaining)

Local product photos imported by Administration (PNG/JPG/WebP, strictly
validated and re-encoded) reach Sales read-only; invalid or oversized
images are blocked without breaking the catalogue. Reports export as real
PDF (Electron printToPDF) and real XLSX workbooks in addition to hardened
CSV. Exchange and backup journals, complete Arabic/French legacy copy,
bilingual print documents, distinct generic non-official icons, shortcuts
and data preservation on uninstall are included. Verification here:
114/114 tests, build/build:admin/build:sales, and Linux dir packaging of
both programs. Windows NSIS installers and two-device acceptance remain
outstanding; no commercial-readiness claim.
