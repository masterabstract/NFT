"use client";
import Link from "next/link";
import { STATUS_LABEL, ZERO_ADDRESS, type StoredOffer } from "@/lib/offer";
import { formatEth, shortAddress, timeLeft, formatDate } from "@/lib/format";
import { StatusPill } from "./ui";

/** Ligne compacte d'offre : "#12 Ember for any Frost +0.05 ETH" */
export function OfferRow({ stored, me }: { stored: StoredOffer; me?: string }) {
  const o = stored.offer;
  const lower = me?.toLowerCase();
  const iAmMaker = lower === o.maker.toLowerCase();
  const who = iAmMaker ? (o.taker === ZERO_ADDRESS ? "Open to all holders" : `To ${shortAddress(o.taker)}`) : `From ${shortAddress(o.maker)}`;
  const makerEth = BigInt(o.makerEth);
  const takerEth = BigInt(o.takerEth);

  return (
    <Link href={`/trades/${stored.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-line px-4 py-3 hover:border-mist">
      <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
        <span className="token-number text-lg">#{o.makerTokenId}</span>
        {stored.makerSpecies && <span className="text-sm text-porcelain">{stored.makerSpecies}</span>}
        <span className="text-sm text-mist">for any</span>
        <span className="font-display text-lg font-semibold text-brass">{stored.speciesLabel ?? "species"}</span>
        {stored.filledTokenId && <span className="text-sm text-mist">(got #{stored.filledTokenId})</span>}
        {makerEth > 0n && <span className="text-sm text-verdigris tabular">+{formatEth(makerEth)} ETH added</span>}
        {takerEth > 0n && <span className="text-sm text-brass tabular">+{formatEth(takerEth)} ETH requested</span>}
      </div>
      <span className="text-sm text-mist">{who}</span>
      <span className="text-xs text-mist tabular">
        {stored.status === "active" ? `expires in ${timeLeft(BigInt(o.expiry))}` : formatDate(stored.updatedAt)}
      </span>
      <StatusPill status={stored.status} label={STATUS_LABEL[stored.status]} />
    </Link>
  );
}
