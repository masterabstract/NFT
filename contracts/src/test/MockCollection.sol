// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";

/// @notice COLLECTION DE TEST UNIQUEMENT (Sepolia / local). Mint libre et gratuit.
///         Ne JAMAIS l'utiliser en production : elle remplace provisoirement la vraie
///         collection, dont l'adresse n'est pas encore connue.
contract MockCollection is ERC721 {
    uint256 public totalSupply;
    string private baseUri;

    constructor(string memory baseUri_) ERC721("Collection de Test Troc", "TTROC") {
        baseUri = baseUri_;
    }

    function mint(address to, uint256 amount) external {
        for (uint256 i; i < amount; ++i) {
            _mint(to, ++totalSupply);
        }
    }

    function _baseURI() internal view override returns (string memory) {
        return baseUri;
    }
}
