import { getAddress, isAddress } from "viem";
import { eligibleTokens } from "@/lib/server/species";
import { getMetadata, ranksFor } from "@/lib/server/tokens";
import { json, handleError, rateLimit } from "@/lib/server/http";

export const maxDuration = 60;

export const dynamic = "force-dynamic";

/**
 * GET /api/species/eligible?root=0x..&owner=0x..
 * Dragons du wallet qui appartiennent a l'espece demandee, avec leur preuve de Merkle.
 * La preuve n'est qu'une aide : le contrat la revérifie et refuse toute preuve fausse.
 */
export async function GET(req: Request) {
  try {
    rateLimit(req, 120);
    const url = new URL(req.url);
    const root = url.searchParams.get("root") ?? "";
    const owner = url.searchParams.get("owner") ?? "";
    if (!/^0x[0-9a-fA-F]{64}$/.test(root)) return json({ error: "Invalid species" }, 400);
    if (!isAddress(owner)) return json({ error: "Invalid address" }, 400);
    const { species, tokens } = await eligibleTokens(root, getAddress(owner));
    if (!species) {
      const { getCatalog } = await import("@/lib/server/species");
      if (!(await getCatalog()).complete) return json({ error: "The species list is still loading. Please try again in a minute." }, 503);
      return json({ error: "Unknown species" }, 404);
    }
    const [meta, ranks] = await Promise.all([getMetadata(tokens.map((t) => t.id)), ranksFor(tokens.map((t) => t.id))]);
    return json({
      species: { label: species.label, root: species.root, count: species.count },
      tokens: tokens.map((t) => ({ id: t.id, proof: t.proof, name: meta.get(t.id)?.name ?? `#${t.id}`, image: meta.get(t.id)?.image ?? null, rank: ranks[t.id] ?? null })),
    });
  } catch (e) {
    return handleError(e);
  }
}
