import type { Hex } from "viem";
import { verifyTransaction } from "@/lib/server/history";
import { json, handleError, rateLimit } from "@/lib/server/http";
import { ranksFor } from "@/lib/server/tokens";

export const dynamic = "force-dynamic";

/** GET /api/history/tx/:hash -> recu relu sur la chaine, evenements et transferts de NFT decodes. */
export async function GET(req: Request, ctx: { params: Promise<{ hash: string }> }) {
  try {
    rateLimit(req, 60);
    const { hash } = await ctx.params;
    if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) return json({ error: "Invalid transaction hash" }, 400);
    const res = await verifyTransaction(hash as Hex);
    if (!res) return json({ error: "Transaction not found on this network" }, 404);
    return json({ ...res, ranks: await ranksFor(res.nftTransfers.map((t) => t.tokenId)) });
  } catch (e) {
    return handleError(e);
  }
}
