"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { get } from "@/lib/api";
import { formatDate, formatEth, shortAddress, txUrl, dragonLabel } from "@/lib/format";
import { Empty, Notice } from "./ui";

export type ChainEvent =
  | { kind: "executed"; offerHash: string; maker: string; taker: string; makerTokenId: string; takerTokenId: string; speciesRoot: string; makerEth: string; takerEth: string; fee: string; ethFee: string; txHash: string; blockNumber: string; timestamp: number }
  | { kind: "cancelled"; offerHash: string; maker: string; txHash: string; blockNumber: string; timestamp: number }
  | { kind: "cancelledAll"; maker: string; newNonce: string; txHash: string; blockNumber: string; timestamp: number };

type HistoryResponse = {
  ranks?: Record<string, number>; source: "blockchain"; events: ChainEvent[]; scannedTo: string | null; totals: { executed: number; feesWei: string } };

export function useChainHistory(params: { address?: string; kind?: string; tokenId?: string }, enabled = true) {
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => v && sp.set(k, v));
  return useQuery({ queryKey: ["history", sp.toString()], queryFn: () => get<HistoryResponse>(`/api/history?${sp}`), enabled, refetchInterval: 20_000 });
}

function who(a: string, me?: string) {
  return me && a.toLowerCase() === me.toLowerCase() ? "you" : shortAddress(a);
}

/** Liste d'evenements lus sur la blockchain, chacun relie a sa transaction verifiable. */
export function ChainHistory({ address, kind, me, emptyText }: { address?: string; kind?: string; me?: string; emptyText?: string }) {
  const { data, isLoading, error } = useChainHistory({ address, kind });
  if (isLoading) return <p className="text-mist">Reading the blockchain…</p>;
  if (error) return <Notice tone="error">Could not read the blockchain: {(error as Error).message}</Notice>;
  if (!data?.events.length) return <Empty title={emptyText ?? "No on-chain events yet"} />;

  return (
    <div>
      <p className="mb-3 text-xs text-mist">
        Source: exchange contract events, read up to block {data.scannedTo}. Each line links to its transaction.
      </p>
      <ol className="space-y-2">
        {data.events.map((e) => {
          const ext = txUrl(e.txHash);
          return (
            <li key={e.txHash + e.kind + ("offerHash" in e ? e.offerHash : "")} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-line px-4 py-3">
              <div className="min-w-0 flex-1">
                {e.kind === "executed" ? (
                  <p className="flex flex-wrap items-baseline gap-x-2">
                    <span className="text-sm text-verdigris">Trade</span>
                    <span className="token-number text-lg">{dragonLabel(e.makerTokenId, data.ranks?.[e.makerTokenId])}</span>
                    <span className="text-sm text-mist">from {who(e.maker, me)} for</span>
                    <span className="token-number text-lg">{dragonLabel(e.takerTokenId, data.ranks?.[e.takerTokenId])}</span>
                    <span className="text-sm text-mist">from {who(e.taker, me)}</span>
                    {BigInt(e.takerEth) > 0n && <span className="text-sm tabular">+{formatEth(BigInt(e.takerEth))} ETH paid by {who(e.taker, me)}</span>}
                    {BigInt(e.makerEth) > 0n && <span className="text-sm tabular">+{formatEth(BigInt(e.makerEth))} ETH paid by {who(e.maker, me)}</span>}
                  </p>
                ) : e.kind === "cancelled" ? (
                  <p className="text-sm"><span className="text-mist">Cancellation</span> of an offer from {who(e.maker, me)}</p>
                ) : (
                  <p className="text-sm"><span className="text-mist">Cancellation of all offers</span> from {who(e.maker, me)}</p>
                )}
              </div>
              <span className="text-xs text-mist tabular">block {e.blockNumber}, {formatDate(e.timestamp)}</span>
              {e.kind === "executed" && (
                <span className="text-xs text-mist tabular">
                  fee {formatEth(BigInt(e.fee))} ETH{BigInt(e.ethFee) > 0n ? ` + ${formatEth(BigInt(e.ethFee), 8)} ETH (1%)` : ""}
                </span>
              )}
              <span className="flex gap-3 text-sm">
                <Link href={`/history/tx/${e.txHash}`} className="underline underline-offset-2 hover:text-brass">Verify</Link>
                {ext && <a href={ext} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-brass">Etherscan</a>}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
