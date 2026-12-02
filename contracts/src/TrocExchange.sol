// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {ERC165Checker} from "@openzeppelin/contracts/utils/introspection/ERC165Checker.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";

/// @title TrocExchange (v2 : echanges par espece)
/// @notice Troc 1 contre 1 de NFT ERC-721 d'UNE SEULE collection : l'auteur (maker) donne un NFT
///         precis et demande N'IMPORTE QUEL NFT d'une espece donnee. Tout detenteur d'un NFT de cette
///         espece peut accepter. Les NFT restent dans les wallets jusqu'a l'execution.
/// @dev    Les especes sont des metadonnees hors chaine. Pour que le CONTRAT les verifie, l'administrateur
///         enregistre pour chaque espece la racine de Merkle de la liste de ses tokenIds (format
///         OpenZeppelin StandardMerkleTree, feuille = keccak256(bytes.concat(keccak256(abi.encode(tokenId))))).
///         A l'execution, le taker fournit son tokenId et la preuve qu'il appartient a l'espece demandee.
///         L'auteur signe la racine exacte : un changement ulterieur du registre ne peut donc jamais lui
///         faire recevoir une autre espece ; une racine retiree rend simplement l'offre inexecutable.
contract TrocExchange is EIP712, ReentrancyGuard, Pausable, Ownable2Step {
    // ---------------------------------------------------------------------
    // Constantes
    // ---------------------------------------------------------------------

    /// @notice Commission fixe prelevee sur chaque echange reussi : exactement 0,001 ETH (payee par le taker).
    uint256 public constant FEE = 0.001 ether;

    /// @notice Commission proportionnelle sur l'ETH echange : 1 % (100 points de base sur 10 000),
    ///         RETENUE sur l'ETH recu (le payeur paie le montant de l'offre, le receveur touche 99 %).
    ///         Constante : personne, pas meme l'owner, ne peut la modifier apres deploiement.
    uint256 public constant ETH_FEE_BPS = 100;
    uint256 private constant BPS = 10_000;

    /// @notice Profondeur maximale d'une preuve (2^32 NFT : largement suffisant, borne le gas).
    uint256 public constant MAX_PROOF_LENGTH = 32;

    bytes32 public constant OFFER_TYPEHASH = keccak256(
        "Offer(address collection,address maker,address taker,uint256 makerTokenId,bytes32 speciesRoot,uint256 makerEth,uint256 takerEth,uint256 expiry,uint256 nonce,uint256 salt)"
    );

    /// @notice Unique collection autorisee des deux cotes de chaque echange.
    IERC721 public immutable COLLECTION;

    // ---------------------------------------------------------------------
    // Types
    // ---------------------------------------------------------------------

    struct Offer {
        address collection; // doit etre egale a COLLECTION (visible dans la signature)
        address maker; // signataire, donne makerTokenId
        address taker; // address(0) = tout detenteur de l'espece ; sinon seul ce wallet (contre-offre)
        uint256 makerTokenId; // NFT precis donne par le maker
        bytes32 speciesRoot; // espece demandee (racine de Merkle enregistree)
        uint256 makerEth; // ETH donne par le maker (pris sur son depot)
        uint256 takerEth; // ETH demande au taker (paye via msg.value)
        uint256 expiry; // timestamp unix d'expiration (inclus)
        uint256 nonce; // doit etre egal a nonces[maker]
        uint256 salt; // aleatoire, rend chaque offre unique
    }

    // ---------------------------------------------------------------------
    // Etat
    // ---------------------------------------------------------------------

    address public treasury;
    uint256 public accruedFees;
    mapping(address => uint256) public deposits;
    mapping(address => uint256) public nonces;
    mapping(bytes32 => bool) public isFilled;
    mapping(bytes32 => bool) public isCancelled;

    /// @notice Racines d'especes enregistrees par l'administrateur (liste officielle).
    mapping(bytes32 => bool) public isSpeciesRoot;

    // ---------------------------------------------------------------------
    // Evenements
    // ---------------------------------------------------------------------

    event OfferExecuted(
        bytes32 indexed offerHash,
        address indexed maker,
        address indexed taker,
        uint256 makerTokenId,
        uint256 takerTokenId,
        bytes32 speciesRoot,
        uint256 makerEth,
        uint256 takerEth,
        uint256 fee,
        uint256 ethFee
    );
    event OfferCancelled(bytes32 indexed offerHash, address indexed maker);
    event AllOffersCancelled(address indexed maker, uint256 newNonce);
    event Deposited(address indexed user, uint256 amount);
    event Withdrawn(address indexed user, uint256 amount);
    event FeesWithdrawn(address indexed treasury, uint256 amount);
    event TreasuryUpdated(address indexed previousTreasury, address indexed newTreasury);
    /// @notice Le libelle (ex. "Ember") permet a chacun de recouper la racine avec les metadonnees publiques.
    event SpeciesRegistered(bytes32 indexed root, string label, uint256 tokenCount);
    event SpeciesRevoked(bytes32 indexed root);

    // ---------------------------------------------------------------------
    // Erreurs
    // ---------------------------------------------------------------------

    error ZeroAddress();
    error NotERC721();
    error WrongCollection();
    error OfferExpired();
    error InvalidSignature();
    error OfferAlreadyFilled();
    error OfferIsCancelled();
    error InvalidNonce();
    error NotOfferMaker();
    error TakerNotAllowed();
    error MakerCannotTake();
    error UnknownSpecies();
    error InvalidSpeciesProof();
    error SameToken();
    error BothSidesEth();
    error NotTokenOwner(uint256 tokenId, address expectedOwner);
    error NotApproved(uint256 tokenId, address owner);
    error IncorrectEthValue(uint256 expected, uint256 received);
    error InsufficientDeposit(uint256 required, uint256 available);
    error EthTransferFailed();
    error DirectEthNotAccepted();
    error NothingToWithdraw();
    error ZeroAmount();
    error LengthMismatch();

    // ---------------------------------------------------------------------
    // Construction
    // ---------------------------------------------------------------------

    constructor(address collection_, address treasury_, address owner_) EIP712("TrocExchange", "2") Ownable(owner_) {
        if (collection_ == address(0) || treasury_ == address(0) || owner_ == address(0)) revert ZeroAddress();
        if (!ERC165Checker.supportsInterface(collection_, type(IERC721).interfaceId)) revert NotERC721();
        COLLECTION = IERC721(collection_);
        treasury = treasury_;
        emit TreasuryUpdated(address(0), treasury_);
    }

    // ---------------------------------------------------------------------
    // Execution
    // ---------------------------------------------------------------------

    /// @notice Accepte une offre en donnant `takerTokenId`, qui doit appartenir a l'espece demandee.
    /// @param proof Preuve de Merkle que takerTokenId figure dans offer.speciesRoot.
    /// @dev msg.value doit etre EXACTEMENT offer.takerEth + FEE. Tout ou rien (atomicite EVM).
    function executeOffer(Offer calldata offer, bytes calldata signature, uint256 takerTokenId, bytes32[] calldata proof)
        external
        payable
        nonReentrant
        whenNotPaused
        returns (bytes32 offerHash)
    {
        address taker = msg.sender;
        offerHash = hashOffer(offer);

        // ---- Verifications ----------------------------------------------------
        if (offer.collection != address(COLLECTION)) revert WrongCollection();
        if (offer.makerEth > 0 && offer.takerEth > 0) revert BothSidesEth();
        if (offer.maker == taker) revert MakerCannotTake();
        if (offer.taker != address(0) && offer.taker != taker) revert TakerNotAllowed();
        if (takerTokenId == offer.makerTokenId) revert SameToken();
        if (block.timestamp > offer.expiry) revert OfferExpired();
        if (isFilled[offerHash]) revert OfferAlreadyFilled();
        if (isCancelled[offerHash]) revert OfferIsCancelled();
        if (offer.nonce != nonces[offer.maker]) revert InvalidNonce();
        if (!SignatureChecker.isValidSignatureNow(offer.maker, _hashTypedDataV4(offerHash), signature)) {
            revert InvalidSignature();
        }

        // Espece : racine officielle ET preuve que le NFT donne par le taker en fait partie.
        if (!isSpeciesRoot[offer.speciesRoot]) revert UnknownSpecies();
        if (proof.length > MAX_PROOF_LENGTH) revert InvalidSpeciesProof();
        if (!MerkleProof.verifyCalldata(proof, offer.speciesRoot, speciesLeaf(takerTokenId))) revert InvalidSpeciesProof();

        uint256 expectedValue = offer.takerEth + FEE;
        if (msg.value != expectedValue) revert IncorrectEthValue(expectedValue, msg.value);

        uint256 available = deposits[offer.maker];
        if (available < offer.makerEth) revert InsufficientDeposit(offer.makerEth, available);

        _checkOwnershipAndApproval(offer.makerTokenId, offer.maker);
        _checkOwnershipAndApproval(takerTokenId, taker);

        // Un seul cote porte de l'ETH (BothSidesEth) : 1 % de ce montant, arrondi a l'inferieur.
        uint256 ethFee = ethFeeOf(offer.makerEth + offer.takerEth);

        // ---- Effets (avant toute interaction externe) --------------------------
        isFilled[offerHash] = true;
        accruedFees += FEE + ethFee;
        if (offer.makerEth > 0) deposits[offer.maker] = available - offer.makerEth;

        // ---- Interactions ---------------------------------------------------------
        COLLECTION.safeTransferFrom(offer.maker, taker, offer.makerTokenId);
        COLLECTION.safeTransferFrom(taker, offer.maker, takerTokenId);
        if (offer.takerEth > 0) _sendEth(offer.maker, offer.takerEth - ethFee);
        if (offer.makerEth > 0) _sendEth(taker, offer.makerEth - ethFee);

        _emitExecuted(offerHash, offer, taker, takerTokenId, ethFee);
    }

    function _emitExecuted(bytes32 offerHash, Offer calldata offer, address taker, uint256 takerTokenId, uint256 ethFee) private {
        emit OfferExecuted(
            offerHash, offer.maker, taker, offer.makerTokenId, takerTokenId, offer.speciesRoot, offer.makerEth, offer.takerEth, FEE, ethFee
        );
    }

    /// @notice Commission de 1 % sur un montant d'ETH echange (arrondie a l'inferieur, au wei pres).
    function ethFeeOf(uint256 amount) public pure returns (uint256) {
        return (amount * ETH_FEE_BPS) / BPS;
    }

    // ---------------------------------------------------------------------
    // Annulations (toujours possibles, meme en pause)
    // ---------------------------------------------------------------------

    function cancelOffer(Offer calldata offer) external {
        if (offer.maker != msg.sender) revert NotOfferMaker();
        bytes32 offerHash = hashOffer(offer);
        if (isFilled[offerHash]) revert OfferAlreadyFilled();
        isCancelled[offerHash] = true;
        emit OfferCancelled(offerHash, msg.sender);
    }

    function cancelAllOffers() external {
        uint256 newNonce = ++nonces[msg.sender];
        emit AllOffersCancelled(msg.sender, newNonce);
    }

    // ---------------------------------------------------------------------
    // Depots ETH (uniquement pour l'ETH ajoute par un maker)
    // ---------------------------------------------------------------------

    function deposit() external payable whenNotPaused {
        if (msg.value == 0) revert ZeroAmount();
        deposits[msg.sender] += msg.value;
        emit Deposited(msg.sender, msg.value);
    }

    function withdraw(uint256 amount) external nonReentrant {
        uint256 bal = deposits[msg.sender];
        if (amount == 0) revert ZeroAmount();
        if (amount > bal) revert InsufficientDeposit(amount, bal);
        deposits[msg.sender] = bal - amount;
        _sendEth(msg.sender, amount);
        emit Withdrawn(msg.sender, amount);
    }

    // ---------------------------------------------------------------------
    // Administration
    // ---------------------------------------------------------------------

    /// @notice Enregistre des especes (racine de Merkle + libelle + nombre de NFT). Owner uniquement.
    function registerSpecies(bytes32[] calldata roots, string[] calldata labels, uint256[] calldata tokenCounts)
        external
        onlyOwner
    {
        if (roots.length != labels.length || roots.length != tokenCounts.length) revert LengthMismatch();
        for (uint256 i; i < roots.length; ++i) {
            if (roots[i] == bytes32(0)) revert UnknownSpecies();
            isSpeciesRoot[roots[i]] = true;
            emit SpeciesRegistered(roots[i], labels[i], tokenCounts[i]);
        }
    }

    /// @notice Retire une espece : les offres qui la demandent deviennent inexecutables (sens sur).
    function revokeSpecies(bytes32 root) external onlyOwner {
        isSpeciesRoot[root] = false;
        emit SpeciesRevoked(root);
    }

    function withdrawFees() external nonReentrant {
        uint256 amount = accruedFees;
        if (amount == 0) revert NothingToWithdraw();
        accruedFees = 0;
        address to = treasury;
        _sendEth(to, amount);
        emit FeesWithdrawn(to, amount);
    }

    function setTreasury(address newTreasury) external onlyOwner {
        if (newTreasury == address(0)) revert ZeroAddress();
        emit TreasuryUpdated(treasury, newTreasury);
        treasury = newTreasury;
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    // ---------------------------------------------------------------------
    // Vues
    // ---------------------------------------------------------------------

    function hashOffer(Offer calldata offer) public pure returns (bytes32) {
        return keccak256(
            abi.encode(
                OFFER_TYPEHASH,
                offer.collection,
                offer.maker,
                offer.taker,
                offer.makerTokenId,
                offer.speciesRoot,
                offer.makerEth,
                offer.takerEth,
                offer.expiry,
                offer.nonce,
                offer.salt
            )
        );
    }

    function offerDigest(Offer calldata offer) external view returns (bytes32) {
        return _hashTypedDataV4(hashOffer(offer));
    }

    function domainSeparator() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    /// @notice Feuille de Merkle d'un tokenId (double hachage : format StandardMerkleTree d'OpenZeppelin).
    function speciesLeaf(uint256 tokenId) public pure returns (bytes32) {
        return keccak256(bytes.concat(keccak256(abi.encode(tokenId))));
    }

    /// @notice Verifie qu'un tokenId appartient a une espece (pour l'interface ; le contrat le refait).
    function isInSpecies(bytes32 root, uint256 tokenId, bytes32[] calldata proof) external view returns (bool) {
        return isSpeciesRoot[root] && proof.length <= MAX_PROOF_LENGTH
            && MerkleProof.verifyCalldata(proof, root, speciesLeaf(tokenId));
    }

    // ---------------------------------------------------------------------
    // Interne
    // ---------------------------------------------------------------------

    function _checkOwnershipAndApproval(uint256 id, address owner_) internal view {
        if (COLLECTION.ownerOf(id) != owner_) revert NotTokenOwner(id, owner_);
        if (!COLLECTION.isApprovedForAll(owner_, address(this)) && COLLECTION.getApproved(id) != address(this)) {
            revert NotApproved(id, owner_);
        }
    }

    function _sendEth(address to, uint256 amount) internal {
        (bool ok,) = payable(to).call{value: amount}("");
        if (!ok) revert EthTransferFailed();
    }

    receive() external payable {
        revert DirectEthNotAccepted();
    }
}
