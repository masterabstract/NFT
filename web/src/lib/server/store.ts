import "server-only";
import { ServiceUnavailableError } from "./chain";
import { promises as fs } from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Hex } from "viem";
import type { OfferStatus, StoredOffer } from "../offer";

/**
 * Stockage des offres signees.
 * - Supabase/PostgreSQL si SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY sont definis (production).
 * - Sinon : fichier JSON local `.data/offers.json` (PROVISOIRE, developpement uniquement,
 *   ne fonctionne pas sur un hebergement serverless type Vercel).
 *
 * Le stockage n'est jamais une source de verite pour l'execution : le contrat revérifie tout.
 */
/**
 * role "taker" = offres que l'adresse POURRAIT accepter : adressees a elle, ou ouvertes a tous
 * (hors les siennes). L'appelant verifie ensuite qu'elle detient bien de quoi remplir chaque
 * emplacement demande.
 */
export type OfferFilter = {
  address?: string;
  role?: "maker" | "taker" | "any";
  status?: OfferStatus[];
  includeHidden?: boolean;
  tokenId?: string;
  parentId?: string;
};

const ZERO = "0x0000000000000000000000000000000000000000";

export interface OfferStore {
  kind: "supabase" | "json";
  list(filter: OfferFilter): Promise<StoredOffer[]>;
  get(id: Hex): Promise<StoredOffer | null>;
  insert(o: StoredOffer): Promise<void>;
  update(id: Hex, patch: Partial<Pick<StoredOffer, "status" | "hidden" | "txHash" | "filledTokenIds">>): Promise<StoredOffer | null>;
}

function matches(o: StoredOffer, f: OfferFilter): boolean {
  if (!f.includeHidden && o.hidden) return false;
  if (f.parentId && o.parentId !== f.parentId) return false;
  if (f.status && !f.status.includes(o.status)) return false;
  if (f.tokenId && !o.offer.makerTokenIds.includes(f.tokenId) && !(o.filledTokenIds ?? []).includes(f.tokenId)) return false;
  if (f.address) {
    const a = f.address.toLowerCase();
    const isMaker = o.offer.maker.toLowerCase() === a;
    const taker = o.offer.taker.toLowerCase();
    const isTaker = taker === a || (taker === ZERO && !isMaker);
    if (f.role === "maker" && !isMaker) return false;
    if (f.role === "taker" && !isTaker) return false;
    // "any" : offres qui me concernent nommement (auteur ou destinataire designe).
    if ((!f.role || f.role === "any") && !isMaker && taker !== a) return false;
  }
  return true;
}

// ---------------------------------------------------------------- JSON (dev)
class JsonStore implements OfferStore {
  kind = "json" as const;
  private file = path.join(process.cwd(), ".data", "offers.json");
  private lock: Promise<unknown> = Promise.resolve();

  private async read(): Promise<StoredOffer[]> {
    try {
      return JSON.parse(await fs.readFile(this.file, "utf8"));
    } catch {
      return [];
    }
  }
  private async write(all: StoredOffer[]) {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const tmp = this.file + ".tmp";
    await fs.writeFile(tmp, JSON.stringify(all, null, 2));
    await fs.rename(tmp, this.file);
  }
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.lock.then(fn, fn);
    this.lock = run.catch(() => null);
    return run;
  }

  async list(f: OfferFilter) {
    return (await this.read()).filter((o) => matches(o, f)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  async get(id: Hex) {
    return (await this.read()).find((o) => o.id === id) ?? null;
  }
  insert(o: StoredOffer) {
    return this.serial(async () => {
      const all = await this.read();
      if (all.some((x) => x.id === o.id)) throw new Error("Offre deja enregistree");
      all.push(o);
      await this.write(all);
    });
  }
  update(id: Hex, patch: Partial<StoredOffer>) {
    return this.serial(async () => {
      const all = await this.read();
      const i = all.findIndex((x) => x.id === id);
      if (i < 0) return null;
      all[i] = { ...all[i], ...patch, updatedAt: new Date().toISOString() };
      await this.write(all);
      return all[i];
    });
  }
}

// ---------------------------------------------------------------- Supabase
type Row = {
  id: string;
  offer: StoredOffer["offer"];
  signature: string;
  status: OfferStatus;
  parent_id: string | null;
  message: string | null;
  hidden: boolean;
  tx_hash: string | null;
  maker: string;
  taker: string;
  token_ids: string[];
  wants: StoredOffer["wants"];
  filled_token_ids: string[] | null;
  created_at: string;
  updated_at: string;
};

const toStored = (r: Row): StoredOffer => ({
  id: r.id as Hex,
  offer: r.offer,
  signature: r.signature as Hex,
  status: r.status,
  parentId: r.parent_id as Hex | null,
  wants: r.wants ?? [],
  filledTokenIds: r.filled_token_ids,
  message: r.message,
  hidden: r.hidden,
  txHash: r.tx_hash as Hex | null,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

class SupabaseStore implements OfferStore {
  kind = "supabase" as const;
  constructor(private db: SupabaseClient) {}

  async list(f: OfferFilter) {
    let q = this.db.from("offers").select("*").order("created_at", { ascending: false }).limit(500);
    if (!f.includeHidden) q = q.eq("hidden", false);
    if (f.status) q = q.in("status", f.status);
    if (f.tokenId) q = q.contains("token_ids", [f.tokenId]);
    if (f.parentId) q = q.eq("parent_id", f.parentId);
    if (f.address) {
      // Adresse deja validee (hexadecimale) : aucune injection possible dans le filtre.
      const a = f.address.toLowerCase();
      const open = `and(taker.eq.${ZERO},maker.neq.${a})`;
      if (f.role === "maker") q = q.eq("maker", a);
      else if (f.role === "taker") q = q.or(`taker.eq.${a},${open}`);
      else q = q.or(`maker.eq.${a},taker.eq.${a}`);
    }
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    return (data as Row[]).map(toStored);
  }
  async get(id: Hex) {
    const { data, error } = await this.db.from("offers").select("*").eq("id", id).maybeSingle();
    if (error) throw new Error(error.message);
    return data ? toStored(data as Row) : null;
  }
  async insert(o: StoredOffer) {
    const { error } = await this.db.from("offers").insert({
      id: o.id,
      offer: o.offer,
      signature: o.signature,
      status: o.status,
      parent_id: o.parentId,
      message: o.message,
      hidden: o.hidden,
      tx_hash: o.txHash,
      maker: o.offer.maker.toLowerCase(),
      taker: o.offer.taker.toLowerCase(),
      token_ids: o.offer.makerTokenIds,
      wants: o.wants,
      filled_token_ids: o.filledTokenIds,
    });
    if (error) throw new Error(error.message);
  }
  async update(id: Hex, patch: Partial<StoredOffer>) {
    const row: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (patch.status) row.status = patch.status;
    if (patch.hidden !== undefined) row.hidden = patch.hidden;
    if (patch.txHash !== undefined) row.tx_hash = patch.txHash;
    if (patch.filledTokenIds !== undefined) {
      row.filled_token_ids = patch.filledTokenIds;
      // token_ids sert a la recherche par dragon : on y ajoute ceux recus par l'auteur.
      const cur = await this.get(id);
      if (cur && patch.filledTokenIds) row.token_ids = [...new Set([...cur.offer.makerTokenIds, ...patch.filledTokenIds])];
    }
    const { data, error } = await this.db.from("offers").update(row).eq("id", id).select("*").maybeSingle();
    if (error) throw new Error(error.message);
    return data ? toStored(data as Row) : null;
  }
}

let store: OfferStore | null = null;
/** Type de stockage, sans erreur (pour /api/status) : "none" = non configure sur Vercel. */
export function storeKind(): string {
  try {
    return getStore().kind;
  } catch {
    return "none";
  }
}

export function getStore(): OfferStore {
  if (store) return store;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY; // SECRET serveur, jamais NEXT_PUBLIC_
  if (!(url && key) && process.env.VERCEL) {
    // Sur Vercel, le disque est en lecture seule et propre a chaque instance : un fichier JSON
    // perdrait les offres. Supabase est obligatoire pour ouvrir les echanges.
    throw new ServiceUnavailableError("Offer storage is not configured on this server (SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required).");
  }
  store = url && key ? new SupabaseStore(createClient(url, key, { auth: { persistSession: false } })) : new JsonStore();
  return store;
}
