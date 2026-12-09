// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC721Receiver} from "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {IERC1271} from "@openzeppelin/contracts/interfaces/IERC1271.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {TrocExchange} from "../../src/TrocExchange.sol";

/// @notice Taker malveillant : lorsqu'il recoit un NFT, il tente de re-executer la meme
///         offre puis de retirer un depot (reentrance). Il capture l'echec pour prouver
///         que la garde a bien bloque la tentative.
contract ReentrantTaker is IERC721Receiver {
    TrocExchange public immutable ex;
    TrocExchange.Offer internal stored;
    bytes internal storedSig;
    uint256[] internal storedIds;
    bytes32[][] internal storedProofs;
    bool public reentryAttempted;
    bool public reentrySucceeded;
    bytes public reentryError;

    constructor(TrocExchange ex_) {
        ex = ex_;
    }

    function approveAll(IERC721 c) external {
        c.setApprovalForAll(address(ex), true);
    }

    function attack(TrocExchange.Offer calldata offer, bytes calldata sig, uint256[] calldata ids, bytes32[][] calldata proofs)
        external
        payable
    {
        stored = offer;
        storedSig = sig;
        storedIds = ids;
        delete storedProofs;
        for (uint256 i; i < proofs.length; ++i) {
            storedProofs.push(proofs[i]);
        }
        ex.executeOffer{value: msg.value}(offer, sig, ids, proofs);
    }

    function onERC721Received(address, address, uint256, bytes calldata) external returns (bytes4) {
        if (!reentryAttempted) {
            reentryAttempted = true;
            try ex.executeOffer{value: 0}(stored, storedSig, storedIds, storedProofs) {
                reentrySucceeded = true;
            } catch (bytes memory err) {
                reentryError = err;
            }
        }
        return IERC721Receiver.onERC721Received.selector;
    }

    receive() external payable {}
}

/// @notice Wallet intelligent (ERC-1271) servant de maker. Son proprietaire EOA signe.
///         Option : tente une reentrance quand il recoit de l'ETH.
contract SmartWalletMaker is IERC1271, IERC721Receiver {
    address public immutable signer;
    TrocExchange public immutable ex;
    bool public tryReenterOnEth;
    bool public reentrySucceeded;
    bool public rejectEth;

    constructor(address signer_, TrocExchange ex_) {
        signer = signer_;
        ex = ex_;
    }

    function setTryReenter(bool v) external {
        tryReenterOnEth = v;
    }

    function setRejectEth(bool v) external {
        rejectEth = v;
    }

    function approveAll(IERC721 c) external {
        c.setApprovalForAll(address(ex), true);
    }

    function depositToExchange() external payable {
        ex.deposit{value: msg.value}();
    }

    function isValidSignature(bytes32 hash, bytes calldata sig) external view returns (bytes4) {
        (address rec, ECDSA.RecoverError e,) = ECDSA.tryRecover(hash, sig);
        if (e == ECDSA.RecoverError.NoError && rec == signer) return IERC1271.isValidSignature.selector;
        return 0xffffffff;
    }

    function onERC721Received(address, address, uint256, bytes calldata) external pure returns (bytes4) {
        return IERC721Receiver.onERC721Received.selector;
    }

    receive() external payable {
        if (rejectEth) revert("refus ETH");
        if (tryReenterOnEth) {
            tryReenterOnEth = false;
            try ex.withdraw(1) {
                reentrySucceeded = true;
            } catch {}
        }
    }
}

/// @notice Tente de vider son depot par reentrance dans withdraw().
contract ReentrantWithdrawer {
    TrocExchange public immutable ex;
    uint256 public calls;

    constructor(TrocExchange ex_) {
        ex = ex_;
    }

    function go() external payable {
        ex.deposit{value: msg.value}();
        ex.withdraw(msg.value);
    }

    receive() external payable {
        calls++;
        if (calls < 3) {
            ex.withdraw(msg.value); // doit echouer (garde + solde deja debite)
        }
    }
}

/// @notice Tresorerie qui refuse l'ETH.
contract RejectingTreasury {
    receive() external payable {
        revert("non");
    }
}
