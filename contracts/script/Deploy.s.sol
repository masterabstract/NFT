// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {TrocExchange} from "../src/TrocExchange.sol";

/// @notice Deploie TrocExchange.
/// Variables d'environnement requises :
///   COLLECTION_ADDRESS  adresse de la collection ERC-721 autorisee (JAMAIS inventee)
///   TREASURY_ADDRESS    adresse qui recevra les commissions
///   OWNER_ADDRESS       administrateur (idealement un multisig Safe)
/// SECURITE : ce script REFUSE Ethereum Mainnet (chainId 1). Un deploiement Mainnet
/// necessite une validation explicite et une modification volontaire de ce script.
contract Deploy is Script {
    function run() external returns (TrocExchange ex) {
        require(block.chainid != 1, "Mainnet bloque : validation explicite requise");

        address collection = vm.envAddress("COLLECTION_ADDRESS");
        address treasury = vm.envAddress("TREASURY_ADDRESS");
        address owner = vm.envAddress("OWNER_ADDRESS");
        require(collection.code.length > 0, "COLLECTION_ADDRESS n'est pas un contrat sur ce reseau");

        vm.startBroadcast();
        ex = new TrocExchange(collection, treasury, owner);
        vm.stopBroadcast();

        console2.log("TrocExchange deploye :", address(ex));
        console2.log("Collection :", collection);
        console2.log("Tresorerie :", treasury);
        console2.log("Owner :", owner);
        console2.log("chainId :", block.chainid);
    }
}
