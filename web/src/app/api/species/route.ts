import { getAddress, isAddress } from "viem";
import { getCatalog, publicSpecies, registeredRoots, SPECIES_TRAIT } from "@/lib/server/species";
import { getMetadata, ranksFor, tokensOfOwner } from "@/lib/server/tokens";
import { json, handleError, rateLimit } from "@/lib/server/http";

// Premier chargement du catalogue (metadonnees de toute la collection) : peut prendre du temps.
export const maxDuration = 60;

export const dynamic = "force-dynamic";

/**
 * GET /api/species[?owner=0x..]
 * Liste des especes (trait "species"), racine de Merkle de chacune, et si elle est enregistree
 * dans le contrat. `complete=false` : metadonnees encore en cours de chargement (ne pas enregistrer).
 * Avec `owner` : les dragons de ce wallet, regroupes par espece (`mine`, lus en direct on-chain).
 */
export async function GET(req: Request) {
  try {
    rateLimit(req, 120);
    const url = new URL(req.url);
    const owner = url.searchParams.get("owner");
    const cat = await getCatalog();
    const registered = await registeredRoots(cat.species.map((s) => s.root));

    let mineBy: Map<string, { id: string; name: string; image: string | null; rank: number | null }[]> | null = null;
    if (owner && isAddress(owner)) {
      const ids = await tokensOfOwner(getAddress(owner));
      const [meta, ranks] = await Promise.all([getMetadata(ids), ranksFor(ids)]);
      mineBy = new Map();
      for (const id of ids) {
        const sp = cat.byToken.get(id);
        if (!sp) continue;
        const m = meta.get(id);
        (mineBy.get(sp.root) ?? mineBy.set(sp.root, []).get(sp.root)!).push({ id, name: m?.name ?? `#${id}`, image: m?.image ?? null, rank: ranks[id] ?? null });
      }
    }

    return json({
      trait: SPECIES_TRAIT,
      complete: cat.complete,
      indexed: cat.indexed,
      total: cat.total,
      withoutSpecies: cat.withoutSpecies,
      species: cat.species.map((s) => {
        const mine = mineBy ? mineBy.get(s.root) ?? [] : undefined;
        return { ...publicSpecies(s, registered), owned: mine ? mine.length > 0 : undefined, mine };
      }),
    });
  } catch (e) {
    return handleError(e);
  }
}
