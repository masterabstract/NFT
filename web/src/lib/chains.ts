import { sepolia, foundry, mainnet } from "viem/chains";
import { CHAIN_ID } from "./config";

/**
 * Reseau actif (Ethereum uniquement).
 * - Sepolia : reseau de test, echanges actifs.
 * - anvil (31337) : demonstration locale ou copie locale de Mainnet.
 * - Mainnet : LECTURE SEULE (voir READ_ONLY dans config.ts) ; aucun echange possible.
 */
export function activeChain() {
  if (CHAIN_ID === sepolia.id) return sepolia;
  if (CHAIN_ID === foundry.id) {
    // anvil local : Multicall3 installe a l'adresse canonique par `npm run local:up`
    // (deja present sur une copie de Mainnet), comme sur Sepolia et Mainnet.
    return { ...foundry, contracts: { multicall3: { address: "0xcA11bde05977b3631167028862bE2a173976CA11" as const, blockCreated: 0 } } };
  }
  if (CHAIN_ID === mainnet.id) return mainnet;
  throw new Error(`Unsupported NEXT_PUBLIC_CHAIN_ID: ${CHAIN_ID} (Ethereum only: 1, 11155111 or 31337)`);
}
