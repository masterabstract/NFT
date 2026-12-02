// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {TrocExchange} from "../src/TrocExchange.sol";
import {MockCollection} from "../src/test/MockCollection.sol";

/// @notice ENVIRONNEMENT LOCAL (anvil) UNIQUEMENT : deploie une collection de test,
///         distribue des NFT aux comptes de test anvil, deploie TrocExchange et ecrit
///         les adresses dans deployments/local.json.
/// Usage : forge script script/LocalSetup.s.sol --rpc-url http://127.0.0.1:8545 --broadcast \
///         --private-key 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
contract LocalSetup is Script {
    function run() external {
        require(block.chainid == 31337, "Local (anvil) uniquement");
        string memory baseUri = vm.envOr("TEST_BASE_URI", string("http://localhost:3000/api/mock-metadata/"));

        // Comptes publics par defaut d'anvil (cles connues de tous : JAMAIS sur un vrai reseau).
        address admin = 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266; // compte 0
        address alice = 0x70997970C51812dc3A010C7d01b50e0d17dc79C8; // compte 1
        address bob = 0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC; // compte 2
        address carol = 0x90F79bf6EB2c4f870365E785982E1f101E93b906; // compte 3
        address treasury = 0xa0Ee7A142d267C1f36714E4a8F75612F20a79720; // compte 9

        vm.startBroadcast();
        MockCollection nft = new MockCollection(baseUri);
        nft.mint(alice, 12); // 1..12
        nft.mint(bob, 12); // 13..24
        nft.mint(carol, 12); // 25..36
        TrocExchange ex = new TrocExchange(address(nft), treasury, admin);
        vm.stopBroadcast();

        string memory j = "local";
        vm.serializeAddress(j, "collection", address(nft));
        vm.serializeAddress(j, "exchange", address(ex));
        vm.serializeUint(j, "deployBlock", block.number);
        vm.serializeUint(j, "firstTokenId", 1);
        string memory out = vm.serializeAddress(j, "treasury", treasury);
        vm.writeJson(out, "./deployments/local.json");

        console2.log("Collection de test :", address(nft));
        console2.log("TrocExchange :", address(ex));
    }
}
