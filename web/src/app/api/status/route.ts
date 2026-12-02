import { erc721Abi } from "viem";
import { publicClient, requireCollection, lastReadPath, assertExchangeConsistent } from "@/lib/server/chain";
import { firstTokenId, getOwners, isEnumerable } from "@/lib/server/tokens";
import { storeKind } from "@/lib/server/store";
import { APP_ENV, CHAIN_ID, EXCHANGE_ADDRESS, OFFICIAL_COLLECTION_MAINNET, READ_ONLY, TRADING_ENABLED } from "@/lib/config";
import { json, handleError } from "@/lib/server/http";
import { OPENSEA_ENABLED, openSeaError } from "@/lib/server/opensea";

export const dynamic = "force-dynamic";

/** GET /api/status : diagnostic public de la configuration (aucun secret). */
export async function GET() {
  try {
    const collection = requireCollection();
    const exchange = EXCHANGE_ADDRESS;
    const supports = [{ type: "function", name: "supportsInterface", stateMutability: "view", inputs: [{ type: "bytes4" }], outputs: [{ type: "bool" }] }] as const;
    const [rpcChainId, block, name, symbol, erc721, exchangeCode] = await Promise.all([
      publicClient.getChainId(),
      publicClient.getBlockNumber(),
      publicClient.readContract({ address: collection, abi: erc721Abi, functionName: "name" }).catch(() => null),
      publicClient.readContract({ address: collection, abi: erc721Abi, functionName: "symbol" }).catch(() => null),
      publicClient.readContract({ address: collection, abi: supports, functionName: "supportsInterface", args: ["0x80ac58cd"] }).catch(() => false),
      exchange ? publicClient.getCode({ address: exchange }) : Promise.resolve(undefined),
    ]);
    return json({
      env: APP_ENV,
      chainId: CHAIN_ID,
      rpcChainId,
      rpcMatches: rpcChainId === CHAIN_ID,
      block: block.toString(),
      collection: { address: collection, isOfficial: collection.toLowerCase() === OFFICIAL_COLLECTION_MAINNET.toLowerCase(), name, symbol, erc721, enumerable: await isEnumerable(), firstTokenId: (await firstTokenId()).toString() },
      exchange: {
        address: exchange,
        deployed: !!exchangeCode && exchangeCode !== "0x",
        // Le contrat d'echange pointe-t-il vers la bonne collection ? (null : pas de contrat)
        consistent: exchange && TRADING_ENABLED ? await assertExchangeConsistent().then(() => true, () => false) : null,
      },
      // Nombre de dragons existants trouves (proprietaire lu on-chain) et plus grand numero.
      tokens: await getOwners()
        .then((m) => {
          const ids = [...m.entries()].filter(([, o]) => o !== null).map(([id]) => BigInt(id));
          return { existing: ids.length, highestId: ids.reduce((a, b) => (b > a ? b : a), 0n).toString() };
        })
        .catch((e) => ({ error: (e as Error).message.slice(0, 120) })),
      readOnly: READ_ONLY,
      opensea: { enabled: OPENSEA_ENABLED, lastError: openSeaError },
      tradingEnabled: TRADING_ENABLED,
      readPath: lastReadPath,
      storage: storeKind(),
    });
  } catch (e) {
    return handleError(e);
  }
}
