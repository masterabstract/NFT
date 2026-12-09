# Audit technique de Pocket Dragons Swap

## Audit n°3 (9 décembre 2026, version 3 : échanges multi-dragons par traits)

Changements du contrat et points vérifiés :

| Point | Décision | Vérification |
|---|---|---|
| Quantités libres | 0 à 10 dragons de chaque côté, au moins un dragon au total ; ETH d'un seul côté | C `test_TwoForOne`, `test_OneForThreeMixedCriteria`, `test_TenForOneWorks`, `test_RevertEmptyTrade`, `test_RevertTooManyTokens` |
| Demande par traits ou dragon précis | Une racine de Merkle signée par ligne demandée ; plus de registre d'espèces tenu par l'owner (moins de pouvoir pour l'administrateur) | C `test_OneForOneByTrait`, `test_OneForOneExactDragon`, `test_RevertTokenNotInSet`, fuzz `testFuzz_OnlySetMembersAccepted` |
| Un dragon ne sert qu'une fois | Doublons refusés côté auteur, côté acceptant, et entre les deux | C `test_RevertDuplicateMakerToken`, `test_RevertSameDragonForTwoSlots`, `test_RevertTakerTokenIsMakerToken` ; I « meme dragon deux fois » |
| Ordre et nombre des lignes signés | Tableau de racines haché dans la signature EIP-712 | C `test_RevertWrongSlotOrder`, `test_RevertRemovedWantSlot`, `test_RevertTamperedWant`, `test_RevertLengthMismatch` |
| Pile trop profonde (Solidity) | Exécution découpée en fonctions internes | compilation + 73 tests |
| Liste calculée par le site | Le serveur recalcule chaque liste à la publication et refuse une empreinte qui ne correspond pas | I « description qui ne correspond pas », I « ensemble invente » |

Bloquant externe, non corrigeable par le code : la collection utilise le registre de transfert d'OpenSea (`StrictAuthorizedTransferSecurityRegistry`). Tant que l'équipe Pocket Dragons n'autorise pas l'adresse du contrat d'échange, toute acceptation échoue avec `0x1de5204e`. Le site affiche maintenant un message clair dans ce cas.

## Audit n°2 (2 décembre 2026, version 2 : échanges par espèce)

Relecture complète après le passage aux échanges par espèce et l'affichage par rang de rareté : contrat, API, interface, configuration Vercel. Chaque correction est couverte par un test qui passe.

| # | Gravité | Problème | Correction | Vérifié par |
|---|---|---|---|---|
| A1 | Haute | Sur Vercel sans Supabase, les offres auraient été écrites sur un disque en lecture seule, différent pour chaque instance : offres perdues ou erreurs 500 | Sur Vercel, Supabase est désormais obligatoire pour écrire : réponse 503 claire, `/api/status` indique `storage: none` sans planter | Essai local avec `VERCEL=1` : 503 et message explicite |
| A2 | Haute | L'expiration d'une offre était calculée avec l'horloge de l'appareil : un téléphone ou un PC décalé produisait une offre refusée (« Expiry is too soon ») ou déjà presque expirée | Expiration calculée depuis l'heure de la blockchain, celle que vérifie le contrat | E2E « 12 » (exécuté après un saut de 8 jours de la chaîne) |
| A3 | Moyenne | Limitation de débit : GET et POST d'une même route partageaient le même quota, un visiteur qui consultait les offres pouvait se voir refuser la publication | Un quota par méthode et par route | Intégration 40/40 |
| A4 | Moyenne | Au démarrage d'une instance (liste des espèces encore en chargement), une offre valide était refusée avec « Unknown species » | Réponse 503 « la liste des espèces se charge, réessayez » ; délai serveur porté à 60 s sur les routes concernées | Relecture + intégration |
| A5 | Moyenne | Messages d'erreur du contrat restés en version 1 : les nouveaux refus (mauvaise espèce, espèce retirée, même dragon) s'affichaient en anglais technique | Messages ajoutés pour `UnknownSpecies`, `InvalidSpeciesProof`, `SameToken`, etc. ; anciens messages supprimés | Relecture |
| A6 | Moyenne | Routes `/api/tokens`, `/api/species`, `/api/species/eligible` et la liste des offres sans limitation de débit, alors qu'elles déclenchent des lectures RPC et des appels OpenSea | Limitation ajoutée (120 à 240 requêtes par minute et par IP) | Intégration et E2E (aucun faux positif) |
| A7 | Moyenne | Rang de rareté : risque d'épuiser la clé OpenSea gratuite | Cache 24 h par jeton, budget de 200 requêtes par heure (`OPENSEA_RANK_BUDGET`), 24 jetons inconnus au plus par appel | Lecture seule E2E « Numéro affiché » |
| A8 | Basse | Pas d'en-têtes HSTS ni CSP (point 16 de l'audit n°1) | `Strict-Transport-Security` et une CSP minimale (`object-src 'none'`, `base-uri 'self'`, `frame-ancestors 'none'`, `form-action 'self'`), choisie pour ne pas casser Privy ni WalletConnect | En-têtes vérifiés ; **Privy réel non testé avec ces en-têtes** |
| A9 | Basse | Image cassée (passerelle IPFS lente, lien mort) : icône d'image brisée | Repli lisible : nom de l'espèce ou numéro du dragon | Capture d'écran |
| A10 | Basse | Le test « lecture seule » dépendait d'une préparation manuelle non livrée | Script `web/e2e-readonly/fake-mainnet.sh` et doublure OpenSea `opensea-mock.mjs` livrés | Lecture seule 8/8 |
| A11 | Haute | Site en ligne : 1 554 dragons trouvés au lieu de 1 927. Une erreur passagère du RPC (limite de débit du forfait gratuit) était prise pour « ce jeton n'existe pas », et le parcours s'arrêtait après 50 numéros brûlés consécutifs ; `COLLECTION_MAX_SUPPLY` trop bas arrêtait aussi le parcours | Erreurs RPC réessayées puis signalées (jamais confondues avec un jeton brûlé) ; parcours poursuivi jusqu'à 500 numéros vides consécutifs ; `COLLECTION_MAX_SUPPLY` devient un minimum ; tous les numéros connus d'OpenSea sont ajoutés (propriétaire toujours lu on-chain) ; `/api/status` affiche le nombre trouvé | Test local : RPC qui échoue 25 % du temps, plage de 599 numéros brûlés, `COLLECTION_MAX_SUPPLY` volontairement trop bas : 13/13 trouvés à chaque fois ; suites complètes repassées |
| A12 | Moyenne | Le site demandait `setApprovalForAll` (droit de déplacer TOUS les dragons du wallet) : demande typique des arnaques, signalée en rouge par MetaMask, et risque inutile pour l'utilisateur | Autorisation d'UN SEUL dragon (`approve`) au moment de proposer ou d'accepter ; elle disparaît dès que le dragon change de main. | E2E : aucune transaction `setApprovalForAll` envoyée, `getApproved` = contrat ; répétition Mainnet 5/5 |
| A13 | Haute | Pocket Dragons « brûle » ses NFT en les envoyant à `0x…dEaD` (3 436 jetons) : le site les comptait comme existants (5 363 au lieu de 1 927), la liste des espèces restait « incomplète » | Un dragon détenu par `0x…dEaD` ou l'adresse zéro est considéré comme brûlé | Test sur faux Mainnet : 2 dragons envoyés à `0x…dEaD`, 10 existants sur 12, espèces complètes ; suites complètes repassées |

Contrat (relu, sans correction nécessaire) : feuilles de Merkle doublement hachées (pas d'attaque par seconde préimage), preuve bornée à 32 éléments, espèce signée par l'auteur, contrôles avant transferts, `nonReentrant`, commission fixe exacte. Point de confiance restant : la liste des espèces est tenue par l'owner (voir `docs/SECURITE.md`), d'où la recommandation d'un multisig.

Non vérifiable ici : la vraie clé OpenSea et les vrais rangs de Pocket Dragons, Privy réel, Supabase réel, MetaMask réel.

## Audit n°1 (version 1)

> **Mise à jour (version 2, échanges par espèce)** : cet audit a été rédigé sur la version 1 (NFT précis contre NFT précis, lots jusqu'à 20). Le contrat a depuis été réécrit pour des échanges 1 contre 1 par espèce, vérifiés on-chain par preuve de Merkle. Les constats sur les lots (limite de 20, détenteur unique des NFT demandés) ne s'appliquent plus. Les nouveaux points de confiance (liste des espèces tenue par l'owner) sont décrits dans `docs/SECURITE.md`.

Audit du 2 décembre 2026 : smart contract, serveur (API Next.js), interface, dépendances et exploitation.
Chaque point indique sa gravité, son état, et comment la correction a été vérifiée.

Gravité : **Critique** (perte de fonds ou prise de contrôle), **Haute** (fonction cassée en production ou attaque simple), **Moyenne** (dégradation sérieuse, abus possible), **Basse** (amélioration, risque limité).

## Synthèse

| # | Gravité | Problème | État |
|---|---|---|---|
| 1 | Haute | Fenêtre de connexion du wallet impossible à cliquer | Corrigé |
| 2 | Haute | Historique en échec avec les RPC gratuits (plage de blocs trop large) | Corrigé |
| 3 | Haute | NFT brûlés : les derniers numéros disparaissaient de la galerie (ERC721A) | Corrigé |
| 4 | Haute | Corps de requête illimité : saturation mémoire possible (et faille connue de zod 3) | Corrigé |
| 5 | Moyenne | React 19.1.0 : version antérieure aux correctifs de sécurité de décembre 2025 | Corrigé (19.1.10) |
| 6 | Moyenne | Amplification RPC : chaque visite relisait la chaîne pour 50 offres | Corrigé |
| 7 | Moyenne | « Mes NFT » relisait toute la collection à chaque affichage | Corrigé |
| 8 | Moyenne | Premier filtre par attribut : attente du téléchargement de toute la collection | Corrigé |
| 9 | Moyenne | 100 téléchargements IPFS simultanés, bloqués par les passerelles | Corrigé |
| 10 | Moyenne | Le serveur suivait n'importe quelle adresse de métadonnées (SSRF) | Corrigé |
| 11 | Moyenne | Bouton Privy bloqué sur « Loading… » sans explication si Privy ne répond pas | Corrigé |
| 12 | Moyenne | Limitation de débit contournable par un en-tête falsifié | Atténué |
| 13 | Moyenne | Page d'offre : chargement de toutes les offres pour trouver les contre-offres | Corrigé |
| 14 | Basse | Petits montants d'ETH affichés « 0 » | Corrigé |
| 15 | Basse | Signatures de refus et de modération rejouables pendant 10 minutes | Accepté (documenté) |
| 16 | Basse | Pas d'en-tête Content-Security-Policy | À faire avant production |
| 17 | Basse | Un même dépôt ETH peut couvrir plusieurs offres | Accepté (comportement voulu) |
| 18 | Basse | Un NFT envoyé directement au contrat par `transferFrom` serait bloqué | Accepté (documenté) |
| 19 | Basse | L'administrateur peut mettre en pause sans limite de durée | Accepté (multisig recommandé) |
| 20 | Basse | Offres et messages publics via l'API | Accepté (par conception) |
| 21 | Info | 29 alertes « high » de `npm audit` dans les bibliothèques de wallets | Analysé, voir détail |
| 22 | À vérifier | Privy en lecture seule : connexion du wallet sans compte | Non testable ici |

**Smart contract** : aucune faille trouvée. Le contrat n'a pas été modifié par cet audit. Il reste couvert par 61 tests (100 % des branches), dont des attaques de réentrance, de rejeu inter-chaînes et de signature malléable. Un audit externe reste indispensable avant Mainnet.

---

## Détail

### 1. Fenêtre de connexion impossible à cliquer (Haute, corrigé)
**Constat** : l'en-tête et le contenu de la page avaient le même niveau d'empilement (`z-10`). La fenêtre de connexion, placée dans l'en-tête, s'affichait sous le contenu : « MetaMask » était visible mais pas cliquable.
**Correction** : en-tête en `z-30` (`Header.tsx`).
**Vérification** : test navigateur « 1. Connexion MetaMask », qui échouait avant la correction et passe depuis.

### 2. Historique en échec avec les RPC gratuits (Haute, corrigé)
**Constat** : les journaux d'événements étaient demandés par tranches de 50 000 blocs. Les offres gratuites d'Alchemy et des autres fournisseurs limitent fortement cette plage : sur Sepolia ou Mainnet, l'historique et la synchronisation après un échange auraient échoué.
**Correction** : la plage est divisée par deux à chaque refus, et la valeur acceptée est mémorisée (`history.ts`).
**Vérification** : faux RPC limité à 50 blocs placé devant la blockchain locale, puis 314 blocs relus. Le RPC a refusé 10 requêtes, le serveur s'est adapté et a retrouvé l'historique complet (3 échanges, 5 événements). La suite navigateur complète passe aussi à travers ce faux RPC.

### 3. NFT brûlés invisibles (Haute, corrigé)
**Constat** : la galerie parcourait les numéros de 1 à `totalSupply()`. Dans les collections ERC721A (OpenSea Studio), `totalSupply()` **diminue** quand des NFT sont brûlés : les derniers numéros sortaient de la galerie et ne pouvaient plus être troqués via le site. C'est particulièrement important si la collection prévoit des mécanismes de burn.
**Correction** : `COLLECTION_MAX_SUPPLY` est prioritaire s'il est défini (recommandé : nombre total de NFT mintés). Sinon, le site sonde au-delà de `totalSupply()` jusqu'à 50 numéros consécutifs inexistants (`tokens.ts`).
**Vérification** : `totalSupply()` forcé de 18 à 12 sur la blockchain locale. Le site affiche toujours les 18 NFT, jusqu'au n°18.

### 4. Corps de requête illimité (Haute, corrigé)
**Constat** : les routes POST lisaient le corps sans limite de taille. Un attaquant pouvait envoyer des requêtes énormes et saturer la mémoire du serveur. Par ailleurs, zod 3 présentait une faille connue d'épuisement mémoire.
**Correction** : lecture plafonnée à 32 Ko (`readJson` dans `http.ts`), erreur 413 au-delà ; zod mis à jour en 4.6.7.
**Vérification** : un corps de 100 Ko reçoit « Request body too large » et un JSON invalide « Invalid JSON body ». Tous les tests passent avec zod 4.

### 5. Versions de React (Moyenne, corrigé)
**Constat** : Next.js 15.5.29 contient bien les correctifs de la faille critique React2Shell (CVE-2025-66478, corrigée en 15.5.7) et des failles suivantes. En revanche, les paquets `react` et `react-dom` étaient en 19.1.0, antérieure aux versions corrigées (19.1.4 et plus).
**Correction** : `react` et `react-dom` en 19.1.10, en restant sur la ligne 19.1 testée avec Next.js 15.
**Vérification** : build et toutes les suites de tests repassés.

### 6. Amplification RPC (Moyenne, corrigé)
**Constat** : `GET /api/offers`, appelé sans authentification, relisait l'état on-chain de jusqu'à 50 offres (3 lectures chacune) **à chaque appel**. Quelques visiteurs ou un script suffisaient à épuiser le quota d'un RPC gratuit.
**Correction** : chaque offre est relue au plus une fois toutes les 15 secondes dans les listes. Les vérifications de sécurité (contre-offre, refus), la page de détail et la synchronisation après transaction relisent toujours la chaîne (`refreshStatus(…, true)`).

### 7. « Mes NFT » coûteux (Moyenne, corrigé)
**Constat** : pour une collection non ERC721Enumerable, chaque affichage des NFT d'un wallet relisait le propriétaire de **tous** les NFT de la collection.
**Correction** : le cache est utilisé s'il est cohérent avec `balanceOf` (lu en direct). Sinon, une relecture complète est faite.

### 8. Filtres par attribut bloquants (Moyenne, corrigé)
**Constat** : le premier filtre par attribut téléchargeait les métadonnées de toute la collection dans la requête elle-même. Avec 2 000 NFT sur IPFS, cela pouvait prendre plus d'une minute et dépasser le délai maximal d'un hébergeur.
**Correction** : les filtres utilisent les métadonnées déjà chargées, dont le chargement complet se fait en tâche de fond. La galerie affiche « Loading traits: X of Y NFTs indexed » et se rafraîchit toute seule tant que ce n'est pas fini.

### 9. Téléchargements IPFS en rafale (Moyenne, corrigé)
**Correction** : au plus 8 téléchargements simultanés (`mapLimit`).
**Recommandation** : utiliser une passerelle IPFS dédiée (Pinata, Filebase…) via `IPFS_GATEWAY` : `ipfs.io` est lente et limite les requêtes.

### 10. SSRF via les métadonnées (Moyenne, corrigé)
**Constat** : le serveur téléchargeait toute adresse renvoyée par `tokenURI`, y compris `http://` et les adresses internes (`localhost`, `169.254.169.254`, réseaux privés). Le risque est limité tant que la collection est de confiance, mais un contrat modifiable pourrait viser l'infrastructure de l'hébergeur.
**Correction** : hors démonstration locale, seules les adresses publiques en HTTPS sont acceptées, sans redirection, et la réponse est limitée à 256 Ko.
**Vérification** : en mode Mainnet lecture seule, des métadonnées annoncées sur `http://localhost` sont refusées.

### 11. Privy bloqué sans explication (Moyenne, corrigé)
**Constat** : si Privy ne répond pas (App ID erroné, domaine non autorisé dans le tableau de bord Privy, réseau coupé), le bouton restait sur « Loading… » indéfiniment.
**Correction** : après 12 secondes, le bouton affiche « Login unavailable, retry », avec une explication au survol.

### 12. Limitation de débit contournable (Moyenne, atténué)
**Constat** : l'IP du client était lue dans `X-Forwarded-For`, que n'importe qui peut falsifier si le site n'est pas derrière un proxy de confiance. Le compteur est en mémoire, donc propre à chaque instance.
**Correction** : priorité aux en-têtes posés par l'hébergeur (`x-vercel-forwarded-for`, `x-real-ip`).
**Reste à faire en production** : un service de limitation partagé (Upstash Redis gratuit, ou le pare-feu de Vercel).

### 13. Fil des contre-offres (Moyenne, corrigé)
**Constat** : la page d'une offre chargeait toutes les offres pour trouver ses réponses. C'était lent, et faux au-delà de 500 offres avec Supabase (limite de la requête).
**Correction** : filtre `parentId` directement dans le stockage (fichier et Supabase).

### 14. Petits montants affichés « 0 » (Basse, corrigé)
**Correction** : `formatEth` garde assez de décimales pour ne jamais arrondir un montant non nul à 0. Couvert par un test unitaire.

### 15. Signatures rejouables 10 minutes (Basse, accepté)
Les messages signés pour refuser une offre ou masquer une offre (modération) restent valables 10 minutes. Les rejouer ne fait que répéter la même action sur la même offre : sans conséquence. À durcir par un nonce si de nouvelles actions signées sont ajoutées.

### 16. Content-Security-Policy (Basse, à faire)
Les en-têtes `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy` et `Permissions-Policy` sont en place. La CSP n'est pas encore définie, car elle doit autoriser précisément Privy (iframe `auth.privy.io`), WalletConnect et les passerelles d'images. À configurer et tester avec l'App ID Privy réel avant la mise en production.

### 17. Dépôt partagé entre offres (Basse, accepté)
Un dépôt ETH peut couvrir plusieurs offres : la première exécutée le consomme et les suivantes échouent proprement (« InsufficientDeposit »). Le site affiche alors « The author's ETH deposit no longer covers the added ETH » et désactive le bouton d'acceptation.

### 18. NFT envoyé directement au contrat (Basse, accepté)
`safeTransferFrom` vers le contrat échoue (il n'accepte pas les NFT), mais un `transferFrom` non sécurisé y bloquerait un NFT définitivement. Ajouter une fonction de récupération donnerait à l'administrateur un pouvoir sur des NFT, ce qui est contraire au principe « aucun dépôt ». Ce choix est documenté.

### 19. Pause sans limite (Basse, accepté)
L'administrateur peut suspendre les échanges, mais pas toucher aux fonds : retraits et annulations restent toujours possibles. Recommandation : owner = multisig Safe (déjà dans la checklist Mainnet).

### 20. Données publiques (Basse, accepté)
Les offres, signatures comprises, et leurs messages sont lisibles via l'API. C'est sans risque, car chaque offre désigne son destinataire et lui seul peut l'exécuter. À indiquer aux utilisateurs : les messages ne sont pas privés.

### 21. `npm audit` (Info, analysé)
29 alertes « high » à l'exécution, toutes **indirectes**, dans les bibliothèques de wallets (WalletConnect, MetaMask SDK, Coinbase, Privy) :
- `ws`, via viem et ces SDK : bibliothèque WebSocket. Le site n'utilise que des connexions HTTP ;
- `postcss` : uniquement à la compilation, corrigé dans Next.js 16 ;
- `decode-uri-component` et `query-string`, dans WalletConnect : déni de service côté navigateur sur des liens piégés.

La correction automatique proposée (`npm audit fix --force`) rétrograderait Privy et wagmi vers des versions anciennes et casserait le site. **Ne pas l'exécuter.** Il faut suivre les mises à jour de Privy et de wagmi, qui embarqueront les correctifs.

### 22. Privy en lecture seule (à vérifier)
En lecture seule, le site connecte le wallet avec `connectWallet()`, sans connexion de compte Privy, pour ne demander aucune signature. La documentation de Privy ne garantit pas clairement que wagmi reçoit alors l'adresse sans session Privy. Ce point doit être testé avec l'App ID réel. Si l'adresse n'apparaît pas, il faudra passer à `login()`, qui ajoute une signature de connexion (SIWE) sans transaction.

---

## Comment tout a été revérifié après les corrections

| Suite | Résultat |
|---|---|
| Contrat (`forge test`) | 61/61 |
| Unitaires (`npm test`) | 8/8 |
| Navigateur, démonstration (`npm run test:e2e`) | 11/11, y compris à travers un RPC limité à 50 blocs |
| Intégration API (`npm run test:integration`) | 28/28 |
| Mainnet lecture seule (`npm run test:e2e:readonly`) | 5/5 |

**Non testé ici, faute d'accès réseau** : la fenêtre de connexion Privy (serveurs Privy injoignables depuis mon environnement), la vraie collection sur Mainnet.

**Note pour la compilation** : depuis l'ajout de Privy, `npm run build` demande environ 2,5 Go de mémoire. Si un PC en manque, lancer `$env:NODE_OPTIONS="--max-old-space-size=4096"` dans PowerShell avant `npm run build`.
