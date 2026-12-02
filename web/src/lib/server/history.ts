import "server-only";
import { decodeEventLog, erc721Abi, getAddress, parseAbiItem, type Address, type Hex } from "viem";
import { publicClient, requireAddresses } from "./chain";
import { trocExchangeAbi } from "../abi/TrocExchange";

/**
 * Historique lu DIRECTEMENT sur la blockchain (evenements du contrat TrocExchange).
 * Aucune donnee ne vient de la base : chaque ligne renvoie a une transaction verifiable.
 * Le cache en memoire n'est qu'une acceleration ; il est reconstruit depuis la chaine.
 */

export type ChainEvent =
  | {
      kind: "executed";
      offerHash: Hex;
      maker: Address;
      taker: Address;
      makerTokenId: string;
      takerTokenId: string;
      speciesRoot: Hex;
      makerEth: string;
      takerEth: string;
      fee: string;
      ethFee: string;
      txHash: Hex;
      blockNumber: string;
      logIndex: number;
      timestamp: number;
    }
  | { kind: "cancelled"; offerHash: Hex; maker: Address; txHash: Hex; blockNumber: string; logIndex: number; timestamp: number }
  | { kind: "cancelledAll"; maker: Address; newNonce: string; txHash: Hex; blockNumber: string; logIndex: number; timestamp: number };

const EVENTS = [
  parseAbiItem("event OfferExecuted(bytes32 indexed offerHash, address indexed maker, address indexed taker, uint256 makerTokenId, uint256 takerTokenId, bytes32 speciesRoot, uint256 makerEth, uint256 takerEth, uint256 fee, uint256 ethFee)"),
  parseAbiItem("event OfferCancelled(bytes32 indexed offerHash, address indexed maker)"),
  parseAbiItem("event AllOffersCancelled(address indexed maker, uint256 newNonce)"),
];

/** Nombre de blocs relus a chaque synchronisation (protection contre les reorganisations). */
const REORG_DEPTH = 12n;

const state: { scannedTo: bigint | null; events: Map<string, ChainEvent>; syncing: Promise<void> | null } = {
  scannedTo: null,
  events: new Map(),
  syncing: null,
};
const blockTimes = new Map<bigint, number>();
/** Plage de blocs acceptee par le RPC, apprise a l'usage (null = LOGS_BLOCK_RANGE). */
let adaptiveStep: bigint | null = null;

async function blockTime(n: bigint) {
  const cached = blockTimes.get(n);
  if (cached !== undefined) return cached;
  const b = await publicClient.getBlock({ blockNumber: n });
  blockTimes.set(n, Number(b.timestamp));
  return Number(b.timestamp);
}

async function doSync() {
  const { exchange } = requireAddresses();
  const deploy = BigInt(process.env.EXCHANGE_DEPLOY_BLOCK ?? "0");
  const step = BigInt(process.env.LOGS_BLOCK_RANGE ?? "50000");
  const latest = await publicClient.getBlockNumber();
  // Chaine plus courte que ce qu'on a lu (reinitialisation ou reorg profonde) : on repart de zero.
  if (state.scannedTo !== null && latest < state.scannedTo) {
    state.scannedTo = null;
    state.events.clear();
  }
  let from = state.scannedTo === null ? deploy : state.scannedTo + 1n - REORG_DEPTH;
  if (from < deploy) from = deploy;

  // Les evenements des blocs relus sont remplaces (s'ils ont disparu suite a une reorg, ils sont retires).
  for (const [k, e] of state.events) if (BigInt(e.blockNumber) >= from) state.events.delete(k);

  for (let start = from; start <= latest; ) {
    const size = adaptiveStep ?? step;
    const end = start + size - 1n > latest ? latest : start + size - 1n;
    let logs;
    try {
      logs = await publicClient.getLogs({ address: exchange, events: EVENTS, fromBlock: start, toBlock: end });
    } catch (e) {
      // Les RPC gratuits limitent la plage de blocs (ex. 500 ou 10 000) : on divise et on reessaie.
      if (size <= 1n) throw e;
      adaptiveStep = size / 2n > 0n ? size / 2n : 1n;
      continue;
    }
    start = end + 1n;
    for (const log of logs) {
      const base = { txHash: log.transactionHash, blockNumber: log.blockNumber.toString(), logIndex: log.logIndex, timestamp: await blockTime(log.blockNumber) };
      const key = `${log.transactionHash}:${log.logIndex}`;
      if (log.eventName === "OfferExecuted") {
        const a = log.args;
        state.events.set(key, {
          kind: "executed",
          offerHash: a.offerHash!,
          maker: getAddress(a.maker!),
          taker: getAddress(a.taker!),
          makerTokenId: a.makerTokenId!.toString(),
          takerTokenId: a.takerTokenId!.toString(),
          speciesRoot: a.speciesRoot!.toLowerCase() as Hex,
          makerEth: a.makerEth!.toString(),
          takerEth: a.takerEth!.toString(),
          fee: a.fee!.toString(),
          ethFee: a.ethFee!.toString(),
          ...base,
        });
      } else if (log.eventName === "OfferCancelled") {
        state.events.set(key, { kind: "cancelled", offerHash: log.args.offerHash!, maker: getAddress(log.args.maker!), ...base });
      } else if (log.eventName === "AllOffersCancelled") {
        state.events.set(key, { kind: "cancelledAll", maker: getAddress(log.args.maker!), newNonce: log.args.newNonce!.toString(), ...base });
      }
    }
  }
  state.scannedTo = latest;
}

export async function syncEvents() {
  if (!state.syncing) state.syncing = doSync().finally(() => (state.syncing = null));
  return state.syncing;
}

export async function getHistory(filter: { address?: Address; kinds?: ChainEvent["kind"][]; tokenId?: string; limit?: number }) {
  await syncEvents();
  const a = filter.address ? getAddress(filter.address) : null;
  let list = [...state.events.values()];
  if (filter.kinds) list = list.filter((e) => filter.kinds!.includes(e.kind));
  if (a) list = list.filter((e) => e.maker === a || (e.kind === "executed" && e.taker === a));
  if (filter.tokenId) list = list.filter((e) => e.kind === "executed" && (e.makerTokenId === filter.tokenId || e.takerTokenId === filter.tokenId));
  list.sort((x, y) => (BigInt(y.blockNumber) === BigInt(x.blockNumber) ? y.logIndex - x.logIndex : Number(BigInt(y.blockNumber) - BigInt(x.blockNumber))));
  const executed = [...state.events.values()].filter((e) => e.kind === "executed");
  return {
    events: list.slice(0, filter.limit ?? 200),
    scannedTo: state.scannedTo?.toString() ?? null,
    totals: {
      executed: executed.length,
      feesWei: executed.reduce((s, e) => s + (e.kind === "executed" ? BigInt(e.fee) + BigInt(e.ethFee) : 0n), 0n).toString(),
    },
  };
}

/**
 * Verification independante d'une transaction : relit le recu sur la chaine et decode
 * les evenements de l'echange ET les transferts de NFT de la collection.
 */
export async function verifyTransaction(hash: Hex) {
  const { exchange, collection } = requireAddresses();
  const receipt = await publicClient.getTransactionReceipt({ hash }).catch(() => null);
  if (!receipt) return null;
  const tx = await publicClient.getTransaction({ hash });
  const latest = await publicClient.getBlockNumber();
  const exchangeEvents: { name: string; args: Record<string, string | string[]> }[] = [];
  const nftTransfers: { from: Address; to: Address; tokenId: string }[] = [];
  for (const log of receipt.logs) {
    if (getAddress(log.address) === exchange) {
      try {
        const d = decodeEventLog({ abi: trocExchangeAbi, data: log.data, topics: log.topics });
        const args: Record<string, string | string[]> = {};
        for (const [k, v] of Object.entries(d.args ?? {})) args[k] = Array.isArray(v) ? v.map(String) : String(v);
        exchangeEvents.push({ name: d.eventName, args });
      } catch {
        // evenement inconnu : ignore
      }
    } else if (getAddress(log.address) === collection) {
      try {
        const d = decodeEventLog({ abi: erc721Abi, data: log.data, topics: log.topics });
        if (d.eventName === "Transfer") nftTransfers.push({ from: getAddress(d.args.from), to: getAddress(d.args.to), tokenId: d.args.tokenId.toString() });
      } catch {
        // ignore
      }
    }
  }
  return {
    hash,
    status: receipt.status,
    blockNumber: receipt.blockNumber.toString(),
    confirmations: (latest - receipt.blockNumber + 1n).toString(),
    timestamp: await blockTime(receipt.blockNumber),
    from: getAddress(tx.from),
    to: tx.to ? getAddress(tx.to) : null,
    value: tx.value.toString(),
    toIsExchange: tx.to ? getAddress(tx.to) === exchange : false,
    exchangeEvents,
    nftTransfers,
  };
}

/** Pour les tests : force une relecture complete. */
export function resetHistoryCache() {
  state.scannedTo = null;
  state.events.clear();
}
