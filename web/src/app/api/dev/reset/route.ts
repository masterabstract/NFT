import { APP_ENV, CHAIN_ID } from "@/lib/config";
import { resetHistoryCache } from "@/lib/server/history";
import { resetTokenCaches } from "@/lib/server/tokens";
import { resetRateLimits, json } from "@/lib/server/http";
import { resetClock } from "@/lib/server/chain";
import { resetRefreshCache } from "@/lib/server/offers";
import { resetSpeciesCache } from "@/lib/server/species";

export const dynamic = "force-dynamic";

/**
 * DEMONSTRATION LOCALE UNIQUEMENT (anvil, chainId 31337) : vide les caches du serveur
 * apres une reinitialisation de la blockchain locale. Renvoie 404 partout ailleurs.
 */
export async function POST() {
  if (CHAIN_ID !== 31337 || APP_ENV === "testnet") return json({ error: "Not found" }, 404);
  resetHistoryCache();
  resetTokenCaches();
  resetRateLimits();
  resetClock();
  resetRefreshCache();
  resetSpeciesCache();
  return json({ ok: true });
}
