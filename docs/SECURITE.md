# Modèle de sécurité de Pocket Dragons Swap

## Principe : le contrat est la seule source de vérité

Le site web et la base de données ne servent qu'à **afficher** et à **transporter** des offres signées. Une donnée fausse côté serveur ne peut rien voler : au moment de l'exécution, `TrocExchange.executeOffer` revérifie tout.

| Règle métier | Où elle est garantie |
|---|---|
| Une seule collection, des deux côtés | `COLLECTION` immuable + champ `collection` signé |
| ERC-721 uniquement | `IERC721.safeTransferFrom` |
| NFT jamais déposés | Le contrat ne fait que `transferFrom(propriétaire, destinataire)` ; invariant testé : le contrat ne détient jamais de NFT |
| Atomicité | Une seule transaction EVM : la moindre erreur annule tout (testé) |
| Commission fixe exacte de 0,001 ETH | `FEE` constante, `msg.value == takerEth + FEE` exigé (pas de surplus), invariant testé |
| Commission de 1 % sur l'ETH échangé | `ETH_FEE_BPS = 100` constante (non modifiable), retenue sur l'ETH reçu, arrondie à l'inférieur (jamais plus de 1 %) ; invariant testé : commissions = 0,001 ETH x échanges + 1 % de l'ETH échangé, rien d'autre |
| Propriété et autorisations | `ownerOf` + `isApprovedForAll`/`getApproved` vérifiés pour les deux dragons |
| Espèce du dragon reçu | Racine de Merkle de l'espèce **signée par l'auteur** + `isSpeciesRoot` (liste officielle, owner) + preuve vérifiée par `MerkleProof` (feuille doublement hachée, preuve de 32 éléments maximum). Testé : autre espèce, preuve d'un autre dragon, preuve vide, racine non enregistrée ou retirée, racine modifiée après signature |
| 1 contre 1 | Un `makerTokenId` et un `takerTokenId`, jamais identiques |
| Signature | EIP-712, `SignatureChecker` (EOA + wallets intelligents ERC-1271), rejet des signatures malléables |
| Expiration | `block.timestamp <= expiry` |
| Annulation | `cancelOffer` (une offre) ou `cancelAllOffers` (nonce) |
| Double exécution | `isFilled[hash]` |
| Rejeu inter-chaînes ou inter-contrats | Domaine EIP-712 avec `chainId` et adresse du contrat |
| Réentrance | `nonReentrant` + effets avant interactions (attaques testées) |
| Trésorerie | Modifiable seulement par l'owner (`Ownable2Step`), jamais l'adresse zéro ; les commissions ne peuvent aller qu'à la trésorerie |
| Fonds des utilisateurs | L'owner ne peut pas toucher aux dépôts ; retrait et annulation possibles même en pause |

## Points d'attention connus

- **Confiance dans la liste des espèces.** Le contrat ne lit pas les métadonnées : il fait confiance aux empreintes enregistrées par l'owner. Un owner malveillant pourrait enregistrer une fausse liste (par exemple « Ember » contenant un dragon d'une autre espèce). Garde-fous : chaque enregistrement émet un événement public `SpeciesRegistered(root, label, tokenCount)` que chacun peut recouper avec les métadonnées publiques ; l'auteur signe l'empreinte exacte, donc un changement ultérieur de la liste ne peut jamais lui faire recevoir autre chose que ce qu'il a signé ; le site affiche « Not registered » si l'empreinte calculée à partir des métadonnées ne correspond pas. En production, l'owner doit être un multisig.

- **Refuser n'est pas annuler.** Un refus (possible seulement pour une offre adressée à un wallet précis) est un statut hors chaîne. Comme seul ce wallet peut l'exécuter, c'est sans risque ; l'auteur peut tout de même annuler on-chain pour une garantie totale.
- **Offre ouverte à toute une espèce.** Par conception, n'importe quel détenteur de l'espèce peut l'accepter à tout moment avant l'expiration, avec le dragon de son choix dans cette espèce. Si l'auteur tient à un dragon précis de l'espèce, ce n'est pas le bon outil.
- **Autorisation globale.** `setApprovalForAll` donne au contrat le droit de déplacer vos NFT de **cette collection**, mais uniquement via une offre que vous avez signée. Le tableau de bord permet de la retirer.
- **Dépôt ETH du maker.** Pour offrir de l'ETH, le maker le dépose à l'avance (retirable à tout moment). S'il le retire, ses offres avec compensation deviennent inexécutables (testé).
- **Clés de test.** Les clés privées présentes dans `scripts/integration.ts` et `LocalSetup.s.sol` sont les clés **publiques par défaut d'anvil**, connues de tous. Ne jamais les utiliser sur un vrai réseau.
- **Pas d'audit externe.** Un audit professionnel est indispensable avant tout Mainnet, d'autant que la version 2 (espèces) est récente.

## Côté serveur

- Aucune clé privée ni phrase de récupération n'est jamais demandée ni stockée.
- OpenSea sert **uniquement à l'affichage** (noms, images, attributs). La propriété des NFT est toujours lue sur la blockchain, et le contrat la revérifie à l'exécution. Seules les images en HTTPS venant d'OpenSea sont gardées.
- Secrets (`RPC_URL`, `SUPABASE_SERVICE_ROLE_KEY`) uniquement côté serveur (modules `server-only`).
- Toute entrée est validée (zod), la signature revérifiée, la propriété relue on-chain.
- Les changements de statut sont relus sur la blockchain (`/sync`), jamais crus sur parole.
- Refus et modération exigent une signature de message horodatée (10 min).
- Supabase : RLS activée sans politique, la clé publique `anon` ne peut rien lire ni écrire.
- Limitation de débit par route et par IP (en mémoire : à remplacer par un service dédié en production multi-instances).
