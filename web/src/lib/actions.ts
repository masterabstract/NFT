"use client";
import { erc721Abi, type Address, type Hex } from "viem";
import { getBlock, readContract, simulateContract, writeContract, waitForTransactionReceipt, signTypedData, signMessage } from "wagmi/actions";
import { wagmiConfig } from "./wagmi";
import { trocExchangeAbi } from "./abi/TrocExchange";
import { CHAIN_ID, COLLECTION_ADDRESS, EXCHANGE_ADDRESS, FEE_WEI, READ_ONLY } from "./config";
import { offerDomain, offerTypes, type Offer } from "./offer";

/** Verrou : en lecture seule (Mainnet), aucune signature ni transaction ne peut partir du site. */
function assertWritable() {
  if (READ_ONLY) throw new Error("View-only mode: trading is not open on this network.");
}

function addrs() {
  assertWritable();
  if (!COLLECTION_ADDRESS || !EXCHANGE_ADDRESS) throw new Error("Trading is not available: the exchange contract is not configured on this network.");
  return { collection: COLLECTION_ADDRESS, exchange: EXCHANGE_ADDRESS };
}

/** Envoie une transaction puis attend sa confirmation. */
async function send(write: Promise<Hex>) {
  assertWritable();
  const hash = await write;
  const receipt = await waitForTransactionReceipt(wagmiConfig, { hash });
  if (receipt.status !== "success") throw new Error("The transaction failed on-chain.");
  return hash;
}

/**
 * Le contrat d'echange peut-il deplacer CE dragon ? Vrai s'il est autorise pour ce dragon
 * (approve) ou, pour les anciens utilisateurs, pour toute la collection (setApprovalForAll).
 */
export async function isTokenApproved(owner: Address, tokenId: bigint) {
  const { collection, exchange } = addrs();
  const [single, all] = await Promise.all([
    readContract(wagmiConfig, { address: collection, abi: erc721Abi, functionName: "getApproved", args: [tokenId] }).catch(() => null),
    readContract(wagmiConfig, { address: collection, abi: erc721Abi, functionName: "isApprovedForAll", args: [owner, exchange] }),
  ]);
  return all || (!!single && single.toLowerCase() === exchange.toLowerCase());
}

/**
 * Autorise le contrat d'echange a deplacer UN SEUL dragon (celui de l'echange), jamais toute la
 * collection : demande bien moins risquee pour l'utilisateur, et non signalee comme un "drainer".
 * L'autorisation disparait automatiquement des que le dragon change de main.
 */
export async function approveToken(tokenId: bigint) {
  const { collection, exchange } = addrs();
  return send(writeContract(wagmiConfig, { address: collection, abi: erc721Abi, functionName: "approve", args: [exchange, tokenId] }));
}

export async function isApprovedForAll(owner: Address) {
  const { collection, exchange } = addrs();
  return readContract(wagmiConfig, { address: collection, abi: erc721Abi, functionName: "isApprovedForAll", args: [owner, exchange] });
}

export async function revokeExchange() {
  const { collection, exchange } = addrs();
  return send(writeContract(wagmiConfig, { address: collection, abi: erc721Abi, functionName: "setApprovalForAll", args: [exchange, false] }));
}

export async function readNonce(maker: Address) {
  return readContract(wagmiConfig, { address: addrs().exchange, abi: trocExchangeAbi, functionName: "nonces", args: [maker] });
}

export async function readDeposit(user: Address) {
  return readContract(wagmiConfig, { address: addrs().exchange, abi: trocExchangeAbi, functionName: "deposits", args: [user] });
}

export async function depositEth(amount: bigint) {
  return send(writeContract(wagmiConfig, { address: addrs().exchange, abi: trocExchangeAbi, functionName: "deposit", value: amount }));
}

export async function withdrawEth(amount: bigint) {
  return send(writeContract(wagmiConfig, { address: addrs().exchange, abi: trocExchangeAbi, functionName: "withdraw", args: [amount] }));
}

export async function signOffer(offer: Offer): Promise<Hex> {
  return signTypedData(wagmiConfig, {
    domain: offerDomain(CHAIN_ID, addrs().exchange),
    types: offerTypes,
    primaryType: "Offer",
    message: offer,
  });
}

/** Simule d'abord (aucun gas perdu si l'offre n'est plus valide), puis execute. */
export async function executeOffer(offer: Offer, signature: Hex, takerTokenId: bigint, proof: Hex[], account: Address) {
  const { request } = await simulateContract(wagmiConfig, {
    account,
    address: addrs().exchange,
    abi: trocExchangeAbi,
    functionName: "executeOffer",
    args: [offer, signature, takerTokenId, proof],
    value: offer.takerEth + FEE_WEI,
  });
  return send(writeContract(wagmiConfig, request));
}

export async function cancelOffer(offer: Offer, account: Address) {
  const { request } = await simulateContract(wagmiConfig, { account, address: addrs().exchange, abi: trocExchangeAbi, functionName: "cancelOffer", args: [offer] });
  return send(writeContract(wagmiConfig, request));
}

export async function cancelAllOffers() {
  return send(writeContract(wagmiConfig, { address: addrs().exchange, abi: trocExchangeAbi, functionName: "cancelAllOffers" }));
}

export async function sign(message: string) {
  assertWritable();
  return signMessage(wagmiConfig, { message });
}

/** Admin */
export async function adminWrite(functionName: "pause" | "unpause" | "withdrawFees") {
  return send(writeContract(wagmiConfig, { address: addrs().exchange, abi: trocExchangeAbi, functionName }));
}
export async function adminSetTreasury(t: Address) {
  return send(writeContract(wagmiConfig, { address: addrs().exchange, abi: trocExchangeAbi, functionName: "setTreasury", args: [t] }));
}

/** Enregistre des especes dans le contrat (liste officielle). Owner du contrat uniquement. */
export async function adminRegisterSpecies(roots: Hex[], labels: string[], counts: bigint[]) {
  return send(writeContract(wagmiConfig, { address: addrs().exchange, abi: trocExchangeAbi, functionName: "registerSpecies", args: [roots, labels, counts] }));
}
export async function adminRevokeSpecies(root: Hex) {
  return send(writeContract(wagmiConfig, { address: addrs().exchange, abi: trocExchangeAbi, functionName: "revokeSpecies", args: [root] }));
}

/**
 * Heure de reference pour l'expiration : celle de la blockchain (c'est elle que le contrat
 * verifie), jamais seulement l'horloge de l'appareil, qui peut etre decalee.
 */
export async function chainTime(): Promise<bigint> {
  const local = BigInt(Math.floor(Date.now() / 1000));
  const block = await getBlock(wagmiConfig, { chainId: CHAIN_ID as never }).catch(() => null);
  return block && block.timestamp > local ? block.timestamp : local;
}
