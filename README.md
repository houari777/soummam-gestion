# Soummam Gestion

Application de gestion commerciale pour une activité de vente et distribution des produits Soummam.

## Deux postes autonomes

- **Poste Achats & Stock** : nomenclature, fournisseurs, factures, réceptions, lots, mouvements et inventaires.
- **Poste Ventes & Distribution** : clients, commandes, préparation, véhicules, tournées, BL, factures, encaissements, retours, WhatsApp et surveillance.

Les deux postes conservent des données locales indépendantes. Il n'existe actuellement ni synchronisation réseau, ni stock central partagé entre les ordinateurs.

## Application Windows (Electron)

L'application peut être lancée comme une fenêtre de bureau Electron. Les données existantes sont conservées dans le stockage local du profil Electron sur chaque ordinateur.

### Développement

```bash
npm install
npm run electron:dev
```

### Générer l'installateur Windows

Sur Windows (Node.js 20 recommandé) :

```bash
npm install
npm run dist:win
```

L'installateur NSIS est généré dans le dossier `release`. Il crée un raccourci sur le Bureau et dans le menu Démarrer.

### Sauvegarde et restauration

Dans le menu **Fichier** de l'application :

- **Sauvegarder les données…** exporte les données locales dans un fichier JSON.
- **Restaurer une sauvegarde…** restaure un fichier JSON compatible après confirmation. La restauration remplace les données du profil courant.
- Une sauvegarde automatique quotidienne est créée au démarrage, après le chargement des données, dans le dossier utilisateur de l'application : `backups`. Les 30 dernières sauvegardes automatiques sont conservées.

Raccourcis : `Ctrl+Shift+S` pour sauvegarder et `Ctrl+Shift+R` pour restaurer.

Le dossier automatique se trouve dans `%APPDATA%/soummam-gestion/backups` sous Windows (le nom exact du dossier peut dépendre de l'installation). Copiez régulièrement les sauvegardes vers un disque externe : une sauvegarde stockée sur le même ordinateur ne protège pas contre une panne du disque. Faites une sauvegarde manuelle avant toute restauration ou mise à jour importante.

## Architecture et limites actuelles

- Interface React + Vite intégrée dans Electron.
- Stockage actuel via `localStorage` du profil Chromium/Electron ; ce n'est pas encore une base SQLite.
- Le poste Achats et le poste Ventes doivent être installés et sauvegardés séparément.
- WhatsApp nécessite une action de l'utilisateur et une connexion adaptée.
- Les caméras analogiques nécessitent un DVR compatible ; le logiciel ne prétend pas fournir un flux vidéo universel sans connaître le modèle.
- L'installateur n'est pas signé numériquement ; Windows peut afficher un avertissement SmartScreen.

## Génération automatique

Le workflow **Build Windows installer** se lance après les changements pertinents sur `main`, ou manuellement depuis l'onglet Actions de GitHub. L'installateur est publié comme artifact du workflow pour téléchargement.

