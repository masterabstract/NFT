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
export type OpenSeaMeta = { name: string; image: string | null; attributes: { trait_type: string; value: string }[]; openseaUrl: string | null; rank: number | null };

type ApiNft = {
  identifier: string;
  name?: string | null;
  image_url?: string | null;
  display_image_url?: string | null;
  opensea_url?: string;
  traits?: { trait_type: string; value: unknown }[];
  /** Rang de rarete OpenSea (present sur "Get NFT", parfois absent de la liste). */
  rarity?: { rank?: number | null } | null;
};

const validRank = (r: unknown): number | null => (typeof r === "number" && Number.isInteger(r) && r > 0 && r < 1e9 ? r : null);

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
    rank: validRank(n.rarity?.rank),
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

/*
 * Rangs de rarete jeton par jeton ("Get NFT"), pour les jetons affiches uniquement.
 * Cache 24 h par jeton, et budget de requetes par heure pour ne jamais epuiser la cle
 * (les comptes gratuits sont limites). Au-dela du budget, le rang manque simplement.
 */
const RANK_TTL_MS = 24 * 60 * 60 * 1000;
const RANK_BUDGET_PER_HOUR = Number(process.env.OPENSEA_RANK_BUDGET ?? "200");
const rankCache = new Map<string, { rank: number | null; at: number }>();
const inflight = new Map<string, Promise<number | null>>();
let budget = { hour: 0, used: 0 };

function takeBudget() {
  const h = Math.floor(Date.now() / 3_600_000);
  if (budget.hour !== h) budget = { hour: h, used: 0 };
  if (budget.used >= RANK_BUDGET_PER_HOUR) return false;
  budget.used++;
  return true;
}

async function fetchRank(collection: Address, id: string): Promise<number | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8_000);
  try {
    const r = await fetch(`${BASE}/api/v2/chain/ethereum/contract/${collection}/nfts/${encodeURIComponent(id)}`, {
      headers: { "x-api-key": KEY, accept: "application/json" },
      signal: ctrl.signal,
      cache: "no-store",
    });
    if (!r.ok) throw new Error(`OpenSea HTTP ${r.status}`);
    const j = (await r.json()) as { nft?: ApiNft };
    return validRank(j.nft?.rarity?.rank);
  } finally {
    clearTimeout(t);
  }
}

/** Rang deja connu (sans requete), pour la recherche par numero. */
export function cachedRank(id: string): number | null {
  return catalog?.items.get(id)?.rank ?? rankCache.get(id)?.rank ?? null;
}

/** Rangs de rarete des jetons demandes (catalogue d'abord, puis "Get NFT" dans la limite du budget). */
export async function openSeaRanks(collection: Address, ids: string[]): Promise<Map<string, number | null>> {
  const out = new Map<string, number | null>();
  if (!OPENSEA_ENABLED) return out;
  const cat = catalog?.items;
  const todo: string[] = [];
  for (const id of [...new Set(ids)].slice(0, 100)) {
    const fromList = cat?.get(id)?.rank ?? null;
    const cached = rankCache.get(id);
    if (fromList !== null) out.set(id, fromList);
    else if (cached && Date.now() - cached.at < RANK_TTL_MS) out.set(id, cached.rank);
    else todo.push(id);
  }
  // 4 requetes simultanees au plus, et 24 jetons inconnus au plus par appel (temps de reponse
  // borne) : les suivants seront completes aux prochains affichages.
  todo.splice(24);
  for (let i = 0; i < todo.length; i += 4) {
    await Promise.all(
      todo.slice(i, i + 4).map(async (id) => {
        let p = inflight.get(id);
        if (!p) {
          if (!takeBudget()) return;
          p = fetchRank(collection, id)
            .then((rank) => {
              rankCache.set(id, { rank, at: Date.now() });
              return rank;
            })
            .catch(() => null) // erreur passagere : pas de mise en cache, nouvel essai plus tard
            .finally(() => inflight.delete(id));
          inflight.set(id, p);
        }
        out.set(id, await p);
      }),
    );
  }
  return out;
}

export function openSeaAssetUrl(collection: Address, id: string) {
  return `https://opensea.io/assets/ethereum/${collection}/${id}`;
}

export function resetOpenSeaCache() {
  catalog = null;
  rankCache.clear();
}
