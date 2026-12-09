import type { Hex } from "viem";
import { getStore } from "@/lib/server/store";
import { executability, refreshStatus } from "@/lib/server/offers";
import { json, handleError } from "@/lib/server/http";
import { publicOffer } from "@/lib/server/sets";

export const dynamic = "force-dynamic";

/** GET /api/offers/:id  -> offre + statut on-chain + problemes d'executabilite + fil des contre-offres */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    if (!/^0x[0-9a-fA-F]{64}$/.test(id)) return json({ error: "Invalid offer id" }, 400);
    const store = getStore();
    const s = await store.get(id as Hex);
    if (!s) return json({ error: "Offer not found" }, 404);
    const offer = await refreshStatus(s, true);
    const issues = offer.status === "active" || offer.status === "countered" ? await executability(offer) : [];

    // Fil de negociation : remonte les parents, puis les contre-offres directes.
    const thread = [];
    let cur = offer.parentId ? await store.get(offer.parentId) : null;
    for (let depth = 0; cur && depth < 20; depth++) {
      thread.unshift(cur);
      cur = cur.parentId ? await store.get(cur.parentId) : null;
    }
    const counters = await store.list({ parentId: offer.id });
    return json({ offer: publicOffer(offer), issues, thread: thread.map(publicOffer), counters: counters.map(publicOffer), ranks: {} });
  } catch (e) {
    return handleError(e);
  }
}
