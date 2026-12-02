import { isAddress, getAddress } from "viem";
import { queryTokens } from "@/lib/server/tokens";
import { json, handleError, rateLimit } from "@/lib/server/http";

export const dynamic = "force-dynamic";

/**
 * GET /api/tokens?owner=0x..&q=12&ids=1,2&trait.Fond=Bleu&limit=60&offset=0
 * Proprietaires lus on-chain, metadonnees depuis tokenURI.
 */
export async function GET(req: Request) {
  try {
    rateLimit(req, 240);
    const url = new URL(req.url);
    const owner = url.searchParams.get("owner");
    const ids = url.searchParams.get("ids");
    const traits: Record<string, string> = {};
    url.searchParams.forEach((v, k) => {
      if (k.startsWith("trait.") && v) traits[k.slice(6)] = v;
    });
    const res = await queryTokens({
      owner: owner && isAddress(owner) ? getAddress(owner) : undefined,
      ids: ids ? ids.split(",").filter((x) => /^\d+$/.test(x)).slice(0, 100) : undefined,
      q: url.searchParams.get("q") ?? undefined,
      traits,
      limit: Math.min(Number(url.searchParams.get("limit") ?? 60) || 60, 200),
      offset: Math.max(Number(url.searchParams.get("offset") ?? 0) || 0, 0),
    });
    return json(res);
  } catch (e) {
    return handleError(e);
  }
}
