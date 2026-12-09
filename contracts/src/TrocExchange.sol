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

/// @title TrocExchange (v3 : lots de dragons, demandes par numero ou par traits)
/// @notice Troc de NFT ERC-721 d'UNE SEULE collection, de wallet a wallet, en une transaction.
///         L'auteur (maker) donne 0 a 10 NFT precis et demande 0 a 10 NFT. Chaque NFT demande est un
///         "emplacement" decrit par un ENSEMBLE de numeros acceptables : un seul numero (dragon precis)
///         ou tous les numeros qui ont les traits voulus (ex. Species=Acid et Outfit Color=Water).
///         De l'ETH peut s'ajouter d'un cote ou de l'autre. Les NFT restent dans les wallets jusqu'a
///         l'execution, qui est atomique.
/// @dev    Chaque ensemble est une racine de Merkle (format StandardMerkleTree d'OpenZeppelin :
///         feuille = keccak256(bytes.concat(keccak256(abi.encode(tokenId))))) SIGNEE par le maker : il ne
///         peut recevoir qu'un NFT de l'ensemble qu'il a lui-meme approuve. A l'execution, le taker
///         fournit un NFT et sa preuve pour chaque emplacement ; un meme NFT ne peut pas remplir deux
///         emplacements. Les traits etant des metadonnees, l'ensemble est un instantane pris a la
///         signature.
contract TrocExchange is EIP712, ReentrancyGuard, Pausable, Ownable2Step {
    // ---------------------------------------------------------------------
    // Constantes
    // ---------------------------------------------------------------------

    /// @notice Commission fixe prelevee sur chaque echange reussi : exactement 0,001 ETH (payee par le taker).
    uint256 public constant FEE = 0.001 ether;

    /// @notice Commission de 1 % sur l'ETH echange, RETENUE sur l'ETH recu. Constante, non modifiable.
    uint256 public constant ETH_FEE_BPS = 100;
    uint256 private constant BPS = 10_000;

    /// @notice Nombre maximal de NFT de chaque cote (borne le gas).
    uint256 public constant MAX_TOKENS_PER_SIDE = 10;

    /// @notice Profondeur maximale d'une preuve (2^32 NFT : largement suffisant, borne le gas).
    uint256 public constant MAX_PROOF_LENGTH = 32;

    bytes32 public constant OFFER_TYPEHASH = keccak256(
        "Offer(address collection,address maker,address taker,uint256[] makerTokenIds,bytes32[] wantRoots,uint256 makerEth,uint256 takerEth,uint256 expiry,uint256 nonce,uint256 salt)"
    );

    /// @notice Unique collection autorisee des deux cotes de chaque echange.
    IERC721 public immutable COLLECTION;

    // ---------------------------------------------------------------------
    // Types
    // ---------------------------------------------------------------------

    struct Offer {
        address collection; // doit etre egale a COLLECTION (visible dans la signature)
        address maker; // signataire, donne makerTokenIds
        address taker; // address(0) = toute personne qui remplit les emplacements ; sinon seul ce wallet
        uint256[] makerTokenIds; // NFT precis donnes par le maker (0 a 10)
        bytes32[] wantRoots; // un ensemble de NFT acceptables par NFT demande (0 a 10)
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
        uint256 fee,
        uint256 ethFee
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
    error EmptyTrade();
    error TooManyTokens();
    error LengthMismatch();
    error EmptyWant();
    error InvalidProof(uint256 slot);
    error DuplicateToken(uint256 tokenId);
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

    constructor(address collection_, address treasury_, address owner_) EIP712("TrocExchange", "3") Ownable(owner_) {
        if (collection_ == address(0) || treasury_ == address(0) || owner_ == address(0)) revert ZeroAddress();
        if (!ERC165Checker.supportsInterface(collection_, type(IERC721).interfaceId)) revert NotERC721();
        COLLECTION = IERC721(collection_);
        treasury = treasury_;
        emit TreasuryUpdated(address(0), treasury_);
    }

    // ---------------------------------------------------------------------
    // Execution
    // ---------------------------------------------------------------------

    /// @notice Accepte une offre en donnant un NFT par emplacement demande.
    /// @param takerTokenIds takerTokenIds[i] remplit l'emplacement offer.wantRoots[i].
    /// @param proofs proofs[i] prouve que takerTokenIds[i] appartient a offer.wantRoots[i].
    /// @dev msg.value doit etre EXACTEMENT offer.takerEth + FEE. Tout ou rien (atomicite EVM).
    function executeOffer(
        Offer calldata offer,
        bytes calldata signature,
        uint256[] calldata takerTokenIds,
        bytes32[][] calldata proofs
    ) external payable nonReentrant whenNotPaused returns (bytes32 offerHash) {
        offerHash = hashOffer(offer);
        _checkOffer(offer, offerHash, signature);
        _checkTakerTokens(offer, takerTokenIds, proofs);
        _checkFundsAndOwnership(offer, takerTokenIds);
        uint256 ethFee = _applyEffects(offer, offerHash);
        _settle(offer, takerTokenIds, ethFee);
        _emitExecuted(offerHash, offer, takerTokenIds, ethFee);
    }

    function _checkFundsAndOwnership(Offer calldata offer, uint256[] calldata takerTokenIds) private view {
        uint256 expectedValue = offer.takerEth + FEE;
        if (msg.value != expectedValue) revert IncorrectEthValue(expectedValue, msg.value);
        uint256 available = deposits[offer.maker];
        if (available < offer.makerEth) revert InsufficientDeposit(offer.makerEth, available);
        for (uint256 i; i < offer.makerTokenIds.length; ++i) {
            _checkOwnershipAndApproval(offer.makerTokenIds[i], offer.maker);
        }
        for (uint256 i; i < takerTokenIds.length; ++i) {
            _checkOwnershipAndApproval(takerTokenIds[i], msg.sender);
        }
    }

    /// @dev Effets AVANT toute interaction externe. Un seul cote porte de l'ETH : 1 % de ce montant.
    function _applyEffects(Offer calldata offer, bytes32 offerHash) private returns (uint256 ethFee) {
        ethFee = ethFeeOf(offer.makerEth + offer.takerEth);
        isFilled[offerHash] = true;
        accruedFees += FEE + ethFee;
        if (offer.makerEth > 0) deposits[offer.maker] -= offer.makerEth;
    }

    function _settle(Offer calldata offer, uint256[] calldata takerTokenIds, uint256 ethFee) private {
        for (uint256 i; i < offer.makerTokenIds.length; ++i) {
            COLLECTION.safeTransferFrom(offer.maker, msg.sender, offer.makerTokenIds[i]);
        }
        for (uint256 i; i < takerTokenIds.length; ++i) {
            COLLECTION.safeTransferFrom(msg.sender, offer.maker, takerTokenIds[i]);
        }
        if (offer.takerEth > 0) _sendEth(offer.maker, offer.takerEth - ethFee);
        if (offer.makerEth > 0) _sendEth(msg.sender, offer.makerEth - ethFee);
    }

    function _emitExecuted(bytes32 offerHash, Offer calldata offer, uint256[] calldata takerTokenIds, uint256 ethFee) private {
        emit OfferExecuted(
            offerHash, offer.maker, msg.sender, offer.makerTokenIds, takerTokenIds, offer.makerEth, offer.takerEth, FEE, ethFee
        );
    }

    function _checkOffer(Offer calldata offer, bytes32 offerHash, bytes calldata signature) private view {
        if (offer.collection != address(COLLECTION)) revert WrongCollection();
        uint256 nGive = offer.makerTokenIds.length;
        uint256 nWant = offer.wantRoots.length;
        if (nGive + nWant == 0) revert EmptyTrade();
        if (nGive > MAX_TOKENS_PER_SIDE || nWant > MAX_TOKENS_PER_SIDE) revert TooManyTokens();
        if (offer.makerEth > 0 && offer.takerEth > 0) revert BothSidesEth();
        if (offer.maker == msg.sender) revert MakerCannotTake();
        if (offer.taker != address(0) && offer.taker != msg.sender) revert TakerNotAllowed();
        if (block.timestamp > offer.expiry) revert OfferExpired();
        if (isFilled[offerHash]) revert OfferAlreadyFilled();
        if (isCancelled[offerHash]) revert OfferIsCancelled();
        if (offer.nonce != nonces[offer.maker]) revert InvalidNonce();
        if (!SignatureChecker.isValidSignatureNow(offer.maker, _hashTypedDataV4(offerHash), signature)) {
            revert InvalidSignature();
        }
        for (uint256 i; i < nGive; ++i) {
            for (uint256 j = i + 1; j < nGive; ++j) {
                if (offer.makerTokenIds[i] == offer.makerTokenIds[j]) revert DuplicateToken(offer.makerTokenIds[i]);
            }
        }
    }

    /// @dev Un NFT par emplacement, chacun dans l'ensemble signe, tous distincts entre eux et des NFT du maker.
    function _checkTakerTokens(Offer calldata offer, uint256[] calldata ids, bytes32[][] calldata proofs) private pure {
        uint256 n = offer.wantRoots.length;
        if (ids.length != n || proofs.length != n) revert LengthMismatch();
        for (uint256 i; i < n; ++i) {
            bytes32 root = offer.wantRoots[i];
            if (root == bytes32(0)) revert EmptyWant();
            if (proofs[i].length > MAX_PROOF_LENGTH || !MerkleProof.verifyCalldata(proofs[i], root, tokenLeaf(ids[i]))) {
                revert InvalidProof(i);
            }
            for (uint256 j = i + 1; j < n; ++j) {
                if (ids[i] == ids[j]) revert DuplicateToken(ids[i]);
            }
            for (uint256 k; k < offer.makerTokenIds.length; ++k) {
                if (ids[i] == offer.makerTokenIds[k]) revert DuplicateToken(ids[i]);
            }
        }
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
                keccak256(abi.encodePacked(offer.makerTokenIds)),
                keccak256(abi.encodePacked(offer.wantRoots)),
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
    function tokenLeaf(uint256 tokenId) public pure returns (bytes32) {
        return keccak256(bytes.concat(keccak256(abi.encode(tokenId))));
    }

    /// @notice Verifie qu'un tokenId appartient a un ensemble (pour l'interface ; le contrat le refait).
    function isInSet(bytes32 root, uint256 tokenId, bytes32[] calldata proof) external pure returns (bool) {
        return root != bytes32(0) && proof.length <= MAX_PROOF_LENGTH && MerkleProof.verifyCalldata(proof, root, tokenLeaf(tokenId));
    }

    /// @notice Commission de 1 % sur un montant d'ETH echange (arrondie a l'inferieur, au wei pres).
    function ethFeeOf(uint256 amount) public pure returns (uint256) {
        return (amount * ETH_FEE_BPS) / BPS;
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
