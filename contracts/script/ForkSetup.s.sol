// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {IERC165} from "@openzeppelin/contracts/utils/introspection/IERC165.sol";
import {TrocExchange} from "../src/TrocExchange.sol";

/// @notice COPIE LOCALE DE MAINNET UNIQUEMENT (anvil --fork-url <mainnet> --chain-id 31337).
///         Deploie TrocExchange sur la copie locale avec la collection OFFICIELLE.
///         Rien n'est envoye sur le vrai Mainnet : le chainId 31337 est exige.
contract ForkSetup is Script {
    /// @notice Collection officielle du projet (Ethereum Mainnet), fournie par le porteur du projet.
    address public constant OFFICIAL_COLLECTION = 0x49a102A0c04723739F601C158b5d13920aB59D4D;

    function run() external {
        require(block.chainid == 31337, "Copie locale uniquement : lancer anvil avec --chain-id 31337");
        address collection = vm.envOr("COLLECTION_ADDRESS", OFFICIAL_COLLECTION);
        require(collection.code.length > 0, "Aucun contrat a cette adresse : anvil est-il bien lance avec --fork-url Mainnet ?");
        require(IERC165(collection).supportsInterface(0x80ac58cd), "La collection n'annonce pas ERC-721");

        uint256 firstTokenId = 1;
        try IERC721(collection).ownerOf(0) returns (address) {
            firstTokenId = 0;
        } catch {}

        address admin = 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266; // compte 0 anvil
        address treasury = 0xa0Ee7A142d267C1f36714E4a8F75612F20a79720; // compte 9 anvil

        vm.startBroadcast();
        TrocExchange ex = new TrocExchange(collection, treasury, admin);
        vm.stopBroadcast();

        string memory j = "fork";
        vm.serializeAddress(j, "collection", collection);
        vm.serializeAddress(j, "exchange", address(ex));
        vm.serializeUint(j, "deployBlock", block.number);
        vm.serializeUint(j, "firstTokenId", firstTokenId);
        string memory out = vm.serializeAddress(j, "treasury", treasury);
        vm.writeJson(out, "./deployments/fork.json");

        console2.log("Collection (officielle) :", collection);
        console2.log("Premier tokenId :", firstTokenId);
        console2.log("TrocExchange (copie locale) :", address(ex));
    }
}
