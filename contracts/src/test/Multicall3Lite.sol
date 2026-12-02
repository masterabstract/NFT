// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @notice LOCAL UNIQUEMENT : implementation minimale compatible Multicall3 (aggregate3),
///         installee sur anvil a l'adresse canonique 0xcA11bde05977b3631167028862bE2a173976CA11
///         pour que les tests locaux utilisent le MEME chemin de lecture que Sepolia et Mainnet
///         (ou le vrai Multicall3 existe deja a cette adresse).
contract Multicall3Lite {
    struct Call3 {
        address target;
        bool allowFailure;
        bytes callData;
    }

    struct Result {
        bool success;
        bytes returnData;
    }

    function aggregate3(Call3[] calldata calls) external payable returns (Result[] memory returnData) {
        uint256 length = calls.length;
        returnData = new Result[](length);
        for (uint256 i; i < length; ++i) {
            (bool ok, bytes memory ret) = calls[i].target.call(calls[i].callData);
            require(ok || calls[i].allowFailure, "Multicall3: call failed");
            returnData[i] = Result(ok, ret);
        }
    }

    function getBlockNumber() external view returns (uint256) {
        return block.number;
    }
}
