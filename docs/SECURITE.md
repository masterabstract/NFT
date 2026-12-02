# Modèle de sécurité de Troc721

## Principe : le contrat est la seule source de vérité

Le site web et la base de données ne servent qu'à **afficher** et à **transporter** des offres signées. Une donnée fausse côté serveur ne peut rien voler : au moment de l'exécution, `TrocExchange.executeOffer` revérifie tout.

| Règle métier | Où elle est garantie |
|---|---|
| Une seule collection, des deux côtés | `COLLECTION` immuable + champ `collection` signé |
| ERC-721 uniquement | `IERC721.safeTransferFrom` |
| NFT jamais déposés | Le contrat ne fait que `transferFrom(propriétaire, destinataire)` ; invariant testé : le contrat ne détient jamais de NFT |
| Atomicité | Une seule transaction EVM : la moindre erreur annule tout (testé) |
| Commission exacte de 0,001 ETH | `FEE` constante, `msg.value == takerEth + FEE` exigé (pas de surplus), invariant testé |
| Pas de pourcentage | Aucune autre retenue dans le code |
| Propriété et autorisations | `ownerOf` + `isApprovedForAll`/`getApproved` vérifiés pour chaque NFT |
| Signature | EIP-712, `SignatureChecker` (EOA + wallets intelligents ERC-1271), rejet des signatures malléables |
| Expiration | `block.timestamp <= expiry` |
| Annulation | `cancelOffer` (une offre) ou `cancelAllOffers` (nonce) |
| Double exécution | `isFilled[hash]` |
| Rejeu inter-chaînes ou inter-contrats | Domaine EIP-712 avec `chainId` et adresse du contrat |
| Réentrance | `nonReentrant` + effets avant interactions (attaques testées) |
| Trésorerie | Modifiable seulement par l'owner (`Ownable2Step`), jamais l'adresse zéro ; les commissions ne peuvent aller qu'à la trésorerie |
| Fonds des utilisateurs | L'owner ne peut pas toucher aux dépôts ; retrait et annulation possibles même en pause |

## Points d'attention connus

- **Refuser n'est pas annuler.** Un refus est un statut hors chaîne. Comme seul le destinataire peut exécuter une offre adressée, c'est sans risque ; l'auteur peut tout de même annuler on-chain pour une garantie totale.
- **Autorisation globale.** `setApprovalForAll` donne au contrat le droit de déplacer vos NFT de **cette collection**, mais uniquement via une offre que vous avez signée. Le tableau de bord permet de la retirer.
- **Dépôt ETH du maker.** Pour offrir de l'ETH, le maker le dépose à l'avance (retirable à tout moment). S'il le retire, ses offres avec compensation deviennent inexécutables (testé).
- **Clés de test.** Les clés privées présentes dans `scripts/integration.ts` et `LocalSetup.s.sol` sont les clés **publiques par défaut d'anvil**, connues de tous. Ne jamais les utiliser sur un vrai réseau.
- **Pas d'audit externe.** Les tests couvrent 100 % des branches du contrat, mais un audit professionnel est indispensable avant tout Mainnet.

## Côté serveur

- Aucune clé privée ni phrase de récupération n'est jamais demandée ni stockée.
- OpenSea sert **uniquement à l'affichage** (noms, images, attributs). La propriété des NFT est toujours lue sur la blockchain, et le contrat la revérifie à l'exécution. Seules les images en HTTPS venant d'OpenSea sont gardées.
- Secrets (`RPC_URL`, `SUPABASE_SERVICE_ROLE_KEY`) uniquement côté serveur (modules `server-only`).
- Toute entrée est validée (zod), la signature revérifiée, la propriété relue on-chain.
- Les changements de statut sont relus sur la blockchain (`/sync`), jamais crus sur parole.
- Refus et modération exigent une signature de message horodatée (10 min).
- Supabase : RLS activée sans politique, la clé publique `anon` ne peut rien lire ni écrire.
- Limitation de débit par route et par IP (en mémoire : à remplacer par un service dédié en production multi-instances).
