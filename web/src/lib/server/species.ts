import "server-only";
import type { Address, Hex } from "viem";
import { getAddress } from "viem";
import { readMany } from "./chain";
import { loadAllMetadata, tokensOfOwner } from "./tokens";
import { trocExchangeAbi } from "../abi/TrocExchange";
import { EXCHANGE_ADDRESS } from "../config";
import { buildSpeciesTree, type SpeciesTree } from "../species";

/**
 * Especes de la collection, lues dans le trait "species" des metadonnees (nom du trait
 * configurable : SPECIES_TRAIT, insensible a la casse).
 *
 * Pour chaque espece, le serveur construit l'arbre de Merkle de ses tokenIds. L'administrateur
 * enregistre les racines dans le contrat (liste officielle) ; ensuite, c'est le CONTRAT qui
 * verifie l'espece a chaque echange, avec la preuve fournie. Le serveur ne fait que fabriquer
 * les preuves : une preuve fausse est refusee on-chain.
 */
export const SPECIES_TRAIT = (process.env.SPECIES_TRAIT || "species").trim();
const CATALOG_TTL_MS = 10 * 60_000;

export type Species = { label: string; root: Hex; count: number; sampleId: string; image: string | null; tree: SpeciesTree };
type Catalog = {
  complete: boolean;
  indexed: number;
  total: number;
  withoutSpecies: number;
  species: Species[];
  byToken: Map<string, Species>;
  byRoot: Map<string, Species>;
  at: number;
};

let cache: Catalog | null = null;
let building: Promise<Catalog> | null = null;

export function speciesOf(attrs: { trait_type: string; value: string }[]): string | null {
  const t = SPECIES_TRAIT.toLowerCase();
  const a = attrs.find((x) => x.trait_type.trim().toLowerCase() === t);
  const v = a?.value.trim();
  return v ? v : null;
}

async function build(): Promise<Catalog> {
  const { ids, meta } = await loadAllMetadata();
  const groups = new Map<string, string[]>();
  let withoutSpecies = 0;
  for (const id of ids) {
    const m = meta.get(id);
    const label = m ? speciesOf(m.attributes) : null;
    if (!label) {
      withoutSpecies++;
      continue;
    }
    // Regroupement insensible a la casse ("Ember" et "ember" = meme espece), libelle du premier rencontre.
    const key = [...groups.keys()].find((k) => k.toLowerCase() === label.toLowerCase()) ?? label;
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(id);
  }
  const species: Species[] = [...groups.entries()]
    .map(([label, tokenIds]) => {
      const tree = buildSpeciesTree(tokenIds);
      const sampleId = [...tokenIds].sort((a, b) => Number(BigInt(a) - BigInt(b)))[0];
      return { label, root: tree.root, count: tree.size, sampleId, image: meta.get(sampleId)?.image ?? null, tree };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
  const byToken = new Map<string, Species>();
  for (const s of species) for (const id of groups.get(s.label)!) byToken.set(id, s);
  const complete = meta.size === ids.length && ids.length > 0;
  return {
    complete,
    indexed: meta.size,
    total: ids.length,
    withoutSpecies,
    species,
    byToken,
    byRoot: new Map(species.map((s) => [s.root, s])),
    at: Date.now(),
  };
}

/** Catalogue des especes (mis en cache 10 min une fois complet ; reconstruit tant qu'il est incomplet). */
export async function getCatalog(force = false): Promise<Catalog> {
  if (!force && cache && cache.complete && Date.now() - cache.at < CATALOG_TTL_MS) return cache;
  if (!building) {
    building = build()
      .then((c) => (cache = c))
      .finally(() => {
        building = null;
      });
  }
  return building;
}

export function resetSpeciesCache() {
  cache = null;
}

/** Racines enregistrees dans le contrat (liste officielle). null si aucun contrat d'echange. */
export async function registeredRoots(roots: Hex[]): Promise<Map<string, boolean> | null> {
  if (!EXCHANGE_ADDRESS || !roots.length) return null;
  const res = await readMany<boolean>(
    roots.map((r) => ({ address: EXCHANGE_ADDRESS!, abi: trocExchangeAbi, functionName: "isSpeciesRoot", args: [r] })),
  );
  return new Map(roots.map((r, i) => [r.toLowerCase(), res[i] === true]));
}

export async function speciesByRoot(root: string): Promise<Species | null> {
  return (await getCatalog()).byRoot.get(root.toLowerCase()) ?? null;
}

/** Dragons d'un wallet appartenant a une espece, avec la preuve a fournir au contrat. */
export async function eligibleTokens(root: string, owner: Address) {
  const sp = await speciesByRoot(root);
  if (!sp) return { species: null, tokens: [] as { id: string; proof: Hex[] }[] };
  const mine = await tokensOfOwner(getAddress(owner));
  const tokens = mine.map((id) => ({ id, proof: sp.tree.proof(id) })).filter((t): t is { id: string; proof: Hex[] } => t.proof !== null);
  return { species: sp, tokens };
}

/** Le wallet possede-t-il au moins un dragon de cette espece ? */
export async function ownsSpecies(root: string, owner: Address) {
  return (await eligibleTokens(root, owner)).tokens.length > 0;
}

/** Racines des especes dont le wallet possede au moins un dragon (pour "offres que je peux accepter"). */
export async function ownedRoots(owner: Address): Promise<string[]> {
  const cat = await getCatalog();
  const mine = await tokensOfOwner(getAddress(owner));
  return [...new Set(mine.map((id) => cat.byToken.get(id)?.root).filter((r): r is Hex => !!r))];
}

/** Vue publique (sans les arbres). */
export function publicSpecies(s: Species, registered: Map<string, boolean> | null) {
  return { label: s.label, root: s.root, count: s.count, sampleId: s.sampleId, image: s.image, registered: registered ? registered.get(s.root) ?? false : null };
}
