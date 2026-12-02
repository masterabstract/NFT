// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {TrocExchange} from "../src/TrocExchange.sol";

/// @notice Deploie TrocExchange.
/// Variables d'environnement requises :
///   COLLECTION_ADDRESS  adresse de la collection ERC-721 autorisee (JAMAIS inventee)
///   TREASURY_ADDRESS    adresse qui recevra les commissions
///   OWNER_ADDRESS       administrateur (idealement un multisig Safe)
/// SECURITE MAINNET (chainId 1), autorise par le porteur du projet le 2 decembre 2026 :
///   - CONFIRM_MAINNET doit valoir exactement "JE-DEPLOIE-SUR-MAINNET" (aucun deploiement par erreur) ;
///   - la collection doit etre la collection officielle 0x49a102A0c04723739F601C158b5d13920aB59D4D ;
///   - tresorerie et owner ne peuvent pas etre l'adresse zero (verifie aussi par le contrat).
contract Deploy is Script {
    address constant OFFICIAL_COLLECTION = 0x49a102A0c04723739F601C158b5d13920aB59D4D;

    function run() external returns (TrocExchange ex) {
        address collection = vm.envAddress("COLLECTION_ADDRESS");
        address treasury = vm.envAddress("TREASURY_ADDRESS");
        address owner = vm.envAddress("OWNER_ADDRESS");
        require(collection.code.length > 0, "COLLECTION_ADDRESS n'est pas un contrat sur ce reseau");
        require(treasury != address(0) && owner != address(0), "TREASURY_ADDRESS et OWNER_ADDRESS obligatoires");

        if (block.chainid == 1) {
            require(
                keccak256(bytes(vm.envOr("CONFIRM_MAINNET", string("")))) == keccak256("JE-DEPLOIE-SUR-MAINNET"),
                "Mainnet : definir CONFIRM_MAINNET=JE-DEPLOIE-SUR-MAINNET pour confirmer"
            );
            require(collection == OFFICIAL_COLLECTION, "Mainnet : seule la collection officielle est autorisee");
        }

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
