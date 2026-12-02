// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @notice Construction d'arbres de Merkle pour les TESTS, compatible avec MerkleProof d'OpenZeppelin
///         (paires triees, feuilles doublement hachees comme StandardMerkleTree).
library MerkleTestLib {
    function leaf(uint256 tokenId) internal pure returns (bytes32) {
        return keccak256(bytes.concat(keccak256(abi.encode(tokenId))));
    }

    function _pair(bytes32 a, bytes32 b) private pure returns (bytes32) {
        return a < b ? keccak256(abi.encode(a, b)) : keccak256(abi.encode(b, a));
    }

    function leaves(uint256[] memory ids) internal pure returns (bytes32[] memory out) {
        out = new bytes32[](ids.length);
        for (uint256 i; i < ids.length; ++i) {
            out[i] = leaf(ids[i]);
        }
    }

    function _next(bytes32[] memory layer) private pure returns (bytes32[] memory nxt) {
        nxt = new bytes32[]((layer.length + 1) / 2);
        for (uint256 i; i < layer.length; i += 2) {
            nxt[i / 2] = i + 1 < layer.length ? _pair(layer[i], layer[i + 1]) : layer[i];
        }
    }

    function root(uint256[] memory ids) internal pure returns (bytes32) {
        bytes32[] memory layer = leaves(ids);
        while (layer.length > 1) {
            layer = _next(layer);
        }
        return layer[0];
    }

    function proof(uint256[] memory ids, uint256 tokenId) internal pure returns (bytes32[] memory p) {
        bytes32[] memory layer = leaves(ids);
        uint256 idx = type(uint256).max;
        for (uint256 i; i < ids.length; ++i) {
            if (ids[i] == tokenId) idx = i;
        }
        require(idx != type(uint256).max, "token absent de l'espece");
        bytes32[] memory tmp = new bytes32[](64);
        uint256 n;
        while (layer.length > 1) {
            uint256 sib = idx ^ 1;
            if (sib < layer.length) tmp[n++] = layer[sib];
            layer = _next(layer);
            idx /= 2;
        }
        p = new bytes32[](n);
        for (uint256 i; i < n; ++i) {
            p[i] = tmp[i];
        }
    }
}
