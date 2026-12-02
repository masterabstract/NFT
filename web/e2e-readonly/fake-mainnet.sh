#!/usr/bin/env bash
# TESTS UNIQUEMENT : chaine locale qui se presente comme Ethereum Mainnet (chainId 1), avec une
# collection de test a l'adresse officielle et Multicall3. Rien n'est envoye sur le vrai Mainnet.
# Prerequis : anvil (Foundry) et `forge build` deja lance dans contracts/.
set -euo pipefail
cd "$(dirname "$0")/../.."
OFFICIAL=0x49a102A0c04723739F601C158b5d13920aB59D4D
K0=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80 # cle publique par defaut d'anvil
(anvil --chain-id 1 --silent > /tmp/anvil-mainnet.log 2>&1 &)
sleep 2
code() { node -e "console.log(require('./contracts/out/$1.sol/$1.json').deployedBytecode.object)"; }
cast rpc anvil_setCode $OFFICIAL "$(code MockCollection)" > /dev/null
cast rpc anvil_setCode 0xcA11bde05977b3631167028862bE2a173976CA11 "$(code Multicall3Lite)" > /dev/null
cast send $OFFICIAL "mint(address,uint256)" 0x70997970C51812dc3A010C7d01b50e0d17dc79C8 6 --private-key $K0 > /dev/null
cast send $OFFICIAL "mint(address,uint256)" 0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC 6 --private-key $K0 > /dev/null
(node web/e2e-readonly/opensea-mock.mjs > /tmp/opensea-mock.log 2>&1 &)
echo "Faux Mainnet pret (12 jetons) ; doublure OpenSea sur http://127.0.0.1:4010 (cle : test-key)."
