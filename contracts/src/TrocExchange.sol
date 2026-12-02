// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {ERC165Checker} from "@openzeppelin/contracts/utils/introspection/ERC165Checker.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";

/// @title TrocExchange
/// @notice Echange atomique (troc) de NFT ERC-721 d'UNE SEULE collection, a partir
///         d'offres signees hors chaine (EIP-712). Les NFT restent dans les wallets
///         jusqu'a l'execution : aucun depot de NFT n'est jamais fait sur ce contrat.
/// @dev    Roles :
///         - maker : signe l'offre hors chaine (aucune transaction).
///         - taker : execute l'offre on-chain, paie la commission fixe et l'ETH demande.
///         ETH propose par le maker : le maker n'etant pas present a l'execution, il
///         doit avoir prealablement depose cet ETH (retirable a tout moment) via deposit().
contract TrocExchange is EIP712, ReentrancyGuard, Pausable, Ownable2Step {
    // ---------------------------------------------------------------------
    // Constantes
    // ---------------------------------------------------------------------

    /// @notice Commission fixe preleve sur chaque echange reussi : exactement 0,001 ETH.
    uint256 public constant FEE = 0.001 ether;

    /// @notice Nombre maximum de NFT par cote d'un echange (limite le gas).
    uint256 public constant MAX_TOKENS_PER_SIDE = 20;

    bytes32 public constant OFFER_TYPEHASH = keccak256(
        "Offer(address collection,address maker,address taker,uint256[] makerTokenIds,uint256[] takerTokenIds,uint256 makerEth,uint256 takerEth,uint256 expiry,uint256 nonce,uint256 salt)"
    );

    /// @notice Unique collection autorisee des deux cotes de chaque echange.
    IERC721 public immutable COLLECTION;

    // ---------------------------------------------------------------------
    // Types
    // ---------------------------------------------------------------------

    struct Offer {
        address collection; // doit etre egale a COLLECTION (visible dans la signature)
        address maker; // signataire
        address taker; // destinataire impose, ou address(0) = proprietaire actuel des takerTokenIds
        uint256[] makerTokenIds; // NFT donnes par le maker
        uint256[] takerTokenIds; // NFT demandes au taker
        uint256 makerEth; // ETH donne par le maker (pris sur son depot)
        uint256 takerEth; // ETH demande au taker (paye via msg.value)
        uint256 expiry; // timestamp unix d'expiration (inclus)
        uint256 nonce; // doit etre egal a nonces[maker]
        uint256 salt; // aleatoire, rend chaque offre unique
    }

    // ---------------------------------------------------------------------
    // Etat
    // ---------------------------------------------------------------------

    /// @notice Adresse qui recoit les commissions.
    address public treasury;

    /// @notice Commissions accumulees et non encore versees a la tresorerie.
    uint256 public accruedFees;

    /// @notice Depot ETH de chaque utilisateur (sert a financer l'ETH propose en tant que maker).
    mapping(address => uint256) public deposits;

    /// @notice Nonce courant de chaque maker. L'incrementer annule toutes ses offres.
    mapping(address => uint256) public nonces;

    /// @notice Offre deja executee (anti double execution).
    mapping(bytes32 => bool) public isFilled;

    /// @notice Offre annulee on-chain par son maker.
    mapping(bytes32 => bool) public isCancelled;

    // ---------------------------------------------------------------------
    // Evenements
    // ---------------------------------------------------------------------

    event OfferExecuted(
        bytes32 indexed offerHash,
        address indexed maker,
        address indexed taker,
        uint256[] makerTokenIds,
        uint256[] takerTokenIds,
        uint256 makerEth,
        uint256 takerEth,
        uint256 fee
    );
    event OfferCancelled(bytes32 indexed offerHash, address indexed maker);
    event AllOffersCancelled(address indexed maker, uint256 newNonce);
    event Deposited(address indexed user, uint256 amount);
    event Withdrawn(address indexed user, uint256 amount);
    event FeesWithdrawn(address indexed treasury, uint256 amount);
    event TreasuryUpdated(address indexed previousTreasury, address indexed newTreasury);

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
    error EmptySide();
    error TooManyTokens();
    error DuplicateTokenId(uint256 tokenId);
    error BothSidesEth();
    error NotTokenOwner(uint256 tokenId, address expectedOwner);
    error NotApproved(uint256 tokenId, address owner);
    error IncorrectEthValue(uint256 expected, uint256 received);
    error InsufficientDeposit(uint256 required, uint256 available);
    error EthTransferFailed();
    error DirectEthNotAccepted();
    error NothingToWithdraw();
    error ZeroAmount();

    // ---------------------------------------------------------------------
    // Construction
    // ---------------------------------------------------------------------

    constructor(address collection_, address treasury_, address owner_)
        EIP712("TrocExchange", "1")
        Ownable(owner_)
    {
        if (collection_ == address(0) || treasury_ == address(0) || owner_ == address(0)) revert ZeroAddress();
        // La collection doit annoncer l'interface ERC-721 (ERC-165) : refuse ERC-1155, ERC-20, EOA...
        if (!ERC165Checker.supportsInterface(collection_, type(IERC721).interfaceId)) revert NotERC721();
        COLLECTION = IERC721(collection_);
        treasury = treasury_;
        emit TreasuryUpdated(address(0), treasury_);
    }

    // ---------------------------------------------------------------------
    // Execution d'un echange
    // ---------------------------------------------------------------------

    /// @notice Execute une offre signee. L'appelant devient le taker.
    /// @dev    msg.value doit etre EXACTEMENT offer.takerEth + FEE.
    ///         Tous les transferts sont faits dans cette transaction : si un seul echoue,
    ///         tout est annule (atomicite native de l'EVM).
    function executeOffer(Offer calldata offer, bytes calldata signature)
        external
        payable
        nonReentrant
        whenNotPaused
        returns (bytes32 offerHash)
    {
        address taker = msg.sender;
        offerHash = hashOffer(offer);

        // ---- Verifications ------------------------------------------------
        _validateStructure(offer);
        if (offer.maker == taker) revert MakerCannotTake();
        if (offer.taker != address(0) && offer.taker != taker) revert TakerNotAllowed();
        if (block.timestamp > offer.expiry) revert OfferExpired();
        if (isFilled[offerHash]) revert OfferAlreadyFilled();
        if (isCancelled[offerHash]) revert OfferIsCancelled();
        if (offer.nonce != nonces[offer.maker]) revert InvalidNonce();
        if (!SignatureChecker.isValidSignatureNow(offer.maker, _hashTypedDataV4(offerHash), signature)) {
            revert InvalidSignature();
        }

        uint256 expectedValue = offer.takerEth + FEE;
        if (msg.value != expectedValue) revert IncorrectEthValue(expectedValue, msg.value);

        uint256 available = deposits[offer.maker];
        if (available < offer.makerEth) revert InsufficientDeposit(offer.makerEth, available);

        _checkOwnershipAndApproval(offer.makerTokenIds, offer.maker);
        _checkOwnershipAndApproval(offer.takerTokenIds, taker);

        // ---- Effets (avant toute interaction externe) ----------------------
        isFilled[offerHash] = true;
        accruedFees += FEE;
        if (offer.makerEth > 0) {
            deposits[offer.maker] = available - offer.makerEth;
        }

        // ---- Interactions ---------------------------------------------------
        uint256 len = offer.makerTokenIds.length;
        for (uint256 i; i < len; ++i) {
            COLLECTION.safeTransferFrom(offer.maker, taker, offer.makerTokenIds[i]);
        }
        len = offer.takerTokenIds.length;
        for (uint256 i; i < len; ++i) {
            COLLECTION.safeTransferFrom(taker, offer.maker, offer.takerTokenIds[i]);
        }
        if (offer.takerEth > 0) _sendEth(offer.maker, offer.takerEth);
        if (offer.makerEth > 0) _sendEth(taker, offer.makerEth);

        _emitExecuted(offerHash, offer, taker);
    }

    /// @dev Fonction separee pour eviter l'erreur "stack too deep".
    function _emitExecuted(bytes32 offerHash, Offer calldata offer, address taker) private {
        emit OfferExecuted(
            offerHash,
            offer.maker,
            taker,
            offer.makerTokenIds,
            offer.takerTokenIds,
            offer.makerEth,
            offer.takerEth,
            FEE
        );
    }

    // ---------------------------------------------------------------------
    // Annulations (toujours possibles, meme en pause)
    // ---------------------------------------------------------------------

    /// @notice Annule une offre precise. Seul son maker peut le faire.
    function cancelOffer(Offer calldata offer) external {
        if (offer.maker != msg.sender) revert NotOfferMaker();
        bytes32 offerHash = hashOffer(offer);
        if (isFilled[offerHash]) revert OfferAlreadyFilled();
        isCancelled[offerHash] = true;
        emit OfferCancelled(offerHash, msg.sender);
    }

    /// @notice Annule TOUTES les offres signees jusqu'ici par l'appelant.
    function cancelAllOffers() external {
        uint256 newNonce = ++nonces[msg.sender];
        emit AllOffersCancelled(msg.sender, newNonce);
    }

    // ---------------------------------------------------------------------
    // Depots ETH (uniquement pour l'ETH propose par un maker)
    // ---------------------------------------------------------------------

    function deposit() external payable whenNotPaused {
        if (msg.value == 0) revert ZeroAmount();
        deposits[msg.sender] += msg.value;
        emit Deposited(msg.sender, msg.value);
    }

    /// @notice Retire tout ou partie de son depot. Toujours possible, meme en pause.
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

    /// @notice Verse les commissions accumulees a la tresorerie. Appelable par tous :
    ///         les fonds ne peuvent aller QUE vers l'adresse de tresorerie.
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

    /// @notice Hash de la structure (EIP-712 struct hash). Sert d'identifiant d'offre.
    function hashOffer(Offer calldata offer) public pure returns (bytes32) {
        return keccak256(
            abi.encode(
                OFFER_TYPEHASH,
                offer.collection,
                offer.maker,
                offer.taker,
                keccak256(abi.encodePacked(offer.makerTokenIds)),
                keccak256(abi.encodePacked(offer.takerTokenIds)),
                offer.makerEth,
                offer.takerEth,
                offer.expiry,
                offer.nonce,
                offer.salt
            )
        );
    }

    /// @notice Digest EIP-712 complet a signer.
    function offerDigest(Offer calldata offer) external view returns (bytes32) {
        return _hashTypedDataV4(hashOffer(offer));
    }

    function domainSeparator() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    // ---------------------------------------------------------------------
    // Interne
    // ---------------------------------------------------------------------

    function _validateStructure(Offer calldata offer) internal view {
        if (offer.collection != address(COLLECTION)) revert WrongCollection();
        uint256 a = offer.makerTokenIds.length;
        uint256 b = offer.takerTokenIds.length;
        if (a == 0 || b == 0) revert EmptySide();
        if (a > MAX_TOKENS_PER_SIDE || b > MAX_TOKENS_PER_SIDE) revert TooManyTokens();
        if (offer.makerEth > 0 && offer.takerEth > 0) revert BothSidesEth();
        _checkNoDuplicates(offer.makerTokenIds);
        _checkNoDuplicates(offer.takerTokenIds);
    }

    function _checkNoDuplicates(uint256[] calldata ids) internal pure {
        uint256 len = ids.length;
        for (uint256 i; i < len; ++i) {
            for (uint256 j = i + 1; j < len; ++j) {
                if (ids[i] == ids[j]) revert DuplicateTokenId(ids[i]);
            }
        }
    }

    function _checkOwnershipAndApproval(uint256[] calldata ids, address owner_) internal view {
        bool operatorApproved = COLLECTION.isApprovedForAll(owner_, address(this));
        uint256 len = ids.length;
        for (uint256 i; i < len; ++i) {
            uint256 id = ids[i];
            if (COLLECTION.ownerOf(id) != owner_) revert NotTokenOwner(id, owner_);
            if (!operatorApproved && COLLECTION.getApproved(id) != address(this)) revert NotApproved(id, owner_);
        }
    }

    function _sendEth(address to, uint256 amount) internal {
        (bool ok,) = payable(to).call{value: amount}("");
        if (!ok) revert EthTransferFailed();
    }

    /// @dev Refuse tout ETH envoye directement (il serait bloque). Utiliser deposit().
    receive() external payable {
        revert DirectEthNotAccepted();
    }
}
