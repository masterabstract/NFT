import { getAddress, isAddress } from "viem";
import { getCatalog, ownedRoots, publicSpecies, registeredRoots, SPECIES_TRAIT } from "@/lib/server/species";
import { json, handleError } from "@/lib/server/http";

export const dynamic = "force-dynamic";

/**
 * GET /api/species[?owner=0x..]
 * Liste des especes (trait "species"), racine de Merkle de chacune, et si elle est enregistree
 * dans le contrat. `complete=false` : metadonnees encore en cours de chargement (ne pas enregistrer).
 */
export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const owner = url.searchParams.get("owner");
    const cat = await getCatalog();
    const registered = await registeredRoots(cat.species.map((s) => s.root));
    const owned = owner && isAddress(owner) ? await ownedRoots(getAddress(owner)) : null;
    return json({
      trait: SPECIES_TRAIT,
      complete: cat.complete,
      indexed: cat.indexed,
      total: cat.total,
      withoutSpecies: cat.withoutSpecies,
      species: cat.species.map((s) => ({ ...publicSpecies(s, registered), owned: owned ? owned.includes(s.root) : undefined })),
    });
  } catch (e) {
    return handleError(e);
  }
}
