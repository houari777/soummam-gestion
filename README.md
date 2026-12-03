# Soummam Gestion

Application de gestion commerciale pour une activité de vente et distribution des produits Soummam.

## Architecture fonctionnelle

Le projet couvre deux postes autonomes et volontairement non synchronisés :

- **Poste Achats** : fournisseurs, nomenclature articles, contrôle des prix, factures fournisseurs, réceptions et stock local.
- **Poste Ventes** : clients, ventes comptoir, préparation, chargements, vendeurs, véhicules, livraisons, facturation et encaissements.

Chaque poste possède sa propre base de données locale. Aucune synchronisation ni stock central partagé n'est supposé.

## Principes importants

- Contrôle humain obligatoire avant validation des données extraites par OCR.
- Traçabilité des mouvements, retours, corrections et affectations quotidiennes vendeur/véhicule.
- Gestion des lots et dates de péremption (FEFO/FIFO selon le cas).
- Les fonctions WhatsApp et l'accès distant aux caméras nécessitent une connexion/configuration adaptée ; le cœur commercial reste conçu pour fonctionner localement.
- Les événements vidéo sont des éléments de vérification, pas une preuve automatique d'une faute.

## Démarrage du prototype

La première étape met en place l'interface et la navigation. Les bases de données locales et les modules métier seront ajoutés progressivement après validation des écrans et règles de gestion.

```bash
npm install
npm run dev
```

## Structure cible

- `apps/achats` — application autonome du poste achats
- `apps/ventes` — application autonome du poste ventes
- `docs` — spécifications fonctionnelles et décisions d'architecture

## Statut

Initialisation du dépôt — prototype d'interface en cours.
