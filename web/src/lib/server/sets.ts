import "server-only";
import type { Hex } from "viem";
import { loadAllMetadata } from "./tokens";
import { buildSpeciesTree as buildTokenSet, speciesLeaf as tokenLeaf, type SpeciesTree } from "../species";
import type { StoredOffer, WantSpec } from "../offer";
import { HttpError } from "./httpError";

/**
 * Ensembles de dragons acceptables pour un dragon demande.
 *
 * Un dragon demande est soit un dragon precis (#137), soit une combinaison de traits
 * (ex. Species=Acid ET Outfit Color=Water ; aucun trait = n'importe quel dragon). Le serveur
 * calcule la liste des numeros correspondants et sa racine de Merkle, que l'auteur SIGNE : le
 * contrat n'acceptera qu'un dragon de cette liste. La liste est un instantane pris a la creation
 * de l'offre (les traits peuvent evoluer ensuite) : elle est conservee avec l'offre pour pouvoir
 * fabriquer les preuves au moment de l'acceptation.
 */
export const TRADE_TRAITS = (process.env.TRADE_TRAITS || "Species,Origin,Outfit Color,Tier")
  .split(",")
  .map((t) => t.trim())
  .filter(Boolean);

const CATALOG_TTL_MS = 10 * 60_000;
const norm = (s: string) => s.trim().toLowerCase();

type TraitCatalog = {
  complete: boolean;
  indexed: number;
  total: number;
  /** Traits utilisables, avec leurs valeurs et le nombre de dragons de chaque valeur. */
  traits: { name: string; values: { value: string; count: number }[] }[];
  /** tokenId -> traits utilisables (nom canonique -> valeur canonique). */
  byToken: Map<string, Record<string, string>>;
  at: number;
};

let cache: TraitCatalog | null = null;
let building: Promise<TraitCatalog> | null = null;

async function build(): Promise<TraitCatalog> {
  const { ids, meta } = await loadAllMetadata();
  const byToken = new Map<string, Record<string, string>>();
  // Nom et valeur "canoniques" : premiere orthographe rencontree (regroupement insensible a la casse).
  const canonName = new Map(TRADE_TRAITS.map((t) => [norm(t), t]));
  const canonValue = new Map<string, Map<string, string>>();
  const counts = new Map<string, Map<string, number>>();
  for (const id of ids) {
    const m = meta.get(id);
    if (!m) continue;
    const rec: Record<string, string> = {};
    for (const a of m.attributes) {
      const name = canonName.get(norm(a.trait_type));
      const raw = a.value.trim();
      if (!name || !raw) continue;
      const vals = canonValue.get(name) ?? canonValue.set(name, new Map()).get(name)!;
      const value = vals.get(norm(raw)) ?? vals.set(norm(raw), raw).get(norm(raw))!;
      rec[name] = value;
      const c = counts.get(name) ?? counts.set(name, new Map()).get(name)!;
      c.set(value, (c.get(value) ?? 0) + 1);
    }
    byToken.set(id, rec);
  }
  return {
    complete: meta.size === ids.length && ids.length > 0,
    indexed: meta.size,
    total: ids.length,
    traits: TRADE_TRAITS.map((name) => ({
      name,
      values: [...(counts.get(name)?.entries() ?? [])].map(([value, count]) => ({ value, count })).sort((a, b) => a.value.localeCompare(b.value)),
    })),
    byToken,
    at: Date.now(),
  };
}

export async function getTraitCatalog(force = false): Promise<TraitCatalog> {
  if (!force && cache && cache.complete && Date.now() - cache.at < CATALOG_TTL_MS) return cache;
  building ??= build()
    .then((c) => (cache = c))
    .finally(() => {
      building = null;
    });
  return building;
}

export function resetSetsCache() {
  cache = null;
}

export type ResolvedWant = { spec: WantSpec; root: Hex; tokenIds: string[]; count: number };

/** Transforme une demande en ensemble de numeros + racine. Refuse toute demande invalide ou vide. */
export async function resolveWant(spec: WantSpec): Promise<ResolvedWant> {
  const cat = await getTraitCatalog();
  if (spec.kind === "token") {
    if (!/^\d+$/.test(spec.tokenId)) throw new HttpError(400, "Invalid dragon number");
    if (!cat.byToken.has(spec.tokenId)) {
      if (!cat.complete) throw new HttpError(503, "The collection is still loading. Please try again in a minute.");
      throw new HttpError(400, `Dragon #${spec.tokenId} does not exist`);
    }
    return { spec: { kind: "token", tokenId: spec.tokenId }, root: tokenLeaf(BigInt(spec.tokenId)), tokenIds: [spec.tokenId], count: 1 };
  }
  if (!cat.complete) throw new HttpError(503, "The collection is still loading. Please try again in a minute.");
  // Normalise les traits : noms autorises seulement, valeurs existantes, orthographe canonique.
  const traits: Record<string, string> = {};
  for (const [k, v] of Object.entries(spec.traits ?? {})) {
    const t = cat.traits.find((x) => norm(x.name) === norm(k));
    if (!t) throw new HttpError(400, `Trait "${k}" cannot be used in an offer`);
    const val = t.values.find((x) => norm(x.value) === norm(String(v)));
    if (!val) throw new HttpError(400, `No dragon has ${t.name}: ${v}`);
    traits[t.name] = val.value;
  }
  const tokenIds = [...cat.byToken.entries()]
    .filter(([, rec]) => Object.entries(traits).every(([k, v]) => rec[k] === v))
    .map(([id]) => id);
  if (!tokenIds.length) throw new HttpError(400, "No dragon matches these traits");
  const tree = buildTokenSet(tokenIds);
  return { spec: { kind: "traits", traits }, root: tree.root, tokenIds, count: tree.size };
}

/** Arbres des emplacements d'une offre, reconstruits a partir des listes conservees. */
const treeCache = new Map<string, SpeciesTree>();
function treeOf(tokenIds: string[], root: Hex): SpeciesTree {
  const hit = treeCache.get(root);
  if (hit) return hit;
  const t = buildTokenSet(tokenIds);
  if (t.root.toLowerCase() !== root.toLowerCase()) throw new Error("Stored set does not match its root");
  if (treeCache.size > 500) treeCache.clear();
  treeCache.set(root, t);
  return t;
}

/** Pour chaque emplacement : les dragons du wallet qui le remplissent, avec leur preuve. */
export function candidatesFor(stored: StoredOffer, myTokens: string[]): { id: string; proof: Hex[] }[][] {
  const mine = new Set(myTokens);
  const exclude = new Set(stored.offer.makerTokenIds);
  return stored.wants.map((w) => {
    const ids = (w as { tokenIds?: string[] }).tokenIds ?? [];
    const tree = treeOf(ids, w.root);
    return ids.filter((id) => mine.has(id) && !exclude.has(id)).map((id) => ({ id, proof: tree.proof(id)! }));
  });
}

export { assign } from "../matching";

/** Retire les listes de numeros (volumineuses) avant d'envoyer une offre au navigateur. */
export function publicOffer(o: StoredOffer): StoredOffer {
  return { ...o, wants: o.wants.map(({ ...w }) => { delete (w as { tokenIds?: string[] }).tokenIds; return w; }) };
}
