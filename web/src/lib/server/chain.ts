import "server-only";
import { createPublicClient, http, erc721Abi, type Address } from "viem";
import { activeChain } from "../chains";
import { COLLECTION_ADDRESS, EXCHANGE_ADDRESS, READ_ONLY } from "../config";
import { trocExchangeAbi } from "../abi/TrocExchange";

/** RPC_URL est SERVEUR uniquement (peut contenir une cle Alchemy/Infura). */
const chain = activeChain();
export const publicClient = createPublicClient({
  chain,
  transport: http((process.env.RPC_URL ?? "").trim().replace(/^["']|["']$/g, "").trim() || chain.rpcUrls.default.http[0]),
  cacheTime: 1_000, // numero de bloc rafraichi au plus toutes les secondes (defaut viem : 4 s)
});

/** Erreur "service indisponible" : configuration absente ou echanges fermes (lecture seule). */
export class ServiceUnavailableError extends Error {}

/** Collection seule : suffit pour la galerie (y compris Mainnet en lecture seule). */
export function requireCollection(): Address {
  if (!COLLECTION_ADDRESS) throw new ServiceUnavailableError("The collection address is not configured yet.");
  return COLLECTION_ADDRESS;
}

/** Collection + contrat d'echange : exige pour tout ce qui touche aux echanges. */
export function requireAddresses(): { collection: Address; exchange: Address } {
  const collection = requireCollection();
  if (READ_ONLY) throw new ServiceUnavailableError("Trading is not open yet on this network (view-only mode).");
  if (!EXCHANGE_ADDRESS) throw new ServiceUnavailableError("The exchange contract address is not configured yet.");
  return { collection, exchange: EXCHANGE_ADDRESS };
}

/**
 * Verifie (une fois, puis en cache) que le contrat d'echange configure pointe bien vers la
 * collection configuree et sur le bon reseau. Protege contre une adresse collee par erreur.
 */
let exchangeChecked: Promise<void> | null = null;
export function assertExchangeConsistent(): Promise<void> {
  const { collection, exchange } = requireAddresses();
  exchangeChecked ??= (async () => {
    const [rpcChain, col] = await Promise.all([
      publicClient.getChainId(),
      publicClient.readContract({ address: exchange, abi: trocExchangeAbi, functionName: "COLLECTION" }).catch(() => null),
    ]);
    if (rpcChain !== chain.id) throw new ServiceUnavailableError(`The RPC is on chain ${rpcChain}, expected ${chain.id}. Fix RPC_URL.`);
    if (!col || col.toLowerCase() !== collection.toLowerCase()) {
      throw new ServiceUnavailableError("The configured exchange contract is not the Pocket Dragons Swap contract for this collection. Check NEXT_PUBLIC_EXCHANGE_ADDRESS.");
    }
  })().catch((e) => {
    exchangeChecked = null; // nouvel essai au prochain appel
    throw e;
  });
  return exchangeChecked;
}

let multicallBroken = false;
/** Chemin de lecture utilise au dernier appel (expose pour les tests et l'administration). */
export let lastReadPath: "multicall3" | "individual" | null = null;

/**
 * Lit plusieurs valeurs en parallele. Utilise Multicall3 si le reseau le fournit (Sepolia),
 * sinon des appels individuels par paquets (anvil local).
 */
export async function readMany<T>(
  calls: { address: Address; abi: typeof erc721Abi | typeof trocExchangeAbi; functionName: string; args: readonly unknown[] }[],
): Promise<(T | null)[]> {
  if (calls.length === 0) return [];
  if (chain.contracts?.multicall3 && !multicallBroken) {
    try {
      const out: (T | null)[] = [];
      for (let i = 0; i < calls.length; i += 500) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const res = await publicClient.multicall({ contracts: calls.slice(i, i + 500) as any, allowFailure: true });
        for (const r of res) out.push(r.status === "success" ? (r.result as T) : null);
      }
      lastReadPath = "multicall3";
      return out;
    } catch (e) {
      // Multicall3 absent ou RPC qui le refuse : on bascule sur des appels individuels.
      console.warn("Multicall3 indisponible, lecture appel par appel :", (e as Error).message.slice(0, 120));
      multicallBroken = true;
    }
  }
  lastReadPath = "individual";
  const out: (T | null)[] = [];
  for (let i = 0; i < calls.length; i += 25) {
    const batch = await Promise.all(
      calls.slice(i, i + 25).map((c) =>
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        publicClient.readContract(c as any).then((v) => v as T).catch(() => null),
      ),
    );
    out.push(...batch);
  }
  return out;
}

let clock: { at: number; ts: bigint } | null = null;
/** Demo locale uniquement : oublie l'heure en cache (apres reinitialisation d'anvil). */
export function resetClock() {
  clock = null;
}
/** Heure de la blockchain (timestamp du dernier bloc), mise en cache 5 s. C'est elle que le contrat utilise. */
export async function chainNow(): Promise<bigint> {
  if (clock && Date.now() - clock.at < 5000) return clock.ts;
  const b = await publicClient.getBlock();
  clock = { at: Date.now(), ts: b.timestamp };
  return b.timestamp;
}
