"use client";
import { useQuery } from "@tanstack/react-query";
import type { StoredOffer } from "./offer";

export type Attribute = { trait_type: string; value: string };
export type Token = { id: string; owner: `0x${string}` | null; name: string; image: string | null; attributes: Attribute[]; openseaUrl?: string | null };

async function get<T>(url: string): Promise<T> {
  const r = await fetch(url, { cache: "no-store" });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Erreur ${r.status}`);
  return j as T;
}

export async function post<T>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Erreur ${r.status}`);
  return j as T;
}

export type TokenParams = { owner?: string; q?: string; ids?: string[]; traits?: Record<string, string>; limit?: number; offset?: number };

export function useTokens(p: TokenParams, enabled = true) {
  const sp = new URLSearchParams();
  if (p.owner) sp.set("owner", p.owner);
  if (p.q) sp.set("q", p.q);
  if (p.ids?.length) sp.set("ids", p.ids.join(","));
  if (p.limit) sp.set("limit", String(p.limit));
  if (p.offset) sp.set("offset", String(p.offset));
  for (const [k, v] of Object.entries(p.traits ?? {})) if (v) sp.set(`trait.${k}`, v);
  const url = `/api/tokens?${sp}`;
  return useQuery({
    // Tant que les attributs se chargent cote serveur, on rafraichit toutes les 5 s.
    refetchInterval: (q) => (q.state.data && q.state.data.metaIndexed < q.state.data.metaTotal ? 5000 : false),
    queryKey: ["tokens", url],
    queryFn: () => get<{ tokens: Token[]; total: number; traits: Record<string, string[]>; metaIndexed: number; metaTotal: number }>(url),
    enabled,
  });
}

export function useOffers(params: { address?: string; role?: "maker" | "taker" | "any"; status?: string; tokenId?: string }, enabled = true) {
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => v && sp.set(k, v));
  return useQuery({
    queryKey: ["offers", sp.toString()],
    queryFn: () => get<{ offers: StoredOffer[] }>(`/api/offers?${sp}`),
    enabled,
  });
}

export function useOffer(id: string) {
  return useQuery({
    enabled: /^0x[0-9a-fA-F]{64}$/.test(id),
    queryKey: ["offer", id],
    queryFn: () => get<{ offer: StoredOffer; issues: string[]; thread: StoredOffer[]; counters: StoredOffer[] }>(`/api/offers/${id}`),
  });
}

export { get };
