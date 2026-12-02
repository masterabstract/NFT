// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {MockCollection} from "../src/test/MockCollection.sol";

/// @notice PROVISOIRE : deploie une collection de TEST (mint libre) sur Sepolia ou en local,
///         en attendant l'adresse de la vraie collection. Refuse Mainnet.
/// Variables optionnelles : TEST_BASE_URI (metadonnees), MINT_TO, MINT_AMOUNT.
contract DeployTestCollection is Script {
    function run() external returns (MockCollection c) {
        require(block.chainid == 11155111 || block.chainid == 31337, "Sepolia ou local uniquement");
        string memory baseUri = vm.envOr("TEST_BASE_URI", string(""));
        address mintTo = vm.envOr("MINT_TO", address(0));
        uint256 amount = vm.envOr("MINT_AMOUNT", uint256(0));

        vm.startBroadcast();
        c = new MockCollection(baseUri);
        if (mintTo != address(0) && amount > 0) c.mint(mintTo, amount);
        vm.stopBroadcast();

        console2.log("Collection de TEST deployee :", address(c));
    }
}
