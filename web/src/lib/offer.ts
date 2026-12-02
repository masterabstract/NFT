import { hashStruct, type Address, type Hex, getAddress } from "viem";

/**
 * Representation d'une offre, IDENTIQUE a TrocExchange.Offer.
 * Le type EIP-712 ci-dessous doit rester strictement aligne sur OFFER_TYPEHASH du contrat
 * (un test le verifie : src/lib/offer.test.ts + test d'integration).
 */
export type Offer = {
  collection: Address;
  maker: Address;
  taker: Address; // 0x000... = offre ouverte a tout detenteur de l'espece demandee
  makerTokenId: bigint; // dragon precis donne par l'auteur
  speciesRoot: Hex; // espece demandee (racine de Merkle enregistree dans le contrat)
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
  makerTokenId: string;
  speciesRoot: string;
  makerEth: string;
  takerEth: string;
  expiry: string;
  nonce: string;
  salt: string;
};

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as Address;

export const offerTypes = {
  Offer: [
    { name: "collection", type: "address" },
    { name: "maker", type: "address" },
    { name: "taker", type: "address" },
    { name: "makerTokenId", type: "uint256" },
    { name: "speciesRoot", type: "bytes32" },
    { name: "makerEth", type: "uint256" },
    { name: "takerEth", type: "uint256" },
    { name: "expiry", type: "uint256" },
    { name: "nonce", type: "uint256" },
    { name: "salt", type: "uint256" },
  ],
} as const;

export function offerDomain(chainId: number, exchange: Address) {
  return { name: "TrocExchange", version: "2", chainId, verifyingContract: exchange } as const;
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
    makerTokenId: o.makerTokenId.toString(),
    speciesRoot: o.speciesRoot.toLowerCase(),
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
    makerTokenId: BigInt(j.makerTokenId),
    speciesRoot: j.speciesRoot.toLowerCase() as Hex,
    makerEth: BigInt(j.makerEth),
    takerEth: BigInt(j.takerEth),
    expiry: BigInt(j.expiry),
    nonce: BigInt(j.nonce),
    salt: BigInt(j.salt),
  };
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
  /** Nom de l'espece demandee (rempli par le serveur, affichage uniquement). */
  speciesLabel: string | null;
  /** Espece du dragon donne par l'auteur (affichage uniquement). */
  makerSpecies: string | null;
  /** Dragon donne par la personne qui a accepte (lu dans l'evenement on-chain). */
  filledTokenId: string | null;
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
