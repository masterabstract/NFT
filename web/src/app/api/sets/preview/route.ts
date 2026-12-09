import { resolveWant } from "@/lib/server/sets";
import { json, handleError, rateLimit, readJson } from "@/lib/server/http";
import { createOfferSchema } from "@/lib/server/offers";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

const wantsSchema = createOfferSchema.shape.wants;

/**
 * POST /api/sets/preview  { wants: [{kind:"token",tokenId} | {kind:"traits",traits:{...}}] }
 * -> pour chaque dragon demande : la racine a signer, le nombre de dragons acceptes et quelques exemples.
 * Le serveur revérifie tout a la creation de l'offre, et le contrat a l'execution.
 */
export async function POST(req: Request) {
  try {
    rateLimit(req, 60);
    const body = (await readJson(req)) as { wants?: unknown };
    const parsed = wantsSchema.safeParse(body?.wants);
    if (!parsed.success) return json({ error: "Invalid request" }, 400);
    const out = [];
    for (const w of parsed.data) {
      const r = await resolveWant(w);
      out.push({ ...r.spec, root: r.root, count: r.count, sample: r.tokenIds.slice(0, 6) });
    }
    return json({ wants: out });
  } catch (e) {
    return handleError(e);
  }
}
