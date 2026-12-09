"use client";
import { useQuery } from "@tanstack/react-query";
import type { StoredOffer, WantSpec } from "./offer";

export type Attribute = { trait_type: string; value: string };
export type Token = { id: string; owner: `0x${string}` | null; name: string; image: string | null; attributes: Attribute[]; openseaUrl?: string | null; rank?: number | null };
export type MyDragon = { id: string; name: string; image: string | null; rank: number | null };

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

export type SpeciesInfo = { label: string; root: `0x${string}`; count: number; sampleId: string; image: string | null; owned?: boolean; mine?: MyDragon[] };
export type SpeciesCatalog = { trait: string; complete: boolean; indexed: number; total: number; withoutSpecies: number; species: SpeciesInfo[]; unsorted?: MyDragon[] };

/** Especes de la collection (+ celles que possede `owner`). */
export function useSpecies(owner?: string, enabled = true) {
  const url = `/api/species${owner ? `?owner=${owner}` : ""}`;
  return useQuery({
    queryKey: ["species", url],
    queryFn: () => get<SpeciesCatalog>(url),
    refetchInterval: (q) => (q.state.data && !q.state.data.complete ? 5000 : false),
    enabled,
  });
}

export type TraitInfo = { name: string; values: { value: string; count: number }[] };
/** Traits utilisables pour demander des dragons, avec leurs valeurs. */
export function useTraits(enabled = true) {
  return useQuery({
    queryKey: ["traits"],
    queryFn: () => get<{ complete: boolean; indexed: number; total: number; traits: TraitInfo[] }>("/api/traits"),
    refetchInterval: (q) => (q.state.data && !q.state.data.complete ? 5000 : false),
    enabled,
  });
}

export type WantPreview = WantSpec & { root: `0x${string}`; count: number; sample: string[] };
/** Racine a signer et nombre de dragons acceptes pour chaque dragon demande. */
export function previewWants(wants: WantSpec[]) {
  return post<{ wants: WantPreview[] }>("/api/sets/preview", { wants });
}

export type EligibleToken = { id: string; name: string; image: string | null; proof: `0x${string}`[] };
/** Pour chaque dragon demande par une offre : mes dragons qui conviennent (avec preuve). */
export function useOfferEligible(id?: string, owner?: string, enabled = true) {
  const url = `/api/offers/${id}/eligible?owner=${owner}`;
  return useQuery({
    queryKey: ["eligible", url],
    queryFn: () => get<{ slots: EligibleToken[][]; suggestion: string[] | null }>(url),
    enabled: enabled && !!id && !!owner,
  });
}

/** Espece d'un token d'apres ses attributs (nom du trait insensible a la casse). */
export function speciesOfToken(t: { attributes: Attribute[] } | undefined, trait = "species") {
  const a = t?.attributes.find((x) => x.trait_type.trim().toLowerCase() === trait.toLowerCase());
  return a?.value.trim() || null;
}

export function useOffers(params: { address?: string; role?: "maker" | "taker" | "any"; status?: string; tokenId?: string; fits?: string }, enabled = true) {
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => v && sp.set(k, v));
  return useQuery({
    queryKey: ["offers", sp.toString()],
    queryFn: () => get<{ offers: StoredOffer[]; ranks: Record<string, number> }>(`/api/offers?${sp}`),
    enabled,
  });
}

export function useOffer(id: string) {
  return useQuery({
    enabled: /^0x[0-9a-fA-F]{64}$/.test(id),
    queryKey: ["offer", id],
    queryFn: () => get<{ offer: StoredOffer; issues: string[]; thread: StoredOffer[]; counters: StoredOffer[]; ranks: Record<string, number> }>(`/api/offers/${id}`),
  });
}

export { get };
