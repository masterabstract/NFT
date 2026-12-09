import { isHex, type Hex } from "viem";
import { getStore } from "@/lib/server/store";
import { publicOffer } from "@/lib/server/sets";
import { verifyAdmin } from "@/lib/server/offers";
import { json, handleError, rateLimit, readJson } from "@/lib/server/http";

export const dynamic = "force-dynamic";

/** GET /api/admin -> statistiques publiques (aucune donnee sensible). */
export async function GET() {
  try {
    const all = await getStore().list({ includeHidden: true });
    const byStatus: Record<string, number> = {};
    for (const o of all) byStatus[o.status] = (byStatus[o.status] ?? 0) + 1;
    return json({
      storage: getStore().kind,
      total: all.length,
      hidden: all.filter((o) => o.hidden).length,
      byStatus,
      recent: all.slice(0, 50).map(publicOffer),
    });
  } catch (e) {
    return handleError(e);
  }
}

/**
 * POST /api/admin  { action: "hide" | "unhide", id, signer, timestamp, signature }
 * Moderation hors chaine (masquer une offre abusive). Necessite la signature d'un admin
 * (owner du contrat ou ADMIN_ADDRESSES). Masquer n'empeche PAS l'execution on-chain.
 */
export async function POST(req: Request) {
  try {
    rateLimit(req, 30);
    const body = ((await readJson(req)) ?? {}) as Record<string, unknown>;
    const { action, id, signer, timestamp, signature } = body ?? {};
    if (action !== "hide" && action !== "unhide") return json({ error: "Unknown action" }, 400);
    if (typeof id !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(id)) return json({ error: "Invalid offer id" }, 400);
    if (typeof signature !== "string" || !isHex(signature)) return json({ error: "Missing signature" }, 400);
    await verifyAdmin(action, id, String(signer), Number(timestamp), signature as Hex);
    const offer = await getStore().update(id as Hex, { hidden: action === "hide" });
    if (!offer) return json({ error: "Offer not found" }, 404);
    return json({ offer: publicOffer(offer) });
  } catch (e) {
    return handleError(e);
  }
}
