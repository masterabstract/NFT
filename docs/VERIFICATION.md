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
| 3 | Création d'offres multi-dragons par traits ou dragon précis | E « 3-4-5-6 » (2 contre 1 par trait, aperçu de traits combinés), E « 5b » (dragon précis), E « 12 » (2 contre 3 mixte), E « 3b. Contre-offre », I (aperçus, création, doublon, rejets) | Offre publiée ; rejets serveur : signature modifiée, description qui ne correspond pas à l'empreinte signée, empreinte inventée, dragon non détenu ou donné deux fois, offre vide, plus de 10 dragons, destinataire qui n'a pas les dragons demandés, autre collection, dépôt insuffisant, doublon | Vérifier sur le vrai site les valeurs et effectifs des 4 traits |
| 4 | Tout détenteur des dragons demandés peut accepter | E « 7-8 » (Bob et Carol voient l'offre, Carol accepte), E « 7b » (sans les dragons : pas d'acceptation), I « Tableau de bord », I « fits », C `test_AnyHolderOfTheSetCanAccept`, C `test_TwoForOne`, C `test_OneForThreeMixedCriteria`, C `test_TwoFromSameSet`, C `test_TenForOneWorks`, C `test_RevertTokenNotInSet`, C `test_RevertProofForAnotherToken`, C `test_RevertSameDragonForTwoSlots`, C fuzz `testFuzz_OnlySetMembersAccepted`, U (répartition d'un dragon par ligne), I (preuves refusées on-chain, doublon refusé) | Le contrat refuse tout dragon hors de l'ensemble signé, même avec une vraie preuve d'un autre dragon, et refuse qu'un dragon serve deux fois | - |
| 4 bis | Vente contre ETH seul, achat avec ETH déposé | I « Vente », I « Achat », C `test_SaleForEthOnly`, C `test_BuyOrderWithDeposit` | Soldes vérifiés au wei près | - |
| 4 ter | Une carte par espèce, numéro = # du jeton | E « 2 » (16 cartes, mes dragons regroupés), E « 12 » (×3 puis choix de deux dragons précis), lecture seule « Numéro affiché » | Les dragons signés sont bien ceux cochés | - |
| 5 | Compensation ETH | E « 3-4-5-6 » (demandée), E « 5b » (ajoutée via dépôt), C fuzz `testFuzz_FeesAreExact` | Soldes vérifiés au wei près, gas compris | - |
| 6 | Signature sécurisée | E « 3-4-5-6 » (contenu EIP-712 inspecté), U (hash = calcul du contrat), C (signature d'une autre clé, offre modifiée, signature malléable, rejeu autre chaîne / autre contrat, ERC-1271) | Domaine lié au réseau et au contrat ; toute modification invalide la signature | - |
| 7 | Exécution atomique | E « 7-8 », C `test_AtomicRevertIfMakerRejectsEth`, C invariant « le contrat ne détient jamais de NFT », F | Si un seul transfert échoue, rien ne bouge | - |
| 8 | Commissions : 0,001 ETH + 1 % de l'ETH | E « 7-8 », E « 5b », E « 10 » (0,0039 ETH pour 3 échanges), C `test_EthFeeIsOnePercentRoundedDown`, C fuzz `testFuzz_FeesAreExact`, C invariants, C `test_RevertOverpayment`, I trésorerie | Soldes vérifiés au wei près : le receveur d'ETH touche 99 %, la trésorerie 0,001 ETH + 1 % | - |
| 9 | Annulations et expirations | E « 9a » (refus d'une contre-offre puis annulation on-chain), I « Une offre ouverte ne se refuse pas », E « 9b » (annuler toutes), E « 9c » (expiration), C (annulation, nonce, expiration incluse, après échéance) | Statuts relus sur la chaîne ; le contrat refuse l'exécution | - |
| 10 | Historique vérifiable | E « 10 », page `/historique` et `/historique/tx/[hash]` | Historique lu dans les événements du contrat (pas en base) ; page de vérification qui relit le reçu et décode les transferts de NFT | Sur Sepolia : vérifier les liens Etherscan |

## Transactions réelles et simulations

- **Sepolia (réseau de test)** : aucune transaction n'est simulée. Avant d'envoyer une exécution ou une annulation, le site fait une **vérification préalable en lecture seule** (`eth_call`) pour éviter de payer du gas pour une offre devenue invalide. Ce n'est pas une transaction simulée : la vraie transaction est ensuite toujours envoyée par le wallet et sa confirmation est attendue sur la chaîne.
- **Démonstration locale** et **copie locale de Mainnet** : blockchain anvil sur ton ordinateur, clairement signalée par un bandeau doré permanent. Les comptes de test, le wallet de test des E2E et l'usurpation de détenteurs (copie de Mainnet) n'existent que là.
- **Mainnet** : bloqué dans le site (`src/lib/chains.ts`) et dans les scripts de déploiement. Rien n'est déployé sans ton autorisation explicite.

## Mode Mainnet lecture seule

Suite `npm run test:e2e:readonly` (8 scénarios, dont les espèces lues dans le trait `species` d'une doublure d'OpenSea), testée sur une chaîne locale qui se présente comme Mainnet (chainId 1), avec une doublure ERC-721 à l'adresse officielle :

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
