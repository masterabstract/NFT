# Pocket Dragons Swap : place de troc NFT pour une seule collection Ethereum

Pocket Dragons Swap permet d'échanger des NFT ERC-721 d'**une seule collection** directement de wallet à wallet, sur **Ethereum uniquement**. Depuis la **version 3** du contrat, les échanges sont **libres en quantité** et se font **par traits** :

- l'auteur d'une offre donne **de 0 à 10 dragons précis** et demande **de 0 à 10 dragons**. Chaque dragon demandé est soit **un dragon précis** (#137), soit **n'importe quel dragon ayant les traits choisis** : Species, Origin, Outfit Color, Tier, seuls ou combinés (par exemple « Species: Acid + Outfit Color: Water »). 2 contre 1, 1 contre 3, 3 contre 1 : aucune règle de quantité. Un complément en ETH peut être demandé ou ajouté (d'un seul côté). Puis il **signe** l'offre (gratuit, aucun NFT ne bouge) ;
- **toute personne qui détient de quoi remplir chaque ligne demandée** (un dragon différent par ligne) peut accepter, en choisissant ses dragons. Elle peut aussi faire une contre-offre, qui n'est alors adressée qu'à l'auteur ;
- à l'acceptation, le contrat `TrocExchange` vérifie tout, **y compris que chaque dragon reçu correspond à ce que l'auteur a signé**, et échange tous les dragons et l'ETH **dans une seule transaction**. Si une seule vérification échoue, rien ne se passe ;
- il n'y a **plus de liste officielle d'espèces** à enregistrer par l'administrateur : chaque offre porte sa propre liste signée (voir §8) ;
- cas particuliers permis : vendre des dragons contre de l'ETH seulement, ou proposer de l'ETH (déposé) contre des dragons ;
- **commissions**, versées à la trésorerie : **0,001 ETH fixe** par échange réussi, payé par la personne qui accepte, **plus 1 % de l'ETH ajouté** à l'échange s'il y en a, retenu sur l'ETH reçu (exemple : 0,1 ETH demandé, l'auteur touche 0,099 ETH). Ces deux montants sont des constantes du contrat : personne ne peut les modifier après le déploiement ;
- l'historique est lu **directement sur la blockchain** et chaque transaction peut être vérifiée ;
- la galerie affiche **une carte par espèce** (pas chaque NFT), et tes dragons sont regroupés par espèce (« You own ×2 ») ; pour proposer, tu ouvres une espèce et tu coches un ou plusieurs dragons ;
- le **numéro affiché** d'un dragon est **# suivi de son numéro de jeton** (#137) ;
- **l'interface du site est en anglais** (ce guide reste en français) ;
- **connexion avec Privy** : MetaMask et autres wallets, WalletConnect, ou e-mail avec wallet intégré.

**Collection officielle** : `0x49a102A0c04723739F601C158b5d13920aB59D4D` sur Ethereum Mainnet.
**Sur Mainnet**, le site est en lecture seule tant que les échanges ne sont pas ouverts volontairement (double verrou : `NEXT_PUBLIC_MAINNET_TRADING=true` et l'adresse du contrat déployé). Le porteur du projet a autorisé le déploiement Mainnet le 2 décembre 2026, sans passer par Sepolia : la marche à suivre est au §6 bis.


## Sommaire

1. [Les quatre environnements](#1-les-quatre-environnements)
2. [Ce qui a été testé](#2-ce-qui-a-été-testé)
3. [Installation sous Windows](#3-installation-sous-windows)
4. [Démonstration locale](#4-démonstration-locale)
4 bis. [Voir la vraie collection sur Mainnet (lecture seule)](#4-bis-voir-la-vraie-collection-sur-mainnet-lecture-seule)
4 ter. [Activer la connexion Privy](#4-ter-activer-la-connexion-privy)
5. [Copie locale de Mainnet avec la collection officielle](#5-copie-locale-de-mainnet-avec-la-collection-officielle)
6. [Déployer sur Sepolia](#6-déployer-sur-sepolia)
6 bis. [Déployer sur Mainnet (vraies transactions)](#6-bis-déployer-sur-mainnet-vraies-transactions)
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
| Contrat v3 : unitaires (1 contre 1, 2 contre 1, 1 contre 3, 10 contre 1, par trait, dragon précis, vente et achat contre ETH), attaques, commissions, fuzz | `forge test` | 70/70 |
| Contrat : invariants (milliers d'actions aléatoires) | `forge test` | 3/3 |
| Site : hash EIP-712 (tableaux), libellés, répartition d'un dragon par ligne | `npm test` | 21/21 |
| Intégration : API + vraies transactions locales | `npm run test:integration` | 49/49 |
| **Navigateur de bout en bout** | `npm run test:e2e` | 15/15 |
| Répétition du mode Mainnet réel (chaîne locale qui se présente comme Mainnet, vrai script de déploiement) | `bash web/e2e-mainnet/rehearsal.sh`, puis `npm run test:e2e:mainnet` | 4/4 |
| Mode Mainnet lecture seule (doublure OpenSea) | `bash e2e-readonly/fake-mainnet.sh`, puis `npm run test:e2e:readonly` | 8/8 |
| Copie de Mainnet | `npm run test:fork` | **non relancé** en version 3 (compile, mais pas exécuté : Mainnet injoignable depuis mon environnement) |

La correspondance précise entre les 10 priorités et les tests est dans **`docs/VERIFICATION.md`**.

**Pas encore testé, à faire de ton côté** :
- la **vraie collection officielle** sur une copie de Mainnet (§5) : je ne peux pas joindre Mainnet depuis mon environnement ;
- l'extension **MetaMask réelle** et **WalletConnect** sur téléphone. Les tests navigateur utilisent un wallet de test qui se comporte comme MetaMask (détection EIP-6963, connexion, changement de réseau, signatures réelles) ;
- **Supabase** (le code est prêt, y compris la recherche « offres que je peux accepter » ; le stockage testé est le fichier local) ;
- les **vrais traits de Pocket Dragons** (Species, Origin, Outfit Color, Tier) : testés avec une collection de test qui porte les mêmes noms de traits. Vérifie sur ton site que les listes déroulantes de « Build a trade » affichent les bonnes valeurs et les bons effectifs ;
- le **registre de transfert de la collection** : la collection de test n'en a pas. Sur Mainnet, l'équipe Pocket Dragons doit autoriser le contrat (voir §6 ter) ;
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
7. Dans `web/.env.local` (modèle : `.env.example`) : `SPECIES_TRAIT` si le trait ne s'appelle pas `species`, `NEXT_PUBLIC_CHAIN_ID=11155111`, les deux adresses, `RPC_URL`, `EXCHANGE_DEPLOY_BLOCK` (bloc de déploiement, visible sur Etherscan), `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` (gratuit sur https://cloud.reown.com).
8. **Hébergement** (Vercel par exemple) : crée un projet Supabase gratuit, exécute `web/supabase/schema.sql` dans l'éditeur SQL, puis renseigne `SUPABASE_URL` et `SUPABASE_SERVICE_ROLE_KEY` dans les variables **serveur** de l'hébergeur.

Diagnostic à tout moment : http://localhost:3000/api/status (réseau, collection, contrat, mode de lecture) et http://localhost:3000/api/traits (traits et valeurs détectés).

> **Nouvelle version du contrat** : les échanges multi-dragons par traits changent le contrat (version 3). Un contrat version 2 ne fonctionne plus avec le site : il faut redéployer (voir §6 ter) et réexécuter `web/supabase/schema.sql`.

## 6 bis. Déployer sur Mainnet (vraies transactions)

Choix du porteur du projet : **ton wallet personnel est à la fois administrateur et trésorerie**, la commission fixe de 0,001 ETH est payée par la personne qui accepte, et 1 % de l'ETH échangé est retenu sur l'ETH reçu. Conseil : un wallet **dédié** au site (idéalement sur une clé Ledger ou Trezor), pas celui de tous les jours. L'administration pourra être transférée plus tard à un Safe (`transferOwnership` puis `acceptOwnership`).

Ce qui a été répété en local avant (chaîne qui se présente comme Mainnet, vrai script de déploiement) : le script refuse sans confirmation, refuse une autre collection, déploie ; puis offre, acceptation, commission versée à la trésorerie, historique (`bash web/e2e-mainnet/rehearsal.sh`, puis `npm run test:e2e:mainnet` : 4/4 en version 3).

**Coût indicatif** (frais de réseau, payés par ton wallet) : déploiement environ 2,15 millions de gas, soit environ 0,004 ETH à 2 gwei et 0,04 ETH à 20 gwei . Prévois environ **0,02 ETH** sur le wallet, et vérifie le prix du gas sur https://etherscan.io/gastracker avant.

### Étape 1 : préparer le wallet dans Foundry (sans clé en clair)

Dans PowerShell, dans le dossier du projet complet (celui de `nft-troc.zip`, qui contient `contracts/lib`) :
```powershell
cast wallet import troc-admin --interactive
```
Colle la clé privée du wallet dédié **dans ton terminal uniquement** (jamais dans un fichier ni dans une conversation), puis choisis un mot de passe. Elle est stockée chiffrée. Pour afficher l'adresse :
```powershell
cast wallet address --account troc-admin
```

### Étape 2 : simuler, puis déployer

Remplace `TA_CLE` par ta clé Alchemy (gratuite sur https://dashboard.alchemy.com, application « Ethereum Mainnet ») et `TON_ADRESSE` par l'adresse affichée ci-dessus.
```powershell
cd contracts
forge build
$env:CONFIRM_MAINNET="JE-DEPLOIE-SUR-MAINNET"
$env:COLLECTION_ADDRESS="0x49a102A0c04723739F601C158b5d13920aB59D4D"
$env:TREASURY_ADDRESS="TON_ADRESSE"
$env:OWNER_ADDRESS="TON_ADRESSE"
$RPC="https://eth-mainnet.g.alchemy.com/v2/TA_CLE"

# 1) Simulation : rien n'est envoye, le cout estime s'affiche
forge script script/Deploy.s.sol --rpc-url $RPC --account troc-admin

# 2) Deploiement reel (demande le mot de passe du wallet)
forge script script/Deploy.s.sol --rpc-url $RPC --account troc-admin --broadcast
```
Note l'adresse affichée après « TrocExchange deploye : ». Sur https://etherscan.io, ouvre cette adresse et note le numéro de bloc de création.

### Étape 3 : Supabase (stockage des offres, obligatoire)

1. Crée un projet gratuit sur https://supabase.com.
2. Menu **SQL Editor** : colle le contenu de `web/supabase/schema.sql`, clique **Run**.
3. Menu **Project Settings > API** : copie la **Project URL** et la clé **service_role** (secrète).

### Étape 4 : variables Vercel

Dans Vercel, **Settings > Environment Variables**, ajoute ou modifie (modèle complet : `web/.env.mainnet.example`) :

| Variable | Valeur |
|---|---|
| `NEXT_PUBLIC_CHAIN_ID` | `1` |
| `NEXT_PUBLIC_MAINNET_TRADING` | `true` |
| `NEXT_PUBLIC_EXCHANGE_ADDRESS` | l'adresse du contrat déployé |
| `EXCHANGE_DEPLOY_BLOCK` | le numéro de bloc de création |
| `SUPABASE_URL` | la Project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | la clé service_role |
| `RPC_URL` | `https://eth-mainnet.g.alchemy.com/v2/TA_CLE` |
| `NEXT_PUBLIC_RPC_URL` | `https://ethereum-rpc.publicnode.com` (jamais ta clé Alchemy ici) |
| `OPENSEA_API_KEY` | ta clé OpenSea **corrigée** |

Puis **Deployments > ⋯ > Redeploy** (les variables `NEXT_PUBLIC_` ne s'appliquent qu'après un nouveau build).

### Étape 5 : vérifier, puis ouvrir

1. Ouvre `https://ton-site.vercel.app/api/status`. Tu dois voir `"env":"mainnet"`, `"tradingEnabled":true`, `"exchange":{..."consistent":true}`, `"storage":"supabase"`, `"opensea":{"enabled":true,"lastError":null}`. Si une valeur diffère, ne va pas plus loin et envoie-moi ce texte.
2. **Premier échange de test** entre deux de tes propres wallets, sans ETH ajouté : un dragon contre un dragon précis. Vérifie sur Etherscan que les deux dragons ont changé de main et que 0,001 ETH est arrivé sur le contrat (bouton **Pay out fees** pour le verser à ta trésorerie).
3. En cas de problème : bouton **Pause trading** dans Admin. Les échanges s'arrêtent, mais chacun peut toujours annuler ses offres et retirer son dépôt.

## 6 ter. Passer à la version 3 (échanges multi-dragons par traits)

Le contrat version 2 (`0x2590ea410c8beBeC8D04aEA83265044dF08BF789`) ne connaît que l'échange 1 contre 1 par espèce. La version 3 est un **nouveau contrat, à une nouvelle adresse**. Étapes, dans cet ordre :

1. **Déployer** la version 3 exactement comme au §6 bis (étapes 1 à 3, même commande `forge script script/Deploy.s.sol` avec `CONFIRM_MAINNET`), puis la **vérifier sur Etherscan**. Note la nouvelle adresse et le numéro de bloc.
2. **Demander à l'équipe Pocket Dragons d'autoriser la NOUVELLE adresse** dans le registre de transfert de la collection. Sans cette autorisation, toute acceptation échoue avec l'erreur `0x1de5204e` (voir plus bas), comme avec la version 2.
3. **Supabase** : SQL Editor, coller tout `web/supabase/schema.sql`, Run. Les anciennes offres (version 2) sont supprimées : elles ne pourraient de toute façon plus être exécutées par le nouveau contrat.
4. **Vercel** : remplacer `NEXT_PUBLIC_EXCHANGE_ADDRESS` et `EXCHANGE_DEPLOY_BLOCK`, puis Redeploy.
5. Vérifier `/api/status` (`"consistent":true`), puis faire un échange de test entre deux de tes wallets.

Il n'y a **plus d'étape « Register species »** : rien à enregistrer dans le contrat.

**Le contrat actuel est-il encore bloqué par la collection ?** La collection Pocket Dragons utilise le registre de transfert d'OpenSea. Tant que l'équipe n'a pas autorisé le contrat d'échange, la collection refuse les transferts qu'il fait, avec l'erreur `0x1de5204e` (`UnauthorizedTransfer`). Pour vérifier sans rien dépenser, dans PowerShell (remplace `TON_RPC` par ton URL Alchemy, `TON_WALLET` par un wallet qui possède le dragon `ID` et qui a déjà autorisé le contrat pour ce dragon) :

```powershell
cast call 0x49a102A0c04723739F601C158b5d13920aB59D4D "transferFrom(address,address,uint256)" TON_WALLET TON_WALLET ID --from ADRESSE_DU_CONTRAT --rpc-url TON_RPC
```

Réponse `0x` : la collection autorise le contrat. Erreur contenant `0x1de5204e` : il est toujours bloqué. Cet appel est une simulation : aucune transaction n'est envoyée.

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

**Signer une offre** : le maker autorise le contrat pour **chacun** des dragons qu'il donne (`approve`, un par un, jamais toute la collection), puis signe un message EIP-712 lisible dans le wallet (collection, dragons donnés, empreintes des dragons demandés, montants, expiration). Aucun transfert.

**Comment le contrat vérifie les dragons reçus** : les traits sont des métadonnées (hors blockchain). Pour chaque ligne demandée, le site calcule la liste des numéros qui correspondent (un seul numéro pour un dragon précis, tous les dragons ayant les traits choisis sinon) et en fait un **arbre de Merkle**. Son « empreinte » (racine) est **signée par l'auteur** dans l'offre. Quand quelqu'un accepte, il fournit pour chaque ligne un dragon et une petite preuve que ce numéro figure dans la liste : le contrat la vérifie, refuse toute preuve fausse et refuse qu'un même dragon serve deux fois. Le serveur ne fait que fabriquer les listes et les preuves, il ne peut pas faire recevoir à l'auteur autre chose que ce qu'il a signé. La liste est **figée au moment de la signature** : si les traits d'un dragon changent ensuite, l'offre continue d'accepter exactement les dragons de la liste d'origine.

**Compensation ETH**
- *Je demande X ETH* : payé par le taker au moment d'accepter (`X + 0,001 ETH`). L'auteur reçoit X moins 1 %.
- *J'ajoute X ETH* : le maker n'étant pas présent à l'exécution, il dépose X ETH sur le contrat avant de signer. Ce dépôt reste à lui et se retire à tout moment (onglet « Dépôt et sécurité »). Seul l'ETH est déposé, jamais les NFT.

**Contre-offre** : nouvelle offre signée par quelqu'un qui pouvait accepter l'offre d'origine, adressée **uniquement** à son auteur (préremplie : je donne les dragons qui remplissent sa demande, je demande précisément les dragons qu'il proposait, ETH inversé ; tout reste modifiable).

**Annuler** : `cancelOffer` (une offre) ou `cancelAllOffers` (toutes). Transactions on-chain, définitives.

**Refuser** : uniquement pour une offre adressée à un wallet précis (contre-offre). Statut hors chaîne, signé par le destinataire. Une offre ouverte à tous ne se refuse pas : elle reste disponible pour les autres.

**Expiration** : choisie à la création (24 h à 30 jours), vérifiée par le contrat avec l'heure de la blockchain.

**Historique** : `/historique` lit les événements `OfferExecuted`, `OfferCancelled` et `AllOffersCancelled` du contrat. `/historique/tx/<hash>` relit le reçu de la transaction et contrôle : succès, bon contrat, nombre de dragons transférés, commission exacte, montant ETH.

**Administration** (owner du contrat) : pause et reprise, trésorerie, versement des commissions, masquage d'offres abusives. La pause n'empêche jamais un utilisateur d'annuler ou de retirer son dépôt.

## 9. Mainnet : ce qui a été fait et ce qui reste conseillé

- [x] Autorisation explicite du porteur du projet (2 décembre 2026) ; verrous de `Deploy.s.sol` et du site remplacés par une confirmation obligatoire et un double verrou.
- [x] Répétition générale locale du déploiement et d'un échange complet (`npm run test:e2e:mainnet`, 4/4 en version 3).
- [ ] Choix assumé du porteur : pas de Sepolia, pas d'audit externe, wallet personnel comme owner au lieu d'un Safe.
- [ ] Conseillé : un premier échange de petite valeur entre deux de tes wallets, puis seulement ouvrir au public.
- [ ] Conseillé plus tard : transférer l'administration à un Safe, audit externe.

## 10. Limites connues

- 10 dragons au plus de chaque côté d'une offre.
- Une demande par traits est figée à la signature : un dragon dont les traits changent après coup reste accepté (ou refusé) selon la liste d'origine.
- Les traits utilisables sont Species, Origin, Outfit Color et Tier (variable serveur `TRADE_TRAITS` pour en changer).
- Lecture des propriétaires : jusqu'à 10 000 NFT par défaut, plus rapide si la collection est ERC721Enumerable. Au-delà, brancher un indexeur.
- Limitation de débit en mémoire : suffisante pour une instance, pas pour plusieurs.

Les **NFT sont affichés depuis OpenSea** (noms, images, attributs) quand `OPENSEA_API_KEY` est définie, sur Mainnet. Les **propriétaires restent lus sur la blockchain**, par sécurité. Chaque fiche NFT a un lien « View on OpenSea ».

Voir aussi `docs/AUDIT.md` (audit technique complet), `docs/SECURITE.md` et `docs/VERIFICATION.md`.
