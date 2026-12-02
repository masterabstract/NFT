# Troc721 : place de troc NFT pour une seule collection Ethereum

Troc721 permet d'échanger des NFT ERC-721 d'**une seule collection** directement de wallet à wallet, sur **Ethereum uniquement** :

- l'auteur d'une offre choisit ce qu'il donne, ce qu'il veut et un éventuel complément en ETH, puis **signe** l'offre (gratuit, aucun NFT ne bouge) ;
- l'autre partie l'accepte, fait une contre-offre ou la refuse ;
- à l'acceptation, le contrat `TrocExchange` vérifie tout et échange tous les NFT et l'ETH **dans une seule transaction**. Si une seule vérification échoue, rien ne se passe ;
- chaque échange réussi prélève **exactement 0,001 ETH**, versé à une trésorerie configurable. Aucun pourcentage ;
- l'historique est lu **directement sur la blockchain** et chaque transaction peut être vérifiée ;
- **l'interface du site est en anglais** (ce guide reste en français) ;
- **connexion avec Privy** : MetaMask et autres wallets, WalletConnect, ou e-mail avec wallet intégré.

**Collection officielle** : `0x49a102A0c04723739F601C158b5d13920aB59D4D` sur Ethereum Mainnet.
**Sur Mainnet, le site est en lecture seule** : il affiche la vraie collection, mais aucun échange, aucune signature et aucune transaction ne sont possibles. Rien ne sera déployé sur Mainnet sans autorisation explicite.

> Nom « Troc721 » provisoire.

## Sommaire

1. [Les quatre environnements](#1-les-quatre-environnements)
2. [Ce qui a été testé](#2-ce-qui-a-été-testé)
3. [Installation sous Windows](#3-installation-sous-windows)
4. [Démonstration locale](#4-démonstration-locale)
4 bis. [Voir la vraie collection sur Mainnet (lecture seule)](#4-bis-voir-la-vraie-collection-sur-mainnet-lecture-seule)
4 ter. [Activer la connexion Privy](#4-ter-activer-la-connexion-privy)
5. [Copie locale de Mainnet avec la collection officielle](#5-copie-locale-de-mainnet-avec-la-collection-officielle)
6. [Déployer sur Sepolia](#6-déployer-sur-sepolia)
7. [Lancer les tests](#7-lancer-les-tests)
8. [Fonctionnement détaillé](#8-fonctionnement-détaillé)
9. [Mainnet : checklist avant validation](#9-mainnet--checklist-avant-validation)
10. [Limites connues](#10-limites-connues)

---

## 1. Les quatre environnements

Un bandeau en haut de chaque page indique toujours où l'on se trouve.

| Environnement | Blockchain | Collection | Transactions | Bandeau |
|---|---|---|---|---|
| **Démonstration locale** | anvil sur ton PC | collection de test (mint libre) | simulées localement | doré : « Environnement de démonstration » |
| **Copie locale de Mainnet** | anvil qui recopie Ethereum Mainnet | **collection officielle** | simulées localement, rien n'est envoyé sur Mainnet | doré : « Environnement de démonstration » |
| **Sepolia** | réseau de test Ethereum | collection de test (la collection officielle n'existe pas sur Sepolia) | **réelles**, avec de l'ETH de test sans valeur | sombre : « Ethereum Sepolia (testnet) » |
| **Mainnet, lecture seule** | Ethereum Mainnet | **collection officielle** | **aucune** : échanges fermés, signatures et transactions bloquées | gris : « Ethereum Mainnet, view only » |

Sur Sepolia, aucune transaction n'est simulée. Avant une exécution ou une annulation, le site fait seulement une vérification préalable en lecture seule (`eth_call`), pour éviter de payer du gas pour une offre devenue invalide. La vraie transaction est ensuite toujours envoyée par le wallet et sa confirmation attendue. Détails dans `docs/VERIFICATION.md`.

## 2. Ce qui a été testé

| Suite | Commande | Résultat |
|---|---|---|
| Contrat : unitaires, attaques, fuzz | `forge test` | 58/58 |
| Contrat : invariants (milliers d'actions aléatoires) | `forge test` | 3/3 |
| Couverture du contrat | `forge coverage` | 100 % des branches |
| Site : hash EIP-712, formats ETH | `npm test` | 8/8 |
| Intégration : API + vraies transactions locales | `npm run test:integration` | 28/28 |
| **Navigateur de bout en bout, un scénario par priorité** | `npm run test:e2e` | 11/11, stable sur plusieurs lancements |
| Mode Mainnet lecture seule (testé sur une chaîne locale qui se présente comme Mainnet) | `npm run test:e2e:readonly` | 5/5 |
| Copie de Mainnet (outillage, testé avec une doublure à l'adresse officielle) | `npm run test:fork` | 8/8 |

La correspondance précise entre les 10 priorités et les tests est dans **`docs/VERIFICATION.md`**.

**Pas encore testé, à faire de ton côté** :
- la **vraie collection officielle** sur une copie de Mainnet (§5) : je ne peux pas joindre Mainnet depuis mon environnement ;
- l'extension **MetaMask réelle** et **WalletConnect** sur téléphone. Les tests navigateur utilisent un wallet de test qui se comporte comme MetaMask (détection EIP-6963, connexion, changement de réseau, signatures réelles) ;
- **Supabase** (le code est prêt ; le stockage testé est le fichier local) ;
- le **déploiement Sepolia** réel (§6).

## 3. Installation sous Windows

Installe, dans cet ordre :

1. **Node.js 22 LTS** : https://nodejs.org (bouton LTS).
2. **Git for Windows** : https://git-scm.com/download/win (options par défaut). Il installe « Git Bash », le terminal à utiliser pour toutes les commandes ci-dessous.
3. **Foundry** : dans **Git Bash** :
   ```bash
   curl -L https://foundry.paradigm.xyz | bash
   ```
   Ferme et rouvre Git Bash, puis :
   ```bash
   foundryup
   forge --version
   ```
4. **MetaMask** dans ton navigateur : https://metamask.io

Dézippe le projet (par exemple dans `C:\Projets\nft-troc`), puis dans Git Bash :

```bash
cd /c/Projets/nft-troc/contracts
# Seulement si le dossier contracts/lib est absent (copie venant de GitHub) :
forge install foundry-rs/forge-std OpenZeppelin/openzeppelin-contracts@v5.1.0 --no-git
forge build
forge test

cd ../web
npm install
npm test
```

## 4. Démonstration locale

Deux terminaux Git Bash.

**Terminal 1** : la blockchain locale.
```bash
anvil
```

**Terminal 2** : déploiement et site.
```bash
cd /c/Projets/nft-troc/web
npm run local:up
npm run dev
```
`local:up` installe Multicall3, déploie une collection de test et le contrat d'échange, distribue 6 NFT de test aux comptes 1, 2 et 3 d'anvil et écrit `web/.env.local`. Ouvre http://localhost:3000.

**Avec MetaMask** : ajoute un réseau « Anvil » (RPC `http://127.0.0.1:8545`, chainId `31337`, symbole ETH), puis importe le compte 1 d'anvil avec sa clé privée affichée au démarrage d'anvil. Ces clés sont **publiques et sans valeur**, à n'utiliser que là. Un second profil de navigateur avec le compte 2 joue l'autre partie.

## 4 bis. Voir la vraie collection sur Mainnet (lecture seule)

C'est la façon la plus simple de voir **tes vrais NFT** dans le site. Rien n'est déployé et aucune transaction n'est possible.

1. Crée une clé gratuite sur https://alchemy.com (application « Ethereum Mainnet ») et copie son URL.
2. Dans PowerShell :
   ```powershell
   cd C:\Projets\nft-troc\web
   Copy-Item .env.mainnet-readonly.example .env.local
   notepad .env.local
   ```
   Remplis au minimum `OPENSEA_API_KEY` (recommandé, gratuit sur https://opensea.io/settings/developer) et `COLLECTION_MAX_SUPPLY`. Chaque variable y est expliquée. Enregistre et ferme.

   **Alchemy n'est pas obligatoire** : `RPC_URL` est préremplie avec un RPC public gratuit sans compte. Alchemy reste plus fiable si le site a beaucoup de visiteurs. Privy ne remplace pas le RPC : il gère la connexion des visiteurs, pas la lecture de la blockchain par le serveur.
3. Lance le site :
   ```powershell
   npm run build
   npm run start
   ```
   Ouvre http://localhost:3000. Le bandeau gris « Ethereum Mainnet, view only » s'affiche, avec la galerie de ta collection (numéros, images, attributs, détenteurs). La première ouverture peut prendre un moment, le temps de lire toute la collection.
4. Diagnostic : http://localhost:3000/api/status doit indiquer `"chainId":1` et `"isOfficial":true`.
5. Facultatif, test automatique : `npm run test:e2e:readonly` (site lancé, avec `$env:RPC_URL` défini sur ta clé Alchemy dans la même fenêtre).

**Pour revenir à la démonstration locale** : relance `anvil`, puis `npm run local:up` (il réécrit `.env.local`), puis `npm run build`.

## 4 ter. Activer la connexion Privy

Sans App ID Privy, le site fonctionne en mode provisoire (bandeau gris) : seuls les wallets de navigateur comme MetaMask peuvent se connecter.

1. Crée un compte sur https://dashboard.privy.io, puis une application (type « Web », réseau « Ethereum »).
2. Dans le tableau de bord, sous **Login methods**, active **Wallet** et **Email**.
3. Sous **Settings** (domaines autorisés), ajoute `http://localhost:3000`, puis plus tard l'adresse de ton site en ligne.
4. Copie l'**App ID** et ajoute-le dans `web\.env.local` :
   ```
   NEXT_PUBLIC_PRIVY_APP_ID=ton_app_id
   ```
   L'App ID est public : ce n'est pas un secret.
5. Relance `npm run build`, puis `npm run start` (ou `npm run dev`).

Comportement :
- **Échanges ouverts** (Sepolia, démonstration) : connexion complète Privy, par wallet ou par e-mail. Les comptes e-mail reçoivent un wallet intégré.
- **Mainnet lecture seule** : Privy connecte seulement le wallet, sans connexion de compte, donc sans aucune signature.

Si le bouton affiche « Login unavailable, retry », l'App ID est erroné ou le domaine n'est pas autorisé dans le tableau de bord Privy.

**Mémoire** : depuis l'ajout de Privy, le build demande environ 2,5 Go. En cas d'erreur de mémoire, tape `$env:NODE_OPTIONS="--max-old-space-size=4096"` avant `npm run build`.

## 5. Copie locale de Mainnet avec la collection officielle

C'est le seul moyen de tester la vraie collection sans toucher à Mainnet.

1. Crée une clé RPC gratuite sur https://alchemy.com (application « Ethereum Mainnet »).
2. **Terminal 1** :
   ```bash
   anvil --fork-url https://eth-mainnet.g.alchemy.com/v2/TA_CLE --chain-id 31337
   ```
   `--chain-id 31337` est indispensable : il empêche que quoi que ce soit puisse être rejoué sur le vrai Mainnet.
3. **Terminal 2** :
   ```bash
   cd /c/Projets/nft-troc/web
   npm run local:fork
   npm run test:fork
   ```
   `test:fork` vérifie que la collection est bien un ERC-721, lit ses détenteurs et ses métadonnées, puis, **dans la copie locale uniquement**, prend deux NFT réels chez leurs détenteurs et les troque via le contrat. S'il échoue à l'étape « Troc atomique », la collection bloque probablement les transferts par un contrat tiers (filtre d'opérateurs) : il faudra en parler avant d'aller plus loin.
4. `npm run dev` pour voir le site avec les vrais NFT de la collection.

## 6. Déployer sur Sepolia

Tout est gratuit, aucun vrai ETH n'est utilisé. La collection officielle n'existant pas sur Sepolia, on y déploie une **collection de test**.

1. **ETH de test** : récupère du Sepolia ETH sur un faucet (par exemple https://cloud.google.com/application/web3/faucet/ethereum/sepolia).
2. **RPC** : clé Alchemy gratuite (application « Ethereum Sepolia »).
3. **Wallet de déploiement, sans clé privée en clair** :
   ```bash
   cast wallet import deployer --interactive
   ```
   Colle la clé d'un wallet **dédié aux tests**. Elle est stockée chiffrée par un mot de passe, jamais en clair dans un fichier.
4. Dans `contracts/`, copie `.env.example` en `.env`, remplis `SEPOLIA_RPC_URL`, puis `source .env`.
5. **Collection de test** :
   ```bash
   MINT_TO=<ton_adresse> MINT_AMOUNT=10 forge script script/DeployTestCollection.s.sol \
     --rpc-url $SEPOLIA_RPC_URL --account deployer --broadcast
   ```
6. **Contrat d'échange** :
   ```bash
   COLLECTION_ADDRESS=<adresse_collection_de_test> TREASURY_ADDRESS=<tresorerie> OWNER_ADDRESS=<ton_adresse> \
   forge script script/Deploy.s.sol --rpc-url $SEPOLIA_RPC_URL --account deployer --broadcast
   ```
   Le script refuse Mainnet, et le contrat refuse toute adresse qui n'est pas un ERC-721.
7. Dans `web/.env.local` (modèle : `.env.example`) : `NEXT_PUBLIC_CHAIN_ID=11155111`, les deux adresses, `RPC_URL`, `EXCHANGE_DEPLOY_BLOCK` (bloc de déploiement, visible sur Etherscan), `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` (gratuit sur https://cloud.reown.com).
8. **Hébergement** (Vercel par exemple) : crée un projet Supabase gratuit, exécute `web/supabase/schema.sql` dans l'éditeur SQL, puis renseigne `SUPABASE_URL` et `SUPABASE_SERVICE_ROLE_KEY` dans les variables **serveur** de l'hébergeur.

Diagnostic à tout moment : http://localhost:3000/api/status (réseau, collection, contrat, mode de lecture).

## 7. Lancer les tests

```bash
cd contracts && forge test                 # contrat
cd ../web && npm test                      # unitaires
```

**Navigateur de bout en bout** (anvil lancé, rien d'autre) :
```bash
npx playwright install chromium            # une seule fois
npm run local:up && npm run build
npm run test:e2e
```
La suite remet elle-même la blockchain locale à zéro à chaque lancement.

**Intégration API** (sur une blockchain neuve) : `npm run local:up`, `npm run build`, `npm run start` dans un terminal, puis `npm run test:integration` dans un autre. Le dernier test inonde volontairement l'API pour vérifier la limitation de débit : attendre une minute avant de relancer d'autres tests.

## 8. Fonctionnement détaillé

**Signer une offre** : le maker autorise une fois le contrat (`setApprovalForAll`) puis signe un message EIP-712 lisible dans le wallet (collection, NFT, montants, expiration). Aucune transaction.

**Compensation ETH**
- *Je demande X ETH* : payé par le taker au moment d'accepter (`X + 0,001 ETH`).
- *J'ajoute X ETH* : le maker n'étant pas présent à l'exécution, il dépose X ETH sur le contrat avant de signer. Ce dépôt reste à lui et se retire à tout moment (onglet « Dépôt et sécurité »). Seul l'ETH est déposé, jamais les NFT.

**Contre-offre** : nouvelle offre signée par le destinataire, rôles inversés, liée à l'offre d'origine.

**Annuler** : `cancelOffer` (une offre) ou `cancelAllOffers` (toutes). Transactions on-chain, définitives.

**Refuser** : statut hors chaîne, signé par le destinataire. Pour une garantie absolue, l'auteur annule ensuite on-chain.

**Expiration** : choisie à la création (24 h à 30 jours), vérifiée par le contrat avec l'heure de la blockchain.

**Historique** : `/historique` lit les événements `OfferExecuted`, `OfferCancelled` et `AllOffersCancelled` du contrat. `/historique/tx/<hash>` relit le reçu de la transaction et contrôle : succès, bon contrat, nombre de NFT transférés, commission exacte, montant ETH.

**Administration** (owner du contrat) : pause et reprise, trésorerie, versement des commissions, masquage d'offres abusives. La pause n'empêche jamais un utilisateur d'annuler ou de retirer son dépôt.

## 9. Mainnet : checklist avant validation

- [ ] `npm run test:fork` réussi avec la vraie collection.
- [ ] Audit externe du contrat.
- [ ] Owner = multisig Safe, trésorerie = adresse contrôlée.
- [ ] Tests complets sur Sepolia avec plusieurs wallets réels (MetaMask, WalletConnect mobile).
- [ ] Supabase en production, limitation de débit adaptée.
- [ ] Ton **autorisation explicite**, puis modification volontaire de `contracts/script/Deploy.s.sol` et `web/src/lib/chains.ts`, qui bloquent Mainnet aujourd'hui.

## 10. Limites connues

- 20 NFT maximum par côté (limite de gas).
- Au moins un NFT de chaque côté (troc pur, pas de vente NFT contre ETH seul).
- Les NFT demandés doivent appartenir à un seul détenteur.
- Lecture des propriétaires : jusqu'à 10 000 NFT par défaut, plus rapide si la collection est ERC721Enumerable. Au-delà, brancher un indexeur.
- Limitation de débit en mémoire : suffisante pour une instance, pas pour plusieurs.

Les **NFT sont affichés depuis OpenSea** (noms, images, attributs) quand `OPENSEA_API_KEY` est définie, sur Mainnet. Les **propriétaires restent lus sur la blockchain**, par sécurité. Chaque fiche NFT a un lien « View on OpenSea ».

Voir aussi `docs/AUDIT.md` (audit technique complet), `docs/SECURITE.md` et `docs/VERIFICATION.md`.
