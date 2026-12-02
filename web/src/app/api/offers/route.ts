import { getAddress, isAddress } from "viem";
import { ownedRoots } from "@/lib/server/species";
import { getStore } from "@/lib/server/store";
import { ranksFor } from "@/lib/server/tokens";
import { refreshStatus, validateNewOffer } from "@/lib/server/offers";
import { json, handleError, rateLimit, readJson } from "@/lib/server/http";
import type { OfferStatus } from "@/lib/offer";

export const dynamic = "force-dynamic";

const STATUSES: OfferStatus[] = ["active", "executed", "cancelled", "declined", "expired", "countered"];

/** GET /api/offers?address=0x..&role=maker|taker|any&status=active,executed&tokenId=12&species=0x.. */
export const maxDuration = 60;

export async function GET(req: Request) {
  try {
    rateLimit(req, 120);
    const url = new URL(req.url);
    const address = url.searchParams.get("address");
    const role = url.searchParams.get("role");
    const status = url.searchParams.get("status");
    const tokenId = url.searchParams.get("tokenId");
    const species = url.searchParams.get("species");
    const addr = address && isAddress(address) ? getAddress(address) : undefined;
    const r = role === "maker" || role === "taker" ? role : "any";
    // "Offres que je peux accepter" : celles qui demandent une espece dont je possede un dragon.
    const speciesRoots = addr && r !== "maker" ? (await ownedRoots(addr).catch(() => [])).map((x) => x.toLowerCase()) : undefined;
    const list = await getStore().list({
      address: addr,
      role: r,
      speciesRoots,
      speciesRoot: species && /^0x[0-9a-fA-F]{64}$/.test(species) ? species : undefined,
      status: status ? (status.split(",").filter((s) => STATUSES.includes(s as OfferStatus)) as OfferStatus[]) : undefined,
      tokenId: tokenId && /^\d+$/.test(tokenId) ? tokenId : undefined,
    });
    // Rafraichit le statut on-chain des offres encore ouvertes (borne pour limiter les appels RPC).
    const fresh = await Promise.all(
      list.map((o, i) => (i < 50 && (o.status === "active" || o.status === "countered") ? refreshStatus(o).catch(() => o) : o)),
    );
    const filtered = status ? fresh.filter((o) => status.split(",").includes(o.status)) : fresh;
    const ids = filtered.flatMap((o) => [o.offer.makerTokenId, ...(o.filledTokenId ? [o.filledTokenId] : [])]);
    return json({ offers: filtered, ranks: await ranksFor(ids) });
  } catch (e) {
    return handleError(e);
  }
}

/** POST /api/offers  { offer, signature, parentId?, message? } */
export async function POST(req: Request) {
  try {
    rateLimit(req, 20);
    const body = await readJson(req);
    const stored = await validateNewOffer(body);
    const store = getStore();
    await store.insert(stored);
    if (stored.parentId) await store.update(stored.parentId, { status: "countered" });
    return json({ offer: stored }, 201);
  } catch (e) {
    return handleError(e);
  }
}
