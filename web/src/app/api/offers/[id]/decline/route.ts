import { isHex, type Hex } from "viem";
import { declineOffer } from "@/lib/server/offers";
import { json, handleError, rateLimit, readJson } from "@/lib/server/http";

export const dynamic = "force-dynamic";

/** POST /api/offers/:id/decline  { signer, timestamp, signature }  (message EIP-191 signe par le destinataire) */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    rateLimit(req, 20);
    const { id } = await ctx.params;
    if (!/^0x[0-9a-fA-F]{64}$/.test(id)) return json({ error: "Invalid offer id" }, 400);
    const body = ((await readJson(req)) ?? {}) as Record<string, unknown>;
    if (typeof body.signature !== "string" || !isHex(body.signature)) return json({ error: "Missing signature" }, 400);
    const offer = await declineOffer(id as Hex, String(body.signer), Number(body.timestamp), body.signature as Hex);
    return json({ offer });
  } catch (e) {
    return handleError(e);
  }
}
