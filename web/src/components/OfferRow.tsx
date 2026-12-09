"use client";
import Link from "next/link";
import { STATUS_LABEL, ZERO_ADDRESS, tokensLabel, wantsLabel, type StoredOffer } from "@/lib/offer";
import { formatEth, shortAddress, timeLeft, formatDate, type Ranks } from "@/lib/format";
import { StatusPill } from "./ui";

/** Ligne compacte d'offre : "#12 + #40 for 1 x Species: Acid +0.05 ETH requested" */
export function OfferRow({ stored, me }: { stored: StoredOffer; me?: string; ranks?: Ranks }) {
  const o = stored.offer;
  const lower = me?.toLowerCase();
  const iAmMaker = lower === o.maker.toLowerCase();
  const who = iAmMaker ? (o.taker === ZERO_ADDRESS ? "Open to everyone" : `To ${shortAddress(o.taker)}`) : `From ${shortAddress(o.maker)}`;
  const makerEth = BigInt(o.makerEth);
  const takerEth = BigInt(o.takerEth);
  const gives = o.makerTokenIds.length > 0;
  const wants = stored.wants ?? [];

  return (
    <Link href={`/trades/${stored.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-line px-4 py-3 hover:border-mist">
      <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
        {gives && <span className="token-number text-lg">{tokensLabel(o.makerTokenIds)}</span>}
        {makerEth > 0n && <span className="text-sm text-verdigris tabular">{gives ? "+" : ""}{formatEth(makerEth)} ETH</span>}
        <span className="text-sm text-mist">for</span>
        {wants.length > 0 && <span className="font-display text-lg font-semibold text-brass">{wantsLabel(wants)}</span>}
        {takerEth > 0n && <span className="text-sm text-brass tabular">{wants.length ? "+" : ""}{formatEth(takerEth)} ETH</span>}
        {stored.filledTokenIds?.length ? <span className="text-sm text-mist">(got {tokensLabel(stored.filledTokenIds)})</span> : null}
      </div>
      <span className="text-sm text-mist">{who}</span>
      <span className="text-xs text-mist tabular">
        {stored.status === "active" ? `expires in ${timeLeft(BigInt(o.expiry))}` : formatDate(stored.updatedAt)}
      </span>
      <StatusPill status={stored.status} label={STATUS_LABEL[stored.status]} />
    </Link>
  );
}
