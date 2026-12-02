#!/usr/bin/env bash
# REPETITION GENERALE du deploiement Mainnet, en LOCAL : une chaine anvil qui se presente comme
# Ethereum Mainnet (chainId 1), la collection de test a l'adresse officielle, et le VRAI script
# de deploiement. Rien n'est envoye sur le vrai Mainnet. Ecrit web/.env.local pour ce mode.
set -euo pipefail
cd "$(dirname "$0")/../.."
OFFICIAL=0x49a102A0c04723739F601C158b5d13920aB59D4D
RPC=http://127.0.0.1:8545
K0=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80 # cle publique d'anvil (compte 0)
ADMIN=0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266 # admin ET tresorerie (choix du porteur de projet)
bash web/e2e-readonly/fake-mainnet.sh
cd contracts
OFFLINE=${FORGE_OFFLINE:+--offline}

echo "1) Sans confirmation, le script doit refuser Mainnet :"
if COLLECTION_ADDRESS=$OFFICIAL TREASURY_ADDRESS=$ADMIN OWNER_ADDRESS=$ADMIN forge script script/Deploy.s.sol $OFFLINE --rpc-url $RPC --private-key $K0 --broadcast > /tmp/d1.log 2>&1; then
  echo "ECHEC : deploiement accepte sans confirmation"; exit 1; fi
grep -q "CONFIRM_MAINNET" /tmp/d1.log && echo "   refuse, comme prevu"

echo "2) Avec une autre collection, le script doit refuser :"
OTHER=$(cast send --private-key $K0 --rpc-url $RPC --create "$(node -e "console.log(require('./out/MockCollection.sol/MockCollection.json').bytecode.object)")$(cast abi-encode 'c(string)' x | cut -c3-)" --json | node -e "process.stdin.on('data',d=>console.log(JSON.parse(d).contractAddress))")
if CONFIRM_MAINNET=JE-DEPLOIE-SUR-MAINNET COLLECTION_ADDRESS=$OTHER TREASURY_ADDRESS=$ADMIN OWNER_ADDRESS=$ADMIN forge script script/Deploy.s.sol $OFFLINE --rpc-url $RPC --private-key $K0 --broadcast > /tmp/d2.log 2>&1; then
  echo "ECHEC : autre collection acceptee"; exit 1; fi
grep -q "collection officielle" /tmp/d2.log && echo "   refuse, comme prevu"

echo "3) Deploiement confirme, exactement comme sur le vrai Mainnet :"
CONFIRM_MAINNET=JE-DEPLOIE-SUR-MAINNET COLLECTION_ADDRESS=$OFFICIAL TREASURY_ADDRESS=$ADMIN OWNER_ADDRESS=$ADMIN \
  forge script script/Deploy.s.sol $OFFLINE --rpc-url $RPC --private-key $K0 --broadcast > /tmp/d3.log 2>&1
EXCHANGE=$(grep "TrocExchange deploye" /tmp/d3.log | grep -o "0x[0-9a-fA-F]\{40\}")
BLOCK=$(cast block-number --rpc-url $RPC)
echo "   TrocExchange : $EXCHANGE (bloc $BLOCK)"
cd ../web
cat > .env.local <<ENV
NEXT_PUBLIC_CHAIN_ID=1
NEXT_PUBLIC_MAINNET_TRADING=true
NEXT_PUBLIC_EXCHANGE_ADDRESS=$EXCHANGE
EXCHANGE_DEPLOY_BLOCK=$BLOCK
RPC_URL=$RPC
NEXT_PUBLIC_RPC_URL=$RPC
OPENSEA_API_KEY=test-key
OPENSEA_API_BASE=http://127.0.0.1:4010
COLLECTION_MAX_SUPPLY=12
ENV
echo "web/.env.local ecrit (mode Mainnet reel, sur la chaine locale). Lancez : npm run build && npm run test:e2e:mainnet"
