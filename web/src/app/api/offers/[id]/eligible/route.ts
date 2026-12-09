import { getAddress, isAddress, type Hex } from "viem";
import { getStore } from "@/lib/server/store";
import { getMetadata, tokensOfOwner } from "@/lib/server/tokens";
import { assign, candidatesFor } from "@/lib/server/sets";
import { json, handleError, rateLimit } from "@/lib/server/http";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

/**
 * GET /api/offers/:id/eligible?owner=0x..
 * Pour chaque dragon demande par l'offre : les dragons du wallet qui conviennent, avec leur preuve
 * de Merkle, et une repartition par defaut (un dragon different par emplacement) si elle existe.
 * Les preuves ne sont qu'une aide : le contrat les revérifie et refuse toute preuve fausse.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    rateLimit(req, 120);
    const { id } = await ctx.params;
    const owner = new URL(req.url).searchParams.get("owner") ?? "";
    if (!/^0x[0-9a-fA-F]{64}$/.test(id)) return json({ error: "Invalid offer id" }, 400);
    if (!isAddress(owner)) return json({ error: "Invalid address" }, 400);
    const s = await getStore().get(id as Hex);
    if (!s) return json({ error: "Offer not found" }, 404);
    const cands = candidatesFor(s, await tokensOfOwner(getAddress(owner)));
    const ids = [...new Set(cands.flat().map((c) => c.id))];
    const meta = await getMetadata(ids);
    return json({
      slots: cands.map((list) =>
        list.map((c) => ({ id: c.id, proof: c.proof, name: meta.get(c.id)?.name ?? `#${c.id}`, image: meta.get(c.id)?.image ?? null })),
      ),
      suggestion: assign(cands),
    });
  } catch (e) {
    return handleError(e);
  }
}
