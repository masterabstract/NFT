import "server-only";
import type { Address } from "viem";
import { CHAIN_ID } from "../config";

/**
 * Source d'AFFICHAGE OpenSea (noms, images, traits), pour Ethereum Mainnet.
 * La propriete des NFT n'est JAMAIS lue ici : elle reste lue sur la blockchain (et le contrat
 * d'echange la reverifie a l'execution).
 *
 * OPENSEA_API_KEY : cle serveur (secret), gratuite sur https://opensea.io/settings/developer
 * OPENSEA_API_BASE : facultatif, pour les tests (defaut https://api.opensea.io)
 */
export type OpenSeaMeta = { name: string; image: string | null; attributes: { trait_type: string; value: string }[]; openseaUrl: string | null };

type ApiNft = {
  identifier: string;
  name?: string | null;
  image_url?: string | null;
  display_image_url?: string | null;
  opensea_url?: string;
  traits?: { trait_type: string; value: unknown }[];
};

/** Espaces et guillemets colles par erreur retires (cause frequente d'erreur 401). */
const KEY = (process.env.OPENSEA_API_KEY ?? "").trim().replace(/^["']|["']$/g, "").trim();
const BASE = (process.env.OPENSEA_API_BASE || "https://api.opensea.io").replace(/\/$/, "");
const TTL_MS = 60 * 60 * 1000; // catalogue rafraichi au plus une fois par heure

/** OpenSea n'est utilise que sur Mainnet (seul reseau ou la collection officielle existe). */
export const OPENSEA_ENABLED = KEY.length > 0 && CHAIN_ID === 1;

let catalog: { at: number; items: Map<string, OpenSeaMeta> } | null = null;
let loading: Promise<Map<string, OpenSeaMeta>> | null = null;
export let openSeaError: string | null = null;

/** Seules les images https sont gardees (jamais de script, d'URL locale ou de data: arbitraire). */
function safeImage(u: string | null | undefined): string | null {
  if (!u) return null;
  try {
    return new URL(u).protocol === "https:" ? u : null;
  } catch {
    return null;
  }
}

function toMeta(n: ApiNft): OpenSeaMeta {
  return {
    name: (n.name ?? `#${n.identifier}`).slice(0, 100),
    image: safeImage(n.display_image_url) ?? safeImage(n.image_url),
    attributes: (n.traits ?? [])
      .filter((t) => t && typeof t.trait_type === "string")
      .slice(0, 50)
      .map((t) => ({ trait_type: String(t.trait_type).slice(0, 64), value: String(t.value).slice(0, 128) })),
    openseaUrl: n.opensea_url && n.opensea_url.startsWith("https://opensea.io/") ? n.opensea_url : null,
  };
}

async function fetchPage(collection: Address, next: string | null, limit: number) {
  const url = new URL(`${BASE}/api/v2/chain/ethereum/contract/${collection}/nfts`);
  url.searchParams.set("limit", String(limit));
  if (next) url.searchParams.set("next", next);
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15_000);
  try {
    const r = await fetch(url, { headers: { "x-api-key": KEY, accept: "application/json" }, signal: ctrl.signal, cache: "no-store" });
    if (r.status === 429) throw new Error("OpenSea rate limit reached (429)");
    if (!r.ok) throw new Error(`OpenSea HTTP ${r.status}`);
    return (await r.json()) as { nfts: ApiNft[]; next?: string | null };
  } finally {
    clearTimeout(t);
  }
}

async function loadAll(collection: Address): Promise<Map<string, OpenSeaMeta>> {
  const items = new Map<string, OpenSeaMeta>();
  let next: string | null = null;
  let limit = 200;
  for (let page = 0; page < 500; page++) {
    let res;
    try {
      res = await fetchPage(collection, next, limit);
    } catch (e) {
      // Certaines limites refusent 200 par page : on reessaie avec 50 une fois.
      if (limit === 200 && /HTTP 400/.test((e as Error).message)) {
        limit = 50;
        page--;
        continue;
      }
      throw e;
    }
    for (const n of res.nfts ?? []) if (n?.identifier !== undefined) items.set(String(n.identifier), toMeta(n));
    next = res.next ?? null;
    if (!next) break;
  }
  return items;
}

/** Catalogue complet de la collection (pagine), garde en memoire une heure. */
export async function openSeaCatalog(collection: Address): Promise<Map<string, OpenSeaMeta> | null> {
  if (!OPENSEA_ENABLED) return null;
  const fresh = catalog && Date.now() - catalog.at < TTL_MS;
  if (fresh) return catalog!.items;
  if (!loading) {
    loading = loadAll(collection)
      .then((items) => {
        catalog = { at: Date.now(), items };
        openSeaError = null;
        return items;
      })
      .catch((e) => {
        openSeaError = (e as Error).message;
        console.warn("OpenSea indisponible, repli sur tokenURI :", openSeaError);
        return catalog?.items ?? new Map<string, OpenSeaMeta>();
      })
      .finally(() => {
        loading = null;
      });
  }
  // Premier chargement : on attend. Rafraichissement : on sert l'ancien catalogue pendant ce temps.
  return catalog ? catalog.items : loading;
}

export function openSeaAssetUrl(collection: Address, id: string) {
  return `https://opensea.io/assets/ethereum/${collection}/${id}`;
}

export function resetOpenSeaCache() {
  catalog = null;
}
