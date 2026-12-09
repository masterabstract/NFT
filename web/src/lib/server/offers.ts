import "server-only";
import { z } from "zod";
import { erc721Abi, getAddress, isAddress, isHex, type Address, type Hex } from "viem";
import { chainNow, publicClient, readMany, requireAddresses, assertExchangeConsistent } from "./chain";
import { trocExchangeAbi } from "../abi/TrocExchange";
import { CHAIN_ID } from "../config";
import {
  adminMessage,
  declineMessage,
  hashOffer,
  offerDomain,
  offerFromJson,
  offerTypes,
  SIGNED_ACTION_TTL_SECONDS,
  ZERO_ADDRESS,
  MAX_PER_SIDE,
  type Offer,
  type OfferStatus,
  type StoredOffer,
} from "../offer";
import { getStore } from "./store";
import { getHistory, type ChainEvent } from "./history";
import { HttpError } from "./httpError";
import { assign, candidatesFor, resolveWant } from "./sets";
import { tokensOfOwner } from "./tokens";

export { HttpError };

const uintString = z.string().regex(/^\d{1,78}$/, "integer expected");
const address = z.string().refine((a) => isAddress(a), "invalid address");

export const offerJsonSchema = z.object({
  collection: address,
  maker: address,
  taker: address,
  makerTokenIds: z.array(uintString).max(MAX_PER_SIDE),
  wantRoots: z.array(z.string().regex(/^0x[0-9a-fA-F]{64}$/, "invalid root")).max(MAX_PER_SIDE),
  makerEth: uintString,
  takerEth: uintString,
  expiry: uintString,
  nonce: uintString,
  salt: uintString,
});

const wantSchema = z.union([
  z.object({ kind: z.literal("token"), tokenId: uintString }),
  z.object({ kind: z.literal("traits"), traits: z.record(z.string().max(40), z.string().max(60)) }),
]);

export const createOfferSchema = z.object({
  offer: offerJsonSchema,
  /** Description de chaque dragon demande, dans l'ordre de offer.wantRoots. */
  wants: z.array(wantSchema).max(MAX_PER_SIDE),
  signature: z.string().refine((s) => isHex(s) && s.length >= 132 && s.length <= 4000, "invalid signature"),
  parentId: z.string().regex(/^0x[0-9a-fA-F]{64}$/).nullable().optional(),
  message: z.string().max(280).nullable().optional(),
});

const MIN_DURATION = 5 * 60; // 5 minutes
const MAX_DURATION = 90 * 24 * 3600; // 90 jours

/** Lecture on-chain de l'etat d'une offre. */
async function onchainState(id: Hex, maker: Address) {
  const { exchange } = requireAddresses();
  const [filled, cancelled, nonce] = await Promise.all([
    publicClient.readContract({ address: exchange, abi: trocExchangeAbi, functionName: "isFilled", args: [id] }),
    publicClient.readContract({ address: exchange, abi: trocExchangeAbi, functionName: "isCancelled", args: [id] }),
    publicClient.readContract({ address: exchange, abi: trocExchangeAbi, functionName: "nonces", args: [maker] }),
  ]);
  return { filled, cancelled, nonce };
}

async function owners(ids: bigint[]): Promise<(Address | null)[]> {
  const { collection } = requireAddresses();
  const res = await readMany<Address>(ids.map((id) => ({ address: collection, abi: erc721Abi, functionName: "ownerOf", args: [id] })));
  return res.map((r) => (r ? getAddress(r) : null));
}

/** Verifie une nouvelle offre comme le ferait le contrat (et plus). Ne fait AUCUNE confiance au client. */
export async function validateNewOffer(input: unknown): Promise<StoredOffer> {
  requireAddresses(); // echanges fermes (lecture seule / non configure) : refus avant toute analyse
  const parsed = createOfferSchema.safeParse(input);
  if (!parsed.success) throw new HttpError(400, "Malformed offer: " + parsed.error.issues.map((i) => i.path.join(".") + " " + i.message).join(", "));
  const { collection, exchange } = requireAddresses();
  const offer: Offer = offerFromJson(parsed.data.offer);
  const signature = parsed.data.signature as Hex;

  await assertExchangeConsistent();
  if (offer.collection !== collection) throw new HttpError(400, "This collection is not allowed");
  if (offer.maker === offer.taker) throw new HttpError(400, "You cannot send a trade offer to yourself");
  if (offer.makerEth > 0n && offer.takerEth > 0n) throw new HttpError(400, "ETH can only be added on one side of a trade");

  const now = await chainNow();
  if (offer.expiry < now + BigInt(MIN_DURATION)) throw new HttpError(400, "Expiry is too soon (minimum 5 minutes)");
  if (offer.expiry > now + BigInt(MAX_DURATION)) throw new HttpError(400, "Expiry is too far away (maximum 90 days)");

  const id = hashOffer(offer);

  const valid = await publicClient.verifyTypedData({
    address: offer.maker, // gere aussi les wallets intelligents (ERC-1271)
    domain: offerDomain(CHAIN_ID, exchange),
    types: offerTypes,
    primaryType: "Offer",
    message: offer,
    signature,
  });
  if (!valid) throw new HttpError(400, "Invalid signature");

  // Forme de l'echange (memes regles que le contrat).
  const nGive = offer.makerTokenIds.length;
  const nWant = offer.wantRoots.length;
  if (nGive + nWant === 0) throw new HttpError(400, "An offer needs at least one dragon");
  if (new Set(offer.makerTokenIds.map(String)).size !== nGive) throw new HttpError(400, "The same dragon is given twice");
  if (parsed.data.wants.length !== nWant) throw new HttpError(400, "Each requested dragon needs a description");

  // Chaque dragon demande : la description doit donner EXACTEMENT l'ensemble signe.
  const resolved = [];
  for (let i = 0; i < nWant; i++) {
    const r = await resolveWant(parsed.data.wants[i]);
    if (r.root.toLowerCase() !== offer.wantRoots[i].toLowerCase()) {
      throw new HttpError(400, "The requested dragons have changed since you prepared the offer. Please sign again.");
    }
    resolved.push(r);
  }

  const state = await onchainState(id, offer.maker);
  if (state.filled) throw new HttpError(409, "This offer has already been executed");
  if (state.cancelled) throw new HttpError(409, "This offer has been cancelled");
  if (state.nonce !== offer.nonce) throw new HttpError(400, "Outdated nonce: your previous offers were cancelled");

  const makerOwners = await owners(offer.makerTokenIds);
  makerOwners.forEach((o, i) => {
    if (o !== offer.maker) throw new HttpError(400, `You do not own dragon #${offer.makerTokenIds[i]}`);
  });

  const wants = resolved.map((r) => ({ ...r.spec, root: r.root, count: r.count, tokenIds: r.tokenIds }));
  const draft = { offer: parsed.data.offer, wants } as unknown as StoredOffer;
  if (offer.taker !== ZERO_ADDRESS && nWant > 0 && !assign(candidatesFor(draft, await tokensOfOwner(offer.taker)))) {
    throw new HttpError(400, "The recipient does not own the dragons you are asking for");
  }

  if (offer.makerEth > 0n) {
    const dep = await publicClient.readContract({ address: exchange, abi: trocExchangeAbi, functionName: "deposits", args: [offer.maker] });
    if (dep < offer.makerEth) throw new HttpError(400, "Your ETH deposit does not cover the ETH you are adding");
  }

  const store = getStore();
  if (await store.get(id)) throw new HttpError(409, "This offer already exists");

  const parentId = (parsed.data.parentId ?? null) as Hex | null;
  if (parentId) {
    const parent = await store.get(parentId);
    if (!parent) throw new HttpError(404, "Original offer not found");
    const refreshed = await refreshStatus(parent, true);
    if (refreshed.status !== "active") throw new HttpError(409, "The original offer is no longer active");
    const p = offerFromJson(parent.offer);
    // La contre-offre doit venir d'une personne qui pouvait accepter (qui detient de quoi remplir
    // les dragons demandes, ou destinataire designe) et viser l'auteur de l'offre d'origine.
    const isCounterparty =
      p.taker !== ZERO_ADDRESS ? p.taker === offer.maker : !!assign(candidatesFor(parent, await tokensOfOwner(offer.maker)));
    if (!isCounterparty) throw new HttpError(403, "Only someone who can accept an offer can counter it");
    if (offer.taker !== p.maker) throw new HttpError(400, "A counter-offer must be sent to the author of the original offer");
  }

  const ts = new Date().toISOString();
  return {
    id,
    offer: parsed.data.offer,
    signature,
    status: "active",
    parentId,
    wants,
    filledTokenIds: null,
    message: parsed.data.message?.trim() || null,
    hidden: false,
    txHash: null,
    createdAt: ts,
    updatedAt: ts,
  };
}

/** Retrouve la transaction d'execution dans les evenements on-chain. */
async function findExecution(id: Hex): Promise<{ txHash: Hex; takerTokenIds: string[] } | null> {
  const { events } = await getHistory({ kinds: ["executed"], limit: 100000 }).catch(() => ({ events: [] as ChainEvent[] }));
  const e = events.find((x) => x.kind === "executed" && x.offerHash === id);
  return e && e.kind === "executed" ? { txHash: e.txHash, takerTokenIds: e.takerTokenIds } : null;
}

/** Derniere relecture on-chain de chaque offre : evite de relire la chaine a chaque visite. */
const lastRefresh = new Map<string, number>();
export function resetRefreshCache() {
  lastRefresh.clear();
}
const REFRESH_TTL_MS = 15_000;

/**
 * Recalcule le statut depuis la blockchain (source de verite) et met a jour le stockage.
 * `force` : apres une transaction (route /sync), on relit toujours.
 */
export async function refreshStatus(s: StoredOffer, force = false): Promise<StoredOffer> {
  if (s.status === "executed" || s.status === "cancelled") return s;
  const last = lastRefresh.get(s.id);
  if (!force && last && Date.now() - last < REFRESH_TTL_MS) return s;
  lastRefresh.set(s.id, Date.now());
  if (lastRefresh.size > 50_000) lastRefresh.clear();
  const o = offerFromJson(s.offer);
  const st = await onchainState(s.id, o.maker);
  let status: OfferStatus = s.status;
  let txHash = s.txHash;
  let filledTokenIds = s.filledTokenIds ?? null;
  if (st.filled) {
    status = "executed";
    if (!txHash || !filledTokenIds) {
      const ex = await findExecution(s.id);
      txHash = txHash ?? ex?.txHash ?? null;
      filledTokenIds = filledTokenIds ?? ex?.takerTokenIds ?? null;
    }
  } else if (st.cancelled || st.nonce !== o.nonce) status = "cancelled";
  else if ((await chainNow()) > o.expiry && (status === "active" || status === "countered")) status = "expired";
  if (status !== s.status || txHash !== s.txHash || JSON.stringify(filledTokenIds) !== JSON.stringify(s.filledTokenIds ?? null)) {
    return (await getStore().update(s.id, { status, txHash, filledTokenIds })) ?? s;
  }
  return s;
}

/** Diagnostic d'executabilite (affichage uniquement ; le contrat revérifie). */
export async function executability(s: StoredOffer): Promise<string[]> {
  const issues: string[] = [];
  const { collection, exchange } = requireAddresses();
  const o = offerFromJson(s.offer);
  const own = await owners(o.makerTokenIds);
  own.forEach((w, i) => {
    if (w !== o.maker) issues.push(`The author no longer owns dragon #${o.makerTokenIds[i]}`);
  });
  if (o.makerTokenIds.length) {
    const all = await publicClient.readContract({ address: collection, abi: erc721Abi, functionName: "isApprovedForAll", args: [o.maker, exchange] });
    if (!all) {
      const singles = await readMany<Address>(o.makerTokenIds.map((id) => ({ address: collection, abi: erc721Abi, functionName: "getApproved", args: [id] })));
      singles.forEach((a, i) => {
        if (!a || getAddress(a) !== exchange) issues.push(`The author has not allowed the exchange to move dragon #${o.makerTokenIds[i]}`);
      });
    }
  }
  if (o.makerEth > 0n) {
    const dep = await publicClient.readContract({ address: exchange, abi: trocExchangeAbi, functionName: "deposits", args: [o.maker] });
    if (dep < o.makerEth) issues.push("The author's ETH deposit no longer covers the added ETH");
  }
  return issues;
}

function checkTimestamp(ts: number) {
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isInteger(ts) || Math.abs(now - ts) > SIGNED_ACTION_TTL_SECONDS) throw new HttpError(400, "Signature expired, please try again");
}

/** Refus : signe par le destinataire (ou le detenteur actuel des NFT demandes si offre ouverte). */
export async function declineOffer(id: Hex, signer: string, timestamp: number, signature: Hex) {
  checkTimestamp(timestamp);
  if (!isAddress(signer)) throw new HttpError(400, "Invalid address");
  // publicClient.verifyMessage gere les EOA et les wallets intelligents (ERC-1271).
  const ok = await publicClient.verifyMessage({ address: getAddress(signer), message: declineMessage(id, timestamp), signature }).catch(() => false);
  if (!ok) throw new HttpError(401, "Invalid signature");

  const store = getStore();
  const s = await store.get(id);
  if (!s) throw new HttpError(404, "Offer not found");
  const fresh = await refreshStatus(s, true);
  if (fresh.status !== "active") throw new HttpError(409, "This offer is no longer active");
  const o = offerFromJson(s.offer);
  const who = getAddress(signer);
  // Une offre ouverte a tous ne se refuse pas (on l'ignore) : seule une offre adressee
  // a un wallet precis (contre-offre) peut etre refusee, par ce wallet.
  if (o.taker === ZERO_ADDRESS) throw new HttpError(400, "Open offers cannot be declined, they simply stay available to other holders");
  if (o.taker !== who) throw new HttpError(403, "Only the recipient can decline this offer");
  return store.update(id, { status: "declined" });
}

export async function isAdmin(addr: Address): Promise<boolean> {
  const list = (process.env.ADMIN_ADDRESSES ?? "").split(",").map((a) => a.trim().toLowerCase()).filter(Boolean);
  if (list.includes(addr.toLowerCase())) return true;
  const { exchange } = requireAddresses();
  const owner = await publicClient.readContract({ address: exchange, abi: trocExchangeAbi, functionName: "owner" });
  return getAddress(owner) === getAddress(addr);
}

export async function verifyAdmin(action: string, target: string, signer: string, timestamp: number, signature: Hex) {
  checkTimestamp(timestamp);
  if (!isAddress(signer)) throw new HttpError(400, "Invalid address");
  const ok = await publicClient.verifyMessage({ address: getAddress(signer), message: adminMessage(action, target, timestamp), signature }).catch(() => false);
  if (!ok) throw new HttpError(401, "Invalid signature");
  if (!(await isAdmin(getAddress(signer)))) throw new HttpError(403, "Administrators only");
}
