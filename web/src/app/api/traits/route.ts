import { getTraitCatalog } from "@/lib/server/sets";
import { json, handleError, rateLimit } from "@/lib/server/http";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

/**
 * GET /api/traits
 * Traits utilisables pour demander des dragons (Species, Origin, Outfit Color, Tier), avec leurs
 * valeurs et le nombre de dragons de chaque valeur. `complete=false` : collection encore en chargement.
 */
export async function GET(req: Request) {
  try {
    rateLimit(req, 120);
    const c = await getTraitCatalog();
    return json({ complete: c.complete, indexed: c.indexed, total: c.total, traits: c.traits });
  } catch (e) {
    return handleError(e);
  }
}
