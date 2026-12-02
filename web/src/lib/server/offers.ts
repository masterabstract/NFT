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
  type Offer,
  type OfferStatus,
  type StoredOffer,
} from "../offer";
import { getStore } from "./store";
import { getHistory, type ChainEvent } from "./history";
import { getCatalog, ownsSpecies, registeredRoots } from "./species";

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const uintString = z.string().regex(/^\d{1,78}$/, "integer expected");
const address = z.string().refine((a) => isAddress(a), "invalid address");

export const offerJsonSchema = z.object({
  collection: address,
  maker: address,
  taker: address,
  makerTokenId: uintString,
  speciesRoot: z.string().regex(/^0x[0-9a-fA-F]{64}$/, "invalid species"),
  makerEth: uintString,
  takerEth: uintString,
  expiry: uintString,
  nonce: uintString,
  salt: uintString,
});

export const createOfferSchema = z.object({
  offer: offerJsonSchema,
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

  // Espece demandee : doit etre connue ET enregistree dans le contrat (liste officielle).
  const catalog = await getCatalog();
  const species = catalog.byRoot.get(offer.speciesRoot);
  if (!species && !catalog.complete) throw new HttpError(503, "The species list is still loading. Please try again in a minute.");
  if (!species) throw new HttpError(400, "Unknown species");
  const reg = await registeredRoots([offer.speciesRoot]);
  if (!reg?.get(offer.speciesRoot)) throw new HttpError(400, `The species ${species.label} is not open for trading yet`);

  const state = await onchainState(id, offer.maker);
  if (state.filled) throw new HttpError(409, "This offer has already been executed");
  if (state.cancelled) throw new HttpError(409, "This offer has been cancelled");
  if (state.nonce !== offer.nonce) throw new HttpError(400, "Outdated nonce: your previous offers were cancelled");

  const [makerOwner] = await owners([offer.makerTokenId]);
  if (makerOwner !== offer.maker) throw new HttpError(400, `You do not own dragon #${offer.makerTokenId}`);
  if (offer.taker !== ZERO_ADDRESS && !(await ownsSpecies(offer.speciesRoot, offer.taker))) {
    throw new HttpError(400, `The recipient does not own any ${species.label}`);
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
    // La contre-offre doit venir d'une personne qui pouvait accepter (detenteur de l'espece
    // demandee, ou destinataire designe) et viser l'auteur de l'offre d'origine.
    const isCounterparty = p.taker !== ZERO_ADDRESS ? p.taker === offer.maker : await ownsSpecies(p.speciesRoot, offer.maker);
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
    speciesLabel: species.label,
    makerSpecies: catalog.byToken.get(offer.makerTokenId.toString())?.label ?? null,
    filledTokenId: null,
    message: parsed.data.message?.trim() || null,
    hidden: false,
    txHash: null,
    createdAt: ts,
    updatedAt: ts,
  };
}

/** Retrouve la transaction d'execution dans les evenements on-chain. */
async function findExecution(id: Hex): Promise<{ txHash: Hex; takerTokenId: string } | null> {
  const { events } = await getHistory({ kinds: ["executed"], limit: 100000 }).catch(() => ({ events: [] as ChainEvent[] }));
  const e = events.find((x) => x.kind === "executed" && x.offerHash === id);
  return e && e.kind === "executed" ? { txHash: e.txHash, takerTokenId: e.takerTokenId } : null;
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
  let filledTokenId = s.filledTokenId ?? null;
  if (st.filled) {
    status = "executed";
    if (!txHash || !filledTokenId) {
      const ex = await findExecution(s.id);
      txHash = txHash ?? ex?.txHash ?? null;
      filledTokenId = filledTokenId ?? ex?.takerTokenId ?? null;
    }
  } else if (st.cancelled || st.nonce !== o.nonce) status = "cancelled";
  else if ((await chainNow()) > o.expiry && (status === "active" || status === "countered")) status = "expired";
  if (status !== s.status || txHash !== s.txHash || filledTokenId !== (s.filledTokenId ?? null)) {
    return (await getStore().update(s.id, { status, txHash, filledTokenId })) ?? s;
  }
  return s;
}

/** Diagnostic d'executabilite (affichage uniquement ; le contrat revérifie). */
export async function executability(s: StoredOffer): Promise<string[]> {
  const issues: string[] = [];
  const { collection, exchange } = requireAddresses();
  const o = offerFromJson(s.offer);
  const [owner] = await owners([o.makerTokenId]);
  if (owner !== o.maker) issues.push(`The author no longer owns dragon #${o.makerTokenId}`);
  const approved = await publicClient.readContract({ address: collection, abi: erc721Abi, functionName: "isApprovedForAll", args: [o.maker, exchange] });
  if (!approved) {
    const single = await publicClient.readContract({ address: collection, abi: erc721Abi, functionName: "getApproved", args: [o.makerTokenId] }).catch(() => null);
    if (!single || getAddress(single) !== exchange) issues.push("The author has revoked the exchange contract approval");
  }
  if (o.makerEth > 0n) {
    const dep = await publicClient.readContract({ address: exchange, abi: trocExchangeAbi, functionName: "deposits", args: [o.maker] });
    if (dep < o.makerEth) issues.push("The author's ETH deposit no longer covers the added ETH");
  }
  const reg = await registeredRoots([o.speciesRoot]);
  if (!reg?.get(o.speciesRoot)) issues.push("The requested species has been removed from the official list");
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
  // Une offre ouverte a toute l'espece ne se refuse pas (on l'ignore) : seule une offre adressee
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
