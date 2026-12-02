import type { Hex } from "viem";
import { getStore } from "@/lib/server/store";
import { refreshStatus } from "@/lib/server/offers";
import { invalidateOwners } from "@/lib/server/tokens";
import { json, handleError, rateLimit } from "@/lib/server/http";

export const dynamic = "force-dynamic";

/**
 * POST /api/offers/:id/sync
 * Appele apres une transaction (execution ou annulation). Le serveur NE CROIT PAS le client :
 * il relit l'etat directement sur la blockchain.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    rateLimit(req, 60);
    const { id } = await ctx.params;
    if (!/^0x[0-9a-fA-F]{64}$/.test(id)) return json({ error: "Invalid offer id" }, 400);
    const s = await getStore().get(id as Hex);
    if (!s) return json({ error: "Offer not found" }, 404);
    const offer = await refreshStatus(s, true);
    if (offer.status === "executed") invalidateOwners();
    return json({ offer });
  } catch (e) {
    return handleError(e);
  }
}
