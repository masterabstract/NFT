"use client";
import { TRADING_ENABLED as __TRADING } from "@/lib/config";
import { Empty as __Empty } from "@/components/ui";
import { useAccount } from "wagmi";
import { useState } from "react";
import { ChainHistory, useChainHistory } from "@/components/ChainHistory";
import { formatEth } from "@/lib/format";
import { EXCHANGE_ADDRESS } from "@/lib/config";

function HistoryPage() {
  const { address } = useAccount();
  const [mine, setMine] = useState(false);
  const [kind, setKind] = useState("executed");
  const totals = useChainHistory({ kind: "executed" });

  return (
    <div>
      <h1 className="font-display text-3xl font-bold tracking-tight sm:text-4xl">On-chain history</h1>
      <p className="mt-2 max-w-2xl text-mist">
        Everything shown here is read directly from the events of contract <span className="font-mono text-xs">{EXCHANGE_ADDRESS}</span>, not from our database. Every trade can be verified transaction by transaction.
      </p>
      {totals.data && (
        <dl className="mt-5 flex flex-wrap gap-x-10 gap-y-3">
          <div><dt className="text-sm text-mist">Completed trades</dt><dd className="token-number text-3xl">{totals.data.totals.executed}</dd></div>
          <div><dt className="text-sm text-mist">Fees collected</dt><dd className="token-number text-3xl">{formatEth(BigInt(totals.data.totals.feesWei))} ETH</dd></div>
        </dl>
      )}
      <div className="mt-6 flex flex-wrap gap-3 text-sm">
        <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Event type" className="rounded-full border border-line bg-ink-2 px-3.5 py-2">
          <option value="executed">Completed trades</option>
          <option value="cancelled,cancelledAll">Cancellations</option>
          <option value="">Everything</option>
        </select>
        {address && (
          <label className="flex cursor-pointer items-center gap-2 rounded-full border border-line px-3.5 py-2">
            <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} className="accent-[#c8a45e]" />
            Only mine
          </label>
        )}
      </div>
      <div className="mt-5">
        <ChainHistory address={mine ? address : undefined} kind={kind || undefined} me={address} />
      </div>
    </div>
  );
}

/** Lecture seule (Mainnet) ou echanges non configures : page fermee. */
export default function Page() {
  if (!__TRADING) return <__Empty title="Trading is not open yet">You can browse the collection in the gallery in the meantime.</__Empty>;
  return <HistoryPage />;
}
