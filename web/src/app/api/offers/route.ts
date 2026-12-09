import { getAddress, isAddress } from "viem";
import { getStore } from "@/lib/server/store";
import { tokensOfOwner } from "@/lib/server/tokens";
import { assign, candidatesFor, publicOffer } from "@/lib/server/sets";
import { refreshStatus, validateNewOffer } from "@/lib/server/offers";
import { json, handleError, rateLimit, readJson } from "@/lib/server/http";
import type { OfferStatus } from "@/lib/offer";

export const dynamic = "force-dynamic";

const STATUSES: OfferStatus[] = ["active", "executed", "cancelled", "declined", "expired", "countered"];

/**
 * GET /api/offers?address=0x..&role=maker|taker|any&status=active,executed&tokenId=12&fits=12
 * tokenId : offres qui donnent (ou ont recu) ce dragon. fits : offres que ce dragon peut remplir.
 */
export const maxDuration = 60;

export async function GET(req: Request) {
  try {
    rateLimit(req, 120);
    const url = new URL(req.url);
    const address = url.searchParams.get("address");
    const role = url.searchParams.get("role");
    const status = url.searchParams.get("status");
    const tokenId = url.searchParams.get("tokenId");
    const fits = url.searchParams.get("fits");
    const addr = address && isAddress(address) ? getAddress(address) : undefined;
    const r = role === "maker" || role === "taker" ? role : "any";
    const list = await getStore().list({
      address: addr,
      role: r,
      status: status ? (status.split(",").filter((s) => STATUSES.includes(s as OfferStatus)) as OfferStatus[]) : undefined,
      tokenId: tokenId && /^\d+$/.test(tokenId) ? tokenId : undefined,
    });
    // Rafraichit le statut on-chain des offres encore ouvertes (borne pour limiter les appels RPC).
    const fresh = await Promise.all(
      list.map((o, i) => (i < 50 && (o.status === "active" || o.status === "countered") ? refreshStatus(o).catch(() => o) : o)),
    );
    let filtered = status ? fresh.filter((o) => status.split(",").includes(o.status)) : fresh;
    if (fits && /^\d+$/.test(fits)) filtered = filtered.filter((o) => candidatesFor(o, [fits]).some((c) => c.length > 0));
    // "Offres que je peux accepter" (role=taker) : ouvertes ET je detiens un dragon distinct pour
    // chaque dragon demande.
    // Les offres adressees a moi restent toujours visibles ; "any" (historique) n'est pas filtre.
    if (addr && r === "taker") {
      const mine = await tokensOfOwner(addr).catch(() => [] as string[]);
      filtered = filtered.filter((o) => {
        if (getAddress(o.offer.taker) === addr) return true;
        if (o.status !== "active") return false;
        return o.wants.length === 0 || !!assign(candidatesFor(o, mine));
      });
    }
    return json({ offers: filtered.map(publicOffer), ranks: {} });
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
    return json({ offer: publicOffer(stored) }, 201);
  } catch (e) {
    return handleError(e);
  }
}
