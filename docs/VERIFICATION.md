# Matrice de vérification

Chaque priorité du cahier des charges, le test automatisé qui la couvre, et ce qui reste à vérifier à la main.

Légende des suites :
- **C** : tests du contrat (`cd contracts && forge test`)
- **U** : tests unitaires du site (`cd web && npm test`)
- **I** : intégration API + vraies transactions locales (`npm run test:integration`)
- **E** : navigateur de bout en bout, un utilisateur qui clique (`npm run test:e2e`)
- **F** : copie locale de Mainnet avec la collection officielle (`npm run test:fork`)

| # | Priorité | Tests automatisés | Preuve vérifiée | Reste à faire à la main |
|---|---|---|---|---|
| 1 | Connexion MetaMask | E « 1. Connexion MetaMask », E « 1b. Mauvais réseau » | Wallet détecté sous le nom MetaMask via EIP-6963, connexion demandée, changement de réseau demandé à la connexion, actions bloquées si l'utilisateur change de réseau ensuite | Essai avec l'extension MetaMask réelle et WalletConnect sur téléphone (projectId requis) |
| 2 | NFT détenus par le wallet | E « 2. NFT du wallet », I « GET /api/tokens… », I « Recherche par numéro et filtre d'attribut », F | La liste affichée est comparée à `ownerOf` lu sur la chaîne ; lecture via Multicall3 (même chemin que Sepolia/Mainnet) ; collection officielle lue sur la copie de Mainnet | Lancer **F** avec un vrai RPC Mainnet |
| 3 | Création d'offres par espèce | E « 3-4-5-6 », E « 3b. Contre-offre », I (création, doublon, rejets) | Offre publiée, rejets serveur (signature modifiée, dragon non détenu, espèce inconnue ou retirée, destinataire sans l'espèce, autre collection, dépôt insuffisant, doublon) | - |
| 4 | Espèce contre espèce, tout détenteur peut accepter | E « 7-8 » (Bob et Carol voient l'offre, Carol accepte), E « 7b » (sans l'espèce : pas d'acceptation), I « Tableau de bord », C `test_AnyHolderOfSpeciesCanAccept`, C `test_RevertTokenNotInRequestedSpecies`, C `test_RevertProofForAnotherToken`, C fuzz `testFuzz_OnlySpeciesMembersAccepted`, I (preuves refusées on-chain) | Le contrat refuse tout dragon hors de l'espèce, même avec une vraie preuve d'un autre dragon | Vérifier sur le vrai site que les 16 espèces et leurs effectifs sont justes |
| 4 bis | Liste officielle des espèces | E « 11. Admin » (retrait puis réenregistrement), I « Retrait d'une espèce », C `test_RegisterSpeciesOnlyOwner`, C `test_RevertRevokedSpecies`, U (format des arbres = OpenZeppelin), I (racines du site = racines enregistrées) | Seul l'owner modifie la liste ; une espèce retirée rend ses offres inexécutables | - |
| 4 ter | Une carte par espèce, numéro = rang de rareté | E « 2 » (16 cartes, mes dragons regroupés), E « 12 » (×2 puis choix du dragon précis), lecture seule « Numéro affiché » (#1 424 via OpenSea), U (format du numéro) | Le dragon signé est bien celui choisi parmi plusieurs de la même espèce | Vérifier sur le vrai site que le jeton 137 affiche #1 424 |
| 5 | Compensation ETH | E « 3-4-5-6 » (demandée), E « 5b » (ajoutée via dépôt), C fuzz `testFuzz_FeeIsAlwaysFixed` | Soldes vérifiés au wei près, gas compris | - |
| 6 | Signature sécurisée | E « 3-4-5-6 » (contenu EIP-712 inspecté), U (hash = calcul du contrat), C (signature d'une autre clé, offre modifiée, signature malléable, rejeu autre chaîne / autre contrat, ERC-1271) | Domaine lié au réseau et au contrat ; toute modification invalide la signature | - |
| 7 | Exécution atomique | E « 7-8 », C `test_AtomicRevertIfMakerRejectsEth`, C invariant « le contrat ne détient jamais de NFT », F | Si un seul transfert échoue, rien ne bouge | - |
| 8 | Commissions : 0,001 ETH + 1 % de l'ETH | E « 7-8 », E « 5b », E « 10 » (0,0039 ETH pour 3 échanges), C `test_EthFeeIsOnePercentRoundedDown`, C `test_NoEthMeansOnlyFixedFee`, C invariant `invariant_FeesExactlyFixedPerTrade`, C `test_RevertOverpayment`, I trésorerie | Soldes vérifiés au wei près : le receveur d'ETH touche 99 %, la trésorerie 0,001 ETH + 1 % | - |
| 9 | Annulations et expirations | E « 9a » (refus d'une contre-offre puis annulation on-chain), I « Une offre ouverte ne se refuse pas », E « 9b » (annuler toutes), E « 9c » (expiration), C (annulation, nonce, expiration incluse, après échéance) | Statuts relus sur la chaîne ; le contrat refuse l'exécution | - |
| 10 | Historique vérifiable | E « 10 », page `/historique` et `/historique/tx/[hash]` | Historique lu dans les événements du contrat (pas en base) ; page de vérification qui relit le reçu et décode les transferts de NFT | Sur Sepolia : vérifier les liens Etherscan |

## Transactions réelles et simulations

- **Sepolia (réseau de test)** : aucune transaction n'est simulée. Avant d'envoyer une exécution ou une annulation, le site fait une **vérification préalable en lecture seule** (`eth_call`) pour éviter de payer du gas pour une offre devenue invalide. Ce n'est pas une transaction simulée : la vraie transaction est ensuite toujours envoyée par le wallet et sa confirmation est attendue sur la chaîne.
- **Démonstration locale** et **copie locale de Mainnet** : blockchain anvil sur ton ordinateur, clairement signalée par un bandeau doré permanent. Les comptes de test, le wallet de test des E2E et l'usurpation de détenteurs (copie de Mainnet) n'existent que là.
- **Mainnet** : bloqué dans le site (`src/lib/chains.ts`) et dans les scripts de déploiement. Rien n'est déployé sans ton autorisation explicite.

## Mode Mainnet lecture seule

Suite `npm run test:e2e:readonly` (7 scénarios, dont les espèces lues dans le trait `species` d'une doublure d'OpenSea), testée sur une chaîne locale qui se présente comme Mainnet (chainId 1), avec une doublure ERC-721 à l'adresse officielle :

- bandeau « view only », navigation réduite à la galerie ;
- galerie, fiche NFT et recherche par numéro sur la collection officielle, propriétaires recoupés on-chain ;
- wallet connecté : ses NFT s'affichent, **aucune** demande de signature ni de transaction n'est faite ;
- toutes les pages d'échange sont fermées ;
- l'API refuse toute opération d'échange (503) et la remise à zéro de démonstration est introuvable (404).

Le verrou est triple : `config.ts` (`READ_ONLY`, contrat d'échange forcé à vide sur Mainnet), `actions.ts` (toute signature ou transaction refusée) et le serveur (`requireAddresses` renvoie 503).

## Collection officielle

`0x49a102A0c04723739F601C158b5d13920aB59D4D` (Ethereum Mainnet).

- Elle n'existe pas sur Sepolia : la démonstration Sepolia utilise une collection de test.
- **Vérifié ici** : les scripts de la copie de Mainnet (`local:fork`, `test:fork`) fonctionnent, testés avec une doublure ERC-721 placée à cette adresse.
- **Pas encore vérifié** (mon environnement ne peut pas joindre Mainnet) : le comportement de la vraie collection. `npm run test:fork` le vérifie en deux minutes, voir README §5.
