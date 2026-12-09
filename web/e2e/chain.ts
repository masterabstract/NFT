/** Lecture directe de la blockchain locale pour verifier ce que l'interface affiche. TEST UNIQUEMENT. */
import { createPublicClient, http, erc721Abi, type Address, type Hex } from "viem";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { trocExchangeAbi } from "../src/lib/abi/TrocExchange";
import { foundry } from "viem/chains";

export const RPC = "http://127.0.0.1:8545";
export const pub = createPublicClient({ chain: foundry, transport: http(RPC), cacheTime: 0 }); // pas de cache : lecture exacte

export function deployment(): { collection: Address; exchange: Address; treasury: Address } {
  return JSON.parse(readFileSync(join(__dirname, "..", "..", "contracts", "deployments", "local.json"), "utf8"));
}

/** Comptes de test PUBLICS d'anvil (deverrouilles par anvil : il signe pour eux). */
export const USERS = {
  alice: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
  bob: "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC",
  carol: "0x90F79bf6EB2c4f870365E785982E1f101E93b906",
  dave: "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65", // aucun dragon
  owner: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266", // owner du contrat local
} as const satisfies Record<string, Address>;
export type User = keyof typeof USERS;

export const FEE = 1_000_000_000_000_000n; // 0,001 ETH
export const eth = (s: string) => BigInt(Math.round(Number(s) * 1e6)) * 1_000_000_000_000n;

export async function rpc<T = unknown>(method: string, params: unknown[] = []): Promise<T> {
  const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result as T;
}

export const ownerOf = (id: number) => pub.readContract({ address: deployment().collection, abi: erc721Abi, functionName: "ownerOf", args: [BigInt(id)] });
export const balance = (a: Address) => pub.getBalance({ address: a });
export const read = <F extends "accruedFees" | "nonces" | "deposits" | "isCancelled" | "isFilled">(functionName: F, args: unknown[] = []) =>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  pub.readContract({ address: deployment().exchange, abi: trocExchangeAbi, functionName, args } as any) as Promise<any>;

export async function ownedBy(user: User, maxId = 36) {
  const out: number[] = [];
  for (let i = 1; i <= maxId; i++) if ((await ownerOf(i)) === USERS[user]) out.push(i);
  return out;
}

export async function increaseTime(seconds: number) {
  await rpc("evm_increaseTime", [seconds]);
  await rpc("evm_mine");
}

/** Somme du gas paye par une adresse dans les blocs depuis `fromBlock`. */
export async function gasPaidSince(addr: Address, fromBlock: bigint) {
  const latest = await pub.getBlockNumber();
  let total = 0n;
  for (let b = fromBlock + 1n; b <= latest; b++) {
    const block = await pub.getBlock({ blockNumber: b, includeTransactions: true });
    for (const tx of block.transactions) {
      if (tx.from.toLowerCase() !== addr.toLowerCase()) continue;
      const rc = await pub.getTransactionReceipt({ hash: tx.hash as Hex });
      total += rc.gasUsed * rc.effectiveGasPrice;
    }
  }
  return total;
}
