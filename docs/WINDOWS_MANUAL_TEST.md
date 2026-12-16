# Test manuel Windows — Soummam Gestion

Checklist à exécuter sur un poste Windows réel avant toute mise en service,
et après chaque mise à jour importante. Cocher chaque ligne, noter la
version testée, la date et le nom du testeur en bas de page. Utiliser
uniquement des données d'essai, jamais les données réelles du dépôt.

## 1. Installation et démarrage hors ligne

- [ ] Installer depuis l'installeur NSIS (raccourcis Bureau et menu Démarrer créés).
- [ ] Noter l'avertissement SmartScreen éventuel : l'installeur n'est **pas
      signé numériquement** (la signature exige un certificat de signature
      de code, étape de distribution séparée).
- [ ] Couper le réseau (Wi-Fi/Ethernet) et lancer l'application : elle doit
      s'ouvrir et fonctionner sans connexion, sans police ni ressource réseau.
- [ ] Vérifier qu'aucune fenêtre DevTools ne s'ouvre dans la version installée.

## 2. Comptes, rôles et verrouillage

- [ ] Premier démarrage : créer le compte propriétaire (mot de passe ≥ 10 caractères).
- [ ] Créer un utilisateur de chaque rôle : achats/stock, ventes/distribution, lecture seule.
- [ ] Se connecter avec chaque rôle et vérifier les modules visibles :
      achats ne voit pas les ventes, ventes ne voit pas les achats,
      lecture seule ne peut rien écrire (boutons absents, champs désactivés).
- [ ] Menu Fichier → sauvegarde/restauration : accessible au propriétaire
      uniquement, désactivé pour les autres rôles.
- [ ] 5 mots de passe erronés : le compte se verrouille temporairement,
      même avec le bon mot de passe pendant le verrouillage.
- [ ] Laisser la session inactive 10 minutes : verrouillage automatique,
      nouvelle connexion demandée. Tester aussi le verrouillage manuel et la déconnexion.

## 3. Articles DEMO et catalogue réel

- [ ] Poste vierge : les articles DEMO s'affichent avec le badge DEMO et le
      bandeau d'avertissement, sans boutons modifier/supprimer.
- [ ] Dans Achats, le même avertissement DEMO s'affiche et aucun article
      DEMO n'est utilisable dans une facture fournisseur.
- [ ] Créer un article réel : les DEMO disparaissent partout, y compris
      après redémarrage de l'application.

## 4. Achats, réception FEFO et inventaire

- [ ] Créer un fournisseur et une facture fournisseur multi-lignes, la contrôler, puis la réceptionner : les lots apparaissent en stock.
- [ ] Réceptionner deux lots du même article avec des dates de péremption
      différentes, puis faire une sortie : le lot qui périme le premier
      (FEFO) est déduit en premier.
- [ ] Tenter de sortir un lot déjà périmé : refus avec message explicite
      (quantité périmée bloquée et quantité disponible).
- [ ] Inventaire : saisir une quantité physique différente du stock
      théorique, valider l'ajustement avec motif, vérifier le mouvement créé.
- [ ] Retour fournisseur sur un lot réceptionné : quantités et historique corrects.

## 5. Commandes, tournées, encaissements et annulations

- [ ] Créer un client, une commande, la préparer, la charger (chauffeur + véhicule).
- [ ] Créer une tournée, saisir les quantités réellement livrées et un
      encaissement, terminer la tournée : l'encaissement est reporté sur
      la facture du client, sans double comptage.
- [ ] Tenter de remettre la même commande dans une deuxième tournée : refus.
- [ ] Annulations documentées (motif obligatoire à chaque fois, document
      conservé et marqué « Annulé ») : encaissement, facture de vente,
      commande, tournée planifiée, mouvement de stock, retour client.
      Vérifier que soldes et quantités reviennent exactement, et qu'une
      double annulation est refusée.

## 6. Facture fiscale et impression

- [ ] Sans réglage fiscal : le total de la facture est inchangé (aucun taux inventé).
- [ ] Propriétaire : renseigner les données vendeur (NIF, NIS, RC, AI) et
      des taux TVA/timbre d'essai, émettre une facture, vérifier le détail
      HT / TVA / timbre / TTC à l'écran et sur l'impression.
- [ ] Imprimer facture, bon de livraison, avoir et feuille de tournée :
      mise en page lisible, noms clients/articles corrects (aucun HTML
      injecté si un nom contient des caractères spéciaux).
- [ ] Émettre une facture pour une commande non livrée : confirmation
      explicite demandée et mention conservée dans la facture.

## 7. WhatsApp et surveillance (liens externes)

- [ ] Centre WhatsApp : le solde affiché tient compte des avoirs ; le lien
      wa.me s'ouvre dans le navigateur externe, pas dans l'application.
- [ ] Surveillance : l'interface DVR (HTTP local) s'ouvre dans le
      navigateur externe ; aucun port DVR exposé sur Internet.

## 8. Sauvegardes chiffrées et restauration

- [ ] Exporter une sauvegarde chiffrée `.soummam-backup` (mot de passe
      confirmé) et la copier hors du poste.
- [ ] Restaurer cette sauvegarde avec le bon mot de passe : données
      retrouvées, nouvelle connexion demandée, restauration visible au journal d'audit.
- [ ] Restaurer avec un mot de passe erroné, puis avec un fichier modifié :
      refus dans les deux cas, données actuelles intactes.
- [ ] Restaurer un ancien JSON non chiffré : avertissement explicite affiché,
      restauration possible après validation.
- [ ] Vérifier la sauvegarde automatique quotidienne protégée par
      safeStorage/DPAPI : restauration possible sur le même compte Windows,
      impossible depuis un autre compte Windows du même poste.
- [ ] Vérifier qu'une sauvegarde de sécurité de l'état courant est créée
      avant chaque restauration.

## 9. Apparence : sombre, menu réduit, Ctrl+K, langues

- [ ] Basculer le mode sombre (icône lune/soleil) : toutes les pages
      lisibles, contraste suffisant, préférence conservée après redémarrage.
      Même vérification sur l'écran de connexion.
- [ ] Réduire le menu latéral en icônes puis le redéployer ; infobulles
      présentes sur les icônes ; préférence conservée après redémarrage.
- [ ] Ctrl+K : la palette s'ouvre, la recherche trouve un module en
      français et en arabe, flèches + Entrée naviguent, Échap ferme.
      Un rôle limité ne voit que ses modules dans la palette.
- [ ] Basculer FR / عربي : direction RTL complète en arabe, montants et
      dates lisibles, aucun texte coupé dans les tableaux principaux.
- [ ] Date du jour : vérifier tôt le matin (avant 01:00) que les écrans
      affichent bien la date d'Alger, pas celle de la veille (UTC).

## 10. Mise à jour depuis une version précédente

- [ ] Sur un poste avec des données d'essai d'une version antérieure :
      exporter d'abord une sauvegarde chiffrée, installer la nouvelle
      version par-dessus, vérifier que données, comptes et rôles sont
      intacts et que la connexion fonctionne.
- [ ] Vérifier qu'un ancien article DEMO éventuellement enregistré ne
      réapparaît pas à côté des articles réels.

## 11. Deux programmes séparés + synchronisation LAN (deux PC)

- [ ] Installer **SOUMMAM GESTION — ADMINISTRATION & STOCK** sur le PC achats et **Soummam
      Ventes & Distribution** sur le PC ventes, même réseau local privé.
      Vérifier raccourcis, noms et dossiers `%APPDATA%` distincts, et
      qu'aucun programme ne montre les modules de l'autre poste.
- [ ] Créer le propriétaire dans chaque programme ; un compte rôle achats
      ne peut pas ouvrir le programme ventes et inversement.
- [ ] PC achats : module Synchronisation LAN, définir un code d'appairage,
      noter l'adresse IP affichée ; autoriser le pare-feu Windows sur le
      réseau **privé** uniquement. Vérifier qu'aucune redirection de port
      n'existe sur le routeur.
- [ ] PC ventes : saisir IP + port + même code, **Tester la connexion**
      (succès), puis **Synchroniser maintenant**. Répéter avec un code
      faux : refus 401, aucune donnée échangée.
- [ ] Créer un article avec photo locale + réceptionner deux lots
      (péremptions différentes) côté achats, synchroniser : catalogue,
      prix approuvé, photo et image de stock visibles côté ventes, sans
      réservation.
- [ ] Émettre une facture de vente côté ventes, synchroniser : import en
      attente côté administration, aucun stock déduit avant confirmation
      du responsable ; confirmer : politique FEFO/FIFO appliquée une fois,
      aucun lot périmé déduit, reconfirmer sans double déduction.
- [ ] Annuler/rejeter selon le flux documenté : aucun stock déduit pour un
      import rejeté, historique conservé.
- [ ] Retour client côté ventes, synchroniser puis confirmer côté
      administration : lot de retour **en quarantaine**, non vendable
      avant contrôle.
- [ ] Couper le réseau/éteindre le PC achats, vendre côté ventes : les
      opérations restent « en attente » ; rétablir : synchronisation
      automatique, aucun doublon de facture ni double déduction.
- [ ] Modifier le même article des deux côtés avant sync : conflit visible
      par le propriétaire dans le module Synchronisation, version du poste
      propriétaire conservée par défaut.
- [ ] Vendre plus que le stock disponible puis confirmer : refus sans
      déduction partielle, import toujours en attente ; réceptionner du
      stock puis confirmer : déduction unique complète.
- [ ] Sauvegarde chiffrée de chaque programme restaurée dans le même
      programme (OK) et tentée dans l'autre (refus explicite).
- [ ] Redémarrer les deux PC : appairage conservé, sync automatique
      reprise, dernière synchronisation et compteur d'attente corrects.

## Résultat

| Version testée | Date | Testeur | Résultat (OK / réserves) |
|---|---|---|---|
| | | | |

Réserves et anomalies constatées :

-


## SQLite storage checks (feature/sqlite-storage)

- [ ] Fresh install of each program creates exactly one database file in
      its own `%APPDATA%` folder (`soummam-purchasing.sqlite` /
      `soummam-sales.sqlite`); the two programs never share a file.
- [ ] Upgrade from the localStorage build: first launch imports existing
      data once (customers/products/users/audit visible), a second launch
      does not duplicate anything, and the old profile data still exists.
- [ ] Create/edit records in both programs, quit, relaunch: everything
      persists; kill the process mid-write and confirm no half-saved
      multi-record operation appears.
- [ ] Encrypted manual backup + restore round-trip on each program;
      restoring the other program's backup is refused; daily automatic
      backup appears in `backups/` and restores on the same device.
- [ ] Two-device LAN sync still works end to end over SQLite (pairing,
      auto-sync, offline queue, conflict surfacing).
- [ ] Installer contains the native module unpacked
      (`resources/app.asar.unpacked/node_modules/better-sqlite3`) and the
      app starts without a native-module error on clean Windows x64.


## Complete-remaining checks

- [ ] Importer une vraie photo produit PNG/JPG/WebP grande et transparente
      côté administration : aperçu, remplacement, suppression, arrivée en
      lecture seule côté ventes ; SVG/HTML/lien externe refusés.
- [ ] Exporter rapports administration et ventes en PDF et XLSX réels,
      ouvrir dans Excel/LibreOffice, vérifier arabe RTL, montants et
      absence de formules injectées.
- [ ] Imprimer feuille de tournée, facture/BL et avoir en arabe puis en
      français : aucune langue mélangée hors noms/codes/données.
- [ ] Vérifier icônes distinctes, raccourcis bureau/menu Démarrer,
      désinstallation sans suppression des données, puis réinstallation et
      retrouvaille de la base SQLite de chaque programme.
- [ ] Vérifier journaux d’échange et de sauvegarde : métadonnées seulement,
      aucun code d’appairage, mot de passe ou contenu de sauvegarde.
