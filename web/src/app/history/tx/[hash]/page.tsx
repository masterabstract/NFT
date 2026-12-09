"use client";
import { TRADING_ENABLED as __TRADING, FEE_WEI } from "@/lib/config";
import { Empty as __Empty } from "@/components/ui";
import Link from "next/link";
import { use } from "react";
import { useQuery } from "@tanstack/react-query";
import { get } from "@/lib/api";
import { formatDate, formatEth, shortAddress, txUrl, dragonLabel } from "@/lib/format";
import { EXCHANGE_ADDRESS } from "@/lib/config";
import { Notice } from "@/components/ui";

type Verification = {
  ranks?: Record<string, number>;
  hash: string;
  status: "success" | "reverted";
  blockNumber: string;
  confirmations: string;
  timestamp: number;
  from: string;
  to: string | null;
  value: string;
  toIsExchange: boolean;
  exchangeEvents: { name: string; args: Record<string, string | string[]> }[];
  nftTransfers: { from: string; to: string; tokenId: string }[];
};

function TxPage({ params }: { params: Promise<{ hash: string }> }) {
  const { hash } = use(params);
  const { data, isLoading, error } = useQuery({ queryKey: ["tx", hash], queryFn: () => get<Verification>(`/api/history/tx/${hash}`) });
  const ext = txUrl(hash);

  if (isLoading) return <p className="text-mist">Reading the receipt from the blockchain…</p>;
  if (error || !data) return <Notice tone="error">{(error as Error)?.message ?? "Transaction not found"}</Notice>;

  const exec = data.exchangeEvents.find((e) => e.name === "OfferExecuted");
  const checks = [
    { ok: data.status === "success", label: "The transaction succeeded" },
    { ok: data.toIsExchange, label: `It was sent to exchange contract ${shortAddress(EXCHANGE_ADDRESS)}` },
    ...(exec
      ? [
          (() => {
            const n = (exec.args.makerTokenIds as string[]).length + (exec.args.takerTokenIds as string[]).length;
            return { ok: data.nftTransfers.length === n, label: `${data.nftTransfers.length} of ${n} dragons transferred in the same transaction` };
          })(),
          { ok: BigInt(exec.args.fee as string) === FEE_WEI, label: `Flat fee collected: exactly ${formatEth(FEE_WEI)} ETH` },
          {
            ok: BigInt(exec.args.ethFee as string) === ((BigInt(exec.args.makerEth as string) + BigInt(exec.args.takerEth as string)) * 100n) / 10_000n,
            label: `ETH fee: exactly 1% of the ETH traded (${formatEth(BigInt(exec.args.ethFee as string), 8)} ETH)`,
          },
          { ok: BigInt(data.value) === BigInt(exec.args.takerEth as string) + BigInt(exec.args.fee as string), label: "ETH sent = ETH requested + fee" },
        ]
      : []),
  ];

  return (
    <div className="max-w-3xl">
      <Link href="/history" className="text-sm text-mist hover:text-porcelain">Back to history</Link>
      <h1 className="mt-3 font-display text-3xl font-bold tracking-tight">Transaction verification</h1>
      <p className="mt-1 break-all font-mono text-xs text-mist">{hash}</p>
      <p className="mt-3 text-sm text-mist">
        Data just read from the blockchain: block {data.blockNumber} ({data.confirmations} confirmation{Number(data.confirmations) > 1 ? "s" : ""}), {formatDate(data.timestamp)}.
        {ext && <> Independent check: <a className="text-porcelain underline underline-offset-2" href={ext} target="_blank" rel="noreferrer">view on Etherscan</a>.</>}
      </p>

      <ul className="mt-6 space-y-2">
        {checks.map((c) => (
          <li key={c.label} className={`flex items-center gap-3 rounded-xl border px-4 py-2.5 text-sm ${c.ok ? "border-verdigris/40" : "border-rust/50"}`}>
            <span className={c.ok ? "text-verdigris" : "text-rust"}>{c.ok ? "Verified" : "Mismatch"}</span>
            {c.label}
          </li>
        ))}
      </ul>

      {exec && (
        <section className="mt-8">
          <h2 className="font-display text-xl font-semibold">Trade</h2>
          <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
            <div><dt className="text-mist">Author</dt><dd className="font-mono text-xs">{exec.args.maker as string}</dd></div>
            <div><dt className="text-mist">Executed by</dt><dd className="font-mono text-xs">{exec.args.taker as string}</dd></div>
            <div><dt className="text-mist">ETH paid by the executor</dt><dd className="tabular">{formatEth(BigInt(exec.args.takerEth as string))} ETH</dd></div>
            <div><dt className="text-mist">ETH paid by the author</dt><dd className="tabular">{formatEth(BigInt(exec.args.makerEth as string))} ETH</dd></div>
          </dl>
        </section>
      )}

      {data.nftTransfers.length > 0 && (
        <section className="mt-8">
          <h2 className="font-display text-xl font-semibold">Dragons transferred in this transaction</h2>
          <ul className="mt-3 space-y-1.5 text-sm">
            {data.nftTransfers.map((t) => (
              <li key={t.tokenId} className="flex flex-wrap gap-x-2">
                <Link href={`/nft/${t.tokenId}`} className="token-number text-base hover:text-brass">{dragonLabel(t.tokenId, data.ranks?.[t.tokenId])}</Link>
                <span className="text-mist">from</span><span className="font-mono text-xs leading-6">{shortAddress(t.from)}</span>
                <span className="text-mist">to</span><span className="font-mono text-xs leading-6">{shortAddress(t.to)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** Lecture seule (Mainnet) ou echanges non configures : page fermee. */
export default function Page(props: { params: Promise<{ hash: string }> }) {
  if (!__TRADING) return <__Empty title="Trading is not open yet">You can browse the collection in the gallery in the meantime.</__Empty>;
  return <TxPage {...props} />;
}
