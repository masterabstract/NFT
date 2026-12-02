import { getAddress, isAddress } from "viem";
import { getHistory, type ChainEvent } from "@/lib/server/history";
import { json, handleError } from "@/lib/server/http";
import { ranksFor } from "@/lib/server/tokens";

export const dynamic = "force-dynamic";

const KINDS: ChainEvent["kind"][] = ["executed", "cancelled", "cancelledAll"];

/** GET /api/history?address=0x..&kind=executed,cancelled&tokenId=12  (source : evenements on-chain) */
export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const address = url.searchParams.get("address");
    const kind = url.searchParams.get("kind");
    const tokenId = url.searchParams.get("tokenId");
    const res = await getHistory({
      address: address && isAddress(address) ? getAddress(address) : undefined,
      kinds: kind ? (kind.split(",").filter((k) => KINDS.includes(k as ChainEvent["kind"])) as ChainEvent["kind"][]) : undefined,
      tokenId: tokenId && /^\d+$/.test(tokenId) ? tokenId : undefined,
      limit: Math.min(Number(url.searchParams.get("limit") ?? 200) || 200, 500),
    });
    const ids = res.events.flatMap((e) => (e.kind === "executed" ? [e.makerTokenId, e.takerTokenId] : [])).slice(0, 100);
    return json({ source: "blockchain", ...res, ranks: await ranksFor(ids) });
  } catch (e) {
    return handleError(e);
  }
}
