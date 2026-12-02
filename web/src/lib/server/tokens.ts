import "server-only";
import { erc721Abi, getAddress, type Address } from "viem";
import { publicClient, readMany, requireCollection } from "./chain";
import { CHAIN_ID } from "../config";
import { OPENSEA_ENABLED, openSeaAssetUrl, openSeaCatalog, openSeaRanks } from "./opensea";

export type Attribute = { trait_type: string; value: string };
export type TokenInfo = {
  id: string;
  owner: Address | null;
  name: string;
  image: string | null;
  attributes: Attribute[];
  /** Lien OpenSea (Mainnet uniquement). */
  openseaUrl: string | null;
  /** Rang de rarete OpenSea (affiche a la place du numero de jeton), null si inconnu. */
  rank: number | null;
};

/** Rangs de rarete des jetons (OpenSea, Mainnet). Objet simple pour les reponses JSON. */
export async function ranksFor(ids: string[]): Promise<Record<string, number>> {
  // Rang de rarete desactive (numero de jeton affiche a la place) : plus aucun appel "Get NFT".
  if (process.env.OPENSEA_RANKS !== "true" || !OPENSEA_ENABLED || !ids.length) return {};
  const m = await openSeaRanks(requireCollection(), ids).catch(() => new Map<string, number | null>());
  const out: Record<string, number> = {};
  for (const [id, r] of m) if (r !== null) out[id] = r;
  return out;
}

const IPFS_GATEWAY = process.env.IPFS_GATEWAY || "https://ipfs.io/ipfs/";
const OWNERS_TTL_MS = 30_000;
const ERC721_ENUMERABLE = "0x780e9d63";
const supportsAbi = [{ type: "function", name: "supportsInterface", stateMutability: "view", inputs: [{ type: "bytes4" }], outputs: [{ type: "bool" }] }] as const;
const enumAbi = [{ type: "function", name: "tokenOfOwnerByIndex", stateMutability: "view", inputs: [{ type: "address" }, { type: "uint256" }], outputs: [{ type: "uint256" }] }] as const;

let firstIdCache: bigint | null = null;
/** Premier tokenId : COLLECTION_FIRST_TOKEN_ID, sinon detection automatique (0 si ownerOf(0) existe, sinon 1). */
export async function firstTokenId(): Promise<bigint> {
  if (process.env.COLLECTION_FIRST_TOKEN_ID) return BigInt(process.env.COLLECTION_FIRST_TOKEN_ID);
  if (firstIdCache !== null) return firstIdCache;
  const collection = requireCollection();
  firstIdCache = await publicClient
    .readContract({ address: collection, abi: erc721Abi, functionName: "ownerOf", args: [0n] })
    .then(() => 0n)
    .catch(() => 1n);
  return firstIdCache;
}

let enumerableCache: boolean | null = null;
export async function isEnumerable(): Promise<boolean> {
  if (enumerableCache !== null) return enumerableCache;
  const collection = requireCollection();
  enumerableCache = await publicClient
    .readContract({ address: collection, abi: supportsAbi, functionName: "supportsInterface", args: [ERC721_ENUMERABLE] })
    .catch(() => false);
  return enumerableCache;
}

/**
 * NFT detenus par un wallet, lus en direct (jamais depuis le cache) :
 * ERC721Enumerable si disponible (rapide), sinon balanceOf + parcours des proprietaires.
 */
export async function tokensOfOwner(owner: Address): Promise<string[]> {
  const collection = requireCollection();
  const balance = await publicClient.readContract({ address: collection, abi: erc721Abi, functionName: "balanceOf", args: [owner] });
  if (balance === 0n) return [];
  if (await isEnumerable()) {
    const ids = await readMany<bigint>(
      Array.from({ length: Number(balance) }, (_, i) => ({ address: collection, abi: enumAbi as never, functionName: "tokenOfOwnerByIndex", args: [owner, BigInt(i)] })),
    );
    if (ids.every((x) => x !== null)) return ids.map((x) => x!.toString()).sort((a, b) => Number(BigInt(a) - BigInt(b)));
  }
  // Cache (30 s) d'abord ; relecture complete seulement si le compte ne correspond pas au solde reel.
  const o = getAddress(owner);
  const pick = (m: Map<string, Address | null>) => [...m.entries()].filter(([, w]) => w === o).map(([id]) => id);
  const cached = pick(await getOwners());
  if (BigInt(cached.length) === balance) return cached;
  return pick(await getOwners(true));
}

/** Cache en memoire (par instance serveur). Les proprietaires sont toujours relus on-chain. */
const metaCache = new Map<string, { name: string; image: string | null; attributes: Attribute[] }>();
let ownersCache: { at: number; owners: Map<string, Address | null> } | null = null;

export function resolveUri(uri: string | null | undefined): string | null {
  if (!uri) return null;
  if (uri.startsWith("ipfs://")) return IPFS_GATEWAY + uri.slice(7).replace(/^ipfs\//, "");
  if (uri.startsWith("ar://")) return "https://arweave.net/" + uri.slice(5);
  if (uri.startsWith("data:") || uri.startsWith("http://") || uri.startsWith("https://")) return uri;
  return null;
}

/** Determine les identifiants a parcourir : totalSupply() si disponible, sinon COLLECTION_MAX_SUPPLY. */
/**
 * Identifiants a parcourir.
 * - COLLECTION_MAX_SUPPLY (recommande) : nombre total de NFT jamais mintes (ex. 2222). Fiable meme
 *   apres des burns.
 * - Sinon totalSupply(), puis on sonde au-dela : dans les collections ERC721A, totalSupply()
 *   DIMINUE quand des NFT sont brules, ce qui ferait disparaitre les derniers numeros.
 */
const cap = () => BigInt(process.env.COLLECTION_INDEX_LIMIT ?? "10000");

async function baseCount(collection: Address): Promise<{ count: bigint; probe: boolean }> {
  // COLLECTION_MAX_SUPPLY n'est qu'un MINIMUM : on lit aussi totalSupply() et on sonde au-dela,
  // car un chiffre trop bas (ex. le nombre de NFT existants au lieu du plus grand numero) cachait
  // des dragons.
  const env = /^\d+$/.test(process.env.COLLECTION_MAX_SUPPLY ?? "") ? BigInt(process.env.COLLECTION_MAX_SUPPLY!) : 0n;
  const supply = (await publicClient
    .readContract({
      address: collection,
      abi: [{ type: "function", name: "totalSupply", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] }],
      functionName: "totalSupply",
    })
    .catch(() => null)) as bigint | null;
  if (supply === null && env === 0n) throw new Error("Cannot determine the collection size: set COLLECTION_MAX_SUPPLY");
  const count = supply !== null && supply > env ? supply : env;
  return { count, probe: true };
}

/** Adresses de destruction : personne ne peut en sortir un NFT (Pocket Dragons y a envoye ses NFT brules). */
const BURN_ADDRESSES = new Set(["0x0000000000000000000000000000000000000000", "0x000000000000000000000000000000000000dead"]);

const range = (first: bigint, from: bigint, n: bigint) => Array.from({ length: Number(n) }, (_, i) => first + from + BigInt(i));

export async function getOwners(force = false): Promise<Map<string, Address | null>> {
  if (!force && ownersCache && Date.now() - ownersCache.at < OWNERS_TTL_MS) return ownersCache.owners;
  const collection = requireCollection();
  const first = await firstTokenId();
  const { count, probe } = await baseCount(collection);
  const limit = count > cap() ? cap() : count;
  const owners = new Map<string, Address | null>();

  const scan = async (ids: bigint[]) => {
    const res = await readMany<Address>(ids.map((id) => ({ address: collection, abi: erc721Abi, functionName: "ownerOf", args: [id] })));
    // Un dragon detenu par une adresse "poubelle" (0x...dEaD, adresse zero) est BRULE : il n'existe plus.
    ids.forEach((id, i) => owners.set(id.toString(), res[i] && !BURN_ADDRESSES.has(res[i]!.toLowerCase()) ? getAddress(res[i]!) : null));
    return res;
  };
  await scan(range(first, 0n, limit));

  // Sondage au-dela de totalSupply() (collections ERC721A ou les brulures font baisser totalSupply,
  // et les evolutions creent de nouveaux numeros) : arret apres 500 numeros consecutifs inexistants.
  if (probe) {
    let next = limit;
    let emptyRun = 0n;
    while (next < cap() && emptyRun < 500n) {
      const res = await scan(range(first, next, 100n));
      next += 100n;
      emptyRun = res.every((r) => r === null) ? emptyRun + 100n : 0n;
    }
  }

  // Source complementaire : la liste OpenSea (tous les NFT existants qu'elle connait). Tout numero
  // absent du parcours est lu on-chain : la blockchain reste la seule source des proprietaires.
  if (OPENSEA_ENABLED) {
    const cat = await openSeaCatalog(collection).catch(() => null);
    const extra = [...(cat?.keys() ?? [])].filter((id) => /^\d+$/.test(id) && !owners.has(id)).map((id) => BigInt(id));
    for (let i = 0; i < extra.length; i += 500) await scan(extra.slice(i, i + 500));
  }
  ownersCache = { at: Date.now(), owners };
  return owners;
}

/**
 * Le serveur ne va chercher des metadonnees que sur des adresses publiques en HTTPS
 * (ou IPFS/Arweave via passerelle HTTPS). Refuse http:// et les reseaux internes, sauf en
 * demonstration locale (anvil), ou les metadonnees de test sont servies par le site lui-meme.
 */
function isAllowedRemote(url: string): boolean {
  if (CHAIN_ID === 31337) return true;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "https:") return false;
  const h = u.hostname.toLowerCase();
  if (h === "localhost" || h.endsWith(".local") || h.endsWith(".internal")) return false;
  if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h)) return false;
  if (h.startsWith("[") || h === "::1") return false; // IPv6 litterale : refusee par prudence
  return true;
}

/** Execute fn sur chaque element avec au plus `limit` operations simultanees. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i], i);
      }
    }),
  );
  return out;
}

async function fetchJson(url: string): Promise<unknown> {
  if (url.startsWith("data:application/json")) {
    const [, payload] = url.split(",", 2);
    const raw = url.includes(";base64") ? Buffer.from(payload, "base64").toString("utf8") : decodeURIComponent(payload);
    return JSON.parse(raw);
  }
  if (!isAllowedRemote(url)) throw new Error("Metadata URL not allowed");
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    const r = await fetch(url, { signal: ctrl.signal, redirect: "error", next: { revalidate: 3600 } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const text = await r.text();
    if (text.length > 256_000) throw new Error("Metadata too large");
    return JSON.parse(text);
  } finally {
    clearTimeout(t);
  }
}

/** Sanitize : on ne garde que des chaines simples, jamais de HTML ni de script. */
function cleanAttributes(raw: unknown): Attribute[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((a) => a && typeof a === "object" && "trait_type" in a && "value" in a)
    .map((a) => ({ trait_type: String(a.trait_type).slice(0, 64), value: String(a.value).slice(0, 128) }))
    .slice(0, 50);
}

/** Remplit le cache depuis le catalogue OpenSea (prioritaire, rafraichi chaque heure). */
async function fillFromOpenSea(ids: string[] | null) {
  if (!OPENSEA_ENABLED) return;
  const cat = await openSeaCatalog(requireCollection());
  if (!cat) return;
  for (const [id, m] of cat) {
    if (ids && !ids.includes(id)) continue;
    metaCache.set(id, { name: m.name, image: m.image, attributes: m.attributes });
  }
}

export async function getMetadata(ids: string[]) {
  const collection = requireCollection();
  await fillFromOpenSea(ids.length > 500 ? null : ids);
  const missing = ids.filter((id) => !metaCache.has(id));
  if (missing.length) {
    const uris = await readMany<string>(
      missing.map((id) => ({ address: collection, abi: erc721Abi, functionName: "tokenURI", args: [BigInt(id)] })),
    );
    await mapLimit(missing, 8, async (id, i) => {
        const url = resolveUri(uris[i]);
        let meta = { name: `#${id}`, image: null as string | null, attributes: [] as Attribute[] };
        if (url) {
          try {
            const j = (await fetchJson(url)) as Record<string, unknown>;
            meta = {
              name: typeof j.name === "string" ? j.name.slice(0, 100) : `#${id}`,
              image: resolveUri(typeof j.image === "string" ? j.image : null),
              attributes: cleanAttributes(j.attributes),
            };
            metaCache.set(id, meta);
          } catch {
            // Metadonnees indisponibles : on n'enregistre pas en cache pour reessayer plus tard.
          }
        }
        if (!url) metaCache.set(id, meta); // pas de tokenURI : inutile de reessayer
      });
  }
  return new Map(ids.map((id) => [id, metaCache.get(id) ?? { name: `#${id}`, image: null, attributes: [] }]));
}

let warming: Promise<unknown> | null = null;
/** Charge en tache de fond les metadonnees de toute la collection (pour les filtres d'attributs). */
function warmAll(ids: string[]) {
  if (warming) return;
  const todo = ids.filter((id) => !metaCache.has(id));
  if (!todo.length) return;
  warming = (async () => {
    // OpenSea d'abord (quelques requetes pour toute la collection), puis tokenURI pour le reste.
    await fillFromOpenSea(null).catch(() => null);
    const rest = todo.filter((id) => !metaCache.has(id));
    for (let i = 0; i < rest.length; i += 100) await getMetadata(rest.slice(i, i + 100)).catch(() => null);
  })().finally(() => {
    warming = null;
  });
}

/**
 * Attend que les metadonnees de TOUTE la collection soient chargees (au plus `timeoutMs`).
 * Utilise pour construire les listes d'especes, qui doivent etre completes.
 */
export async function loadAllMetadata(timeoutMs = 25_000) {
  const owners = await getOwners();
  const ids = [...owners.keys()].filter((id) => owners.get(id) !== null);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (ids.every((id) => metaCache.has(id))) break;
    warmAll(ids);
    const w = warming;
    if (!w) break;
    await Promise.race([w, new Promise((r) => setTimeout(r, Math.max(0, deadline - Date.now())))]);
  }
  const meta = new Map<string, { name: string; image: string | null; attributes: Attribute[] }>();
  for (const id of ids) {
    const m = metaCache.get(id);
    if (m) meta.set(id, m);
  }
  return { ids, meta };
}

export type TokenQuery = { owner?: Address; ids?: string[]; q?: string; traits?: Record<string, string>; limit?: number; offset?: number };

export async function queryTokens(
  query: TokenQuery,
): Promise<{ tokens: TokenInfo[]; total: number; traits: Record<string, string[]>; metaIndexed: number; metaTotal: number }> {
  const owners = await getOwners();
  let ids = [...owners.keys()].filter((id) => owners.get(id) !== null);
  warmAll(ids);
  if (query.ids) {
    const wanted = new Set(query.ids);
    ids = ids.filter((id) => wanted.has(id));
  }
  if (query.owner) {
    // Source directe on-chain pour le wallet (pas de cache) : evite d'afficher un NFT deja echange.
    const mine = new Set(await tokensOfOwner(getAddress(query.owner)));
    ids = [...mine].filter((id) => !query.ids || query.ids.includes(id));
    for (const id of mine) owners.set(id, getAddress(query.owner));
  }
  if (query.q) {
    const q = query.q.replace(/^#/, "").trim();
    // Le numero affiche est le rang de rarete (s'il est connu) ; on cherche aussi par numero de jeton.
    if (/^\d+$/.test(q)) ids = ids.filter((id) => id.includes(q));
  }

  const hasTraits = query.traits && Object.keys(query.traits).length > 0;
  // Filtres d'attributs : on utilise les metadonnees DEJA chargees (chargement complet en tache de
  // fond). La reponse indique combien sont chargees, pour signaler un resultat encore incomplet.
  const allIds = [...owners.keys()].filter((id) => owners.get(id) !== null);
  const metaIndexed = allIds.filter((id) => metaCache.has(id)).length;

  if (hasTraits) {
    ids = ids.filter((id) => {
      const attrs = metaCache.get(id)?.attributes ?? [];
      return Object.entries(query.traits!).every(([k, v]) => attrs.some((a) => a.trait_type === k && a.value === v));
    });
  }

  const traits: Record<string, string[]> = {};
  for (const m of metaCache.values()) {
    for (const a of m.attributes) {
      const list = (traits[a.trait_type] ??= []);
      if (!list.includes(a.value)) list.push(a.value);
    }
  }
  for (const k of Object.keys(traits)) traits[k].sort();

  const total = ids.length;
  const page = ids.slice(query.offset ?? 0, (query.offset ?? 0) + (query.limit ?? 60));
  const pageMeta = await getMetadata(page);
  const ranks = await ranksFor(page);
  return {
    total,
    traits,
    metaIndexed,
    metaTotal: allIds.length,
    tokens: page.map((id) => ({
      id,
      owner: owners.get(id) ?? null,
      ...pageMeta.get(id)!,
      openseaUrl: CHAIN_ID === 1 ? openSeaAssetUrl(requireCollection(), id) : null,
      rank: ranks[id] ?? null,
    })),
  };
}

export function invalidateOwners() {
  ownersCache = null;
}

/** Demo locale uniquement : oublie tous les caches (apres reinitialisation d'anvil). */
export function resetTokenCaches() {
  ownersCache = null;
  firstIdCache = null;
  enumerableCache = null;
  metaCache.clear();
}
