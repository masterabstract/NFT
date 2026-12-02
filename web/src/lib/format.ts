import { formatEther, parseEther, type Address } from "viem";
import { EXPLORER_URL } from "./config";

export function shortAddress(a?: string | null) {
  if (!a) return "";
  return a.slice(0, 6) + "…" + a.slice(-4);
}

/** 1500000000000000n -> "0.0015" */
export function formatEth(wei: bigint, maxDecimals = 5) {
  const s = formatEther(wei);
  const [i, d = ""] = s.split(".");
  // Petits montants : on garde assez de decimales pour ne jamais afficher "0" a tort.
  const firstSig = d.search(/[1-9]/);
  const keep = i === "0" && firstSig >= maxDecimals ? firstSig + 2 : maxDecimals;
  const dec = d.slice(0, keep).replace(/0+$/, "");
  return dec ? `${i}.${dec}` : i;
}

/** Accepte "0.05" ou "0,05". Retourne null si invalide. */
export function parseEthInput(v: string): bigint | null {
  const clean = v.trim().replace(",", ".");
  if (!clean) return 0n;
  if (!/^\d+(\.\d{0,18})?$/.test(clean)) return null;
  try {
    return parseEther(clean);
  } catch {
    return null;
  }
}

export function txUrl(hash: string) {
  return EXPLORER_URL ? `${EXPLORER_URL}/tx/${hash}` : null;
}
export function addressUrl(a: Address) {
  return EXPLORER_URL ? `${EXPLORER_URL}/address/${a}` : null;
}

export function formatDate(ts: bigint | number | string) {
  const d = typeof ts === "string" ? new Date(ts) : new Date(Number(ts) * 1000);
  return d.toLocaleString("en-US", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function timeLeft(expiry: bigint) {
  const s = Number(expiry) - Math.floor(Date.now() / 1000);
  if (s <= 0) return "expired";
  if (s < 3600) return `${Math.ceil(s / 60)} min`;
  if (s < 86400) {
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return m ? `${h} h ${m} min` : `${h} h`;
  }
  const d = Math.floor(s / 86400);
  return `${d} day${d > 1 ? "s" : ""}`;
}

export type Ranks = Record<string, number>;

/** Rang de rarete au format "#1 424" (espace insecable fine entre les milliers). */
export function formatRank(rank: number) {
  return "#" + String(rank).replace(/\B(?=(\d{3})+(?!\d))/g, "\u202f");
}

/**
 * Libelle d'un dragon : son rang de rarete OpenSea ("#1 424") quand il est connu,
 * sinon son numero de jeton ("Token 137"), pour ne jamais confondre les deux.
 */
export function dragonLabel(id: string | bigint, rank?: number | null) {
  return rank ? formatRank(rank) : `Token ${id}`;
}
