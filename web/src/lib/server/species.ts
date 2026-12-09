import "server-only";
import type { Hex } from "viem";
import { loadAllMetadata } from "./tokens";
import { buildSpeciesTree, type SpeciesTree } from "../species";

/**
 * Especes de la collection, lues dans le trait "species" des metadonnees (nom du trait
 * configurable : SPECIES_TRAIT, insensible a la casse).
 *
 * Sert a l'AFFICHAGE (galerie, regroupement de "Mes dragons", page About). Les echanges, eux,
 * reposent sur les ensembles signes par chaque auteur d'offre (voir sets.ts) : il n'y a plus de
 * liste officielle d'especes dans le contrat.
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

export async function speciesByRoot(root: string): Promise<Species | null> {
  return (await getCatalog()).byRoot.get(root.toLowerCase()) ?? null;
}

/** Vue publique (sans les arbres). */
export function publicSpecies(s: Species) {
  return { label: s.label, root: s.root, count: s.count, sampleId: s.sampleId, image: s.image };
}
