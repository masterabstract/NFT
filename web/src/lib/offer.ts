import { hashStruct, type Address, type Hex, getAddress } from "viem";

/**
 * Representation d'une offre, IDENTIQUE a TrocExchange.Offer (version 3).
 * Le type EIP-712 ci-dessous doit rester strictement aligne sur OFFER_TYPEHASH du contrat
 * (un test le verifie : src/lib/offer.test.ts + test d'integration).
 */
export type Offer = {
  collection: Address;
  maker: Address;
  taker: Address; // 0x000... = offre ouverte a toute personne qui remplit les emplacements demandes
  makerTokenIds: bigint[]; // dragons precis donnes par l'auteur (0 a 10)
  wantRoots: Hex[]; // un ensemble de dragons acceptables par dragon demande (0 a 10)
  makerEth: bigint;
  takerEth: bigint;
  expiry: bigint;
  nonce: bigint;
  salt: bigint;
};

/** Version JSON (les bigint deviennent des chaines). */
export type OfferJson = {
  collection: string;
  maker: string;
  taker: string;
  makerTokenIds: string[];
  wantRoots: string[];
  makerEth: string;
  takerEth: string;
  expiry: string;
  nonce: string;
  salt: string;
};

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as Address;
export const MAX_PER_SIDE = 10;

export const offerTypes = {
  Offer: [
    { name: "collection", type: "address" },
    { name: "maker", type: "address" },
    { name: "taker", type: "address" },
    { name: "makerTokenIds", type: "uint256[]" },
    { name: "wantRoots", type: "bytes32[]" },
    { name: "makerEth", type: "uint256" },
    { name: "takerEth", type: "uint256" },
    { name: "expiry", type: "uint256" },
    { name: "nonce", type: "uint256" },
    { name: "salt", type: "uint256" },
  ],
} as const;

export function offerDomain(chainId: number, exchange: Address) {
  return { name: "TrocExchange", version: "3", chainId, verifyingContract: exchange } as const;
}

/** Identifiant de l'offre = struct hash EIP-712 (egal a TrocExchange.hashOffer). */
export function hashOffer(offer: Offer): Hex {
  return hashStruct({ data: offer, primaryType: "Offer", types: offerTypes });
}

export function offerToJson(o: Offer): OfferJson {
  return {
    collection: o.collection,
    maker: o.maker,
    taker: o.taker,
    makerTokenIds: o.makerTokenIds.map(String),
    wantRoots: o.wantRoots.map((r) => r.toLowerCase()),
    makerEth: o.makerEth.toString(),
    takerEth: o.takerEth.toString(),
    expiry: o.expiry.toString(),
    nonce: o.nonce.toString(),
    salt: o.salt.toString(),
  };
}

export function offerFromJson(j: OfferJson): Offer {
  return {
    collection: getAddress(j.collection),
    maker: getAddress(j.maker),
    taker: getAddress(j.taker),
    makerTokenIds: j.makerTokenIds.map(BigInt),
    wantRoots: j.wantRoots.map((r) => r.toLowerCase() as Hex),
    makerEth: BigInt(j.makerEth),
    takerEth: BigInt(j.takerEth),
    expiry: BigInt(j.expiry),
    nonce: BigInt(j.nonce),
    salt: BigInt(j.salt),
  };
}

/**
 * Description d'un dragon demande : un dragon precis, ou une combinaison de traits
 * (traits vides = n'importe quel dragon echangeable). Le serveur en deduit l'ensemble de
 * numeros acceptables et sa racine de Merkle, que l'auteur signe.
 */
export type WantSpec = { kind: "token"; tokenId: string } | { kind: "traits"; traits: Record<string, string> };
/** Emplacement stocke : la description, sa racine et le nombre de dragons acceptables. */
export type StoredWant = WantSpec & { root: Hex; count: number };

export function wantLabel(w: WantSpec): string {
  if (w.kind === "token") return `#${w.tokenId}`;
  const parts = Object.entries(w.traits).map(([k, v]) => `${k}: ${v}`);
  return parts.length ? parts.join(", ") : "Any dragon";
}

/** Sel aleatoire cryptographique (256 bits). */
export function randomSalt(): bigint {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return BigInt("0x" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(""));
}

export type OfferStatus = "active" | "executed" | "cancelled" | "declined" | "expired" | "countered";

/** Statut d'affichage. "active" n'est qu'indicatif : seul le contrat fait foi a l'execution. */
export const STATUS_LABEL: Record<OfferStatus, string> = {
  active: "Pending",
  executed: "Completed",
  cancelled: "Cancelled",
  declined: "Declined",
  expired: "Expired",
  countered: "Countered",
};

export type StoredOffer = {
  id: Hex; // struct hash
  offer: OfferJson;
  signature: Hex;
  status: OfferStatus;
  parentId: Hex | null;
  /** Emplacements demandes, dans l'ordre de offer.wantRoots (affichage et preuves). */
  wants: StoredWant[];
  /** Dragons donnes par la personne qui a accepte (lus dans l'evenement on-chain). */
  filledTokenIds: string[] | null;
  message: string | null;
  hidden: boolean;
  txHash: Hex | null;
  createdAt: string;
  updatedAt: string;
};

/** Messages a signer (EIP-191) pour les actions hors chaine. Horodates : valables 10 min. */
export function declineMessage(id: Hex, timestamp: number) {
  return `Pocket Dragons Swap: I decline offer ${id}\nTimestamp: ${timestamp}`;
}
export function adminMessage(action: string, id: string, timestamp: number) {
  return `Pocket Dragons Swap admin: ${action} ${id}\nTimestamp: ${timestamp}`;
}
export const SIGNED_ACTION_TTL_SECONDS = 600;

/** "#12 + #40" ; "nothing" si vide. */
export function tokensLabel(ids: (string | bigint)[]): string {
  return ids.length ? ids.map((i) => `#${i}`).join(" + ") : "nothing";
}

/** Resume des dragons demandes : "#137 + 2 x Species: Acid" ; "nothing" si vide. */
export function wantsLabel(wants: WantSpec[]): string {
  if (!wants.length) return "nothing";
  const groups: { label: string; n: number }[] = [];
  for (const w of wants) {
    const label = wantLabel(w);
    const g = groups.find((x) => x.label === label);
    if (g) g.n++;
    else groups.push({ label, n: 1 });
  }
  return groups.map((g) => (g.n > 1 ? `${g.n} x ${g.label}` : g.label)).join(" + ");
}
