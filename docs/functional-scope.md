# Périmètre fonctionnel initial

## Règle d'architecture non négociable

Les deux ordinateurs sont indépendants :
- aucune base de données commune ;
- aucune synchronisation automatique ;
- les quantités en stock du poste Achats ne sont pas réputées identiques à celles du poste Ventes.

## Poste 1 — Achats

1. Référentiel des articles Soummam : code article, désignation, code-barres, format, conditionnement et unité.
2. Fournisseurs et historique des achats.
3. Factures fournisseurs : saisie manuelle et préparation à l'OCR.
4. Contrôle de nomenclature : article inconnu, désignation ambiguë, écart de quantité et comparaison des prix.
5. Validation humaine obligatoire avant réception définitive.
6. Réceptions, lots, dates de péremption, mouvements et retours fournisseurs.
7. Stock local et états des achats.

## Poste 2 — Ventes et distribution

1. Fiches clients, tarifs et encours.
2. Vente au comptoir et commandes à préparer.
3. Bons de préparation et bons de chargement.
4. Affectation quotidienne et historisée des vendeurs aux véhicules.
5. Livraisons, bons de livraison, factures et reçus.
6. Encaissements, dettes, retours clients et clôture de tournée.
7. WhatsApp Business : intégration à préciser ; l'activité commerciale locale ne doit pas dépendre d'Internet.
8. Surveillance vidéo : intégration conditionnée à l'identification du DVR et à ses capacités RTSP/ONVIF.

## Règles de traçabilité

- Ne jamais effacer une opération validée : passer par une annulation ou une écriture corrective historisée.
- Toute modification d'affectation vendeur/véhicule conserve l'ancienne et la nouvelle affectation, l'heure et le motif.
- Les écarts détectés par vidéo déclenchent une vérification humaine ; ils ne constituent pas à eux seuls une preuve.
- L'OCR propose des données, mais ne valide jamais seul une facture.
