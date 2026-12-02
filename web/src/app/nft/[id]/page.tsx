"use client";
import Link from "next/link";
import { use } from "react";
import { useAccount } from "wagmi";
import { speciesOfToken, useOffers, useSpecies, useTokens } from "@/lib/api";
import { Empty, NftImage, Notice } from "@/components/ui";
import { OfferRow } from "@/components/OfferRow";
import { shortAddress, addressUrl, dragonLabel } from "@/lib/format";
import { TRADING_ENABLED } from "@/lib/config";

export default function TokenPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { address } = useAccount();
  const { data, isLoading, error } = useTokens({ ids: [id] });
  const offers = useOffers({ tokenId: id, status: "active" }, TRADING_ENABLED);
  const token = data?.tokens[0];
  const catalog = useSpecies(undefined, !!token);
  const label = speciesOfToken(token, catalog.data?.trait);
  const sp = catalog.data?.species.find((s) => s.label.toLowerCase() === label?.toLowerCase());
  const asking = useOffers({ species: sp?.root, status: "active" }, TRADING_ENABLED && !!sp);
  const isOwner = !!address && token?.owner === address;

  if (!/^\d+$/.test(id)) return <Notice tone="error">Invalid token number.</Notice>;
  if (isLoading) return <p className="text-mist">Loading…</p>;
  if (error) return <Notice tone="error">{(error as Error).message}</Notice>;
  if (!token) return <Empty title={`Token ${id} does not exist in this collection`} />;

  const ownerUrl = token.owner ? addressUrl(token.owner) : null;
  return (
    <div className="grid gap-10 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div>
        <NftImage src={token.image} alt={token.name} fallback={dragonLabel(id, token.rank)} className="rounded-pan text-6xl" />
      </div>
      <div>
        <p className="token-number text-6xl">{dragonLabel(id, token.rank)}</p>
        <p className="mt-1 text-lg text-mist">
          {label ? `${label}, ` : ""}token {id}
          {token.rank ? <span className="text-sm">, OpenSea rarity rank {token.rank}</span> : null}
        </p>
        <p className="mt-4 text-sm text-mist">
          Owned by{" "}
          {isOwner ? (
            <span className="text-porcelain">you</span>
          ) : ownerUrl ? (
            <a className="text-porcelain underline underline-offset-2" href={ownerUrl} target="_blank" rel="noreferrer">{shortAddress(token.owner)}</a>
          ) : (
            <span className="text-porcelain">{shortAddress(token.owner)}</span>
          )}
        </p>

        {token.openseaUrl && (
          <p className="mt-2 text-sm">
            <a href={token.openseaUrl} target="_blank" rel="noreferrer" className="text-mist underline underline-offset-2 hover:text-porcelain">
              View on OpenSea
            </a>
          </p>
        )}

        {TRADING_ENABLED && <div className="mt-6">
          {isOwner ? (
            <Link href={`/propose?give=${id}`} className="inline-block rounded-full bg-brass px-6 py-3 font-medium text-ink hover:bg-[#d6b46e]">Trade this dragon for a species</Link>
          ) : sp ? (
            <Link href={`/propose?species=${sp.root}`} className="inline-block rounded-full bg-brass px-6 py-3 font-medium text-ink hover:bg-[#d6b46e]">Ask for any {sp.label}</Link>
          ) : null}
        </div>}

        {token.attributes.length > 0 && (
          <dl className="mt-8 grid grid-cols-2 gap-2">
            {token.attributes.map((a) => (
              <div key={a.trait_type} className="rounded-xl border border-line px-3.5 py-2.5">
                <dt className="text-xs text-mist">{a.trait_type}</dt>
                <dd className="font-medium">{a.value}</dd>
              </div>
            ))}
          </dl>
        )}

        {TRADING_ENABLED && (
          <>
            {sp && (
              <>
                <h2 className="mt-10 font-display text-xl font-semibold">Offers asking for a {sp.label}</h2>
                <p className="mt-1 text-sm text-mist">Any {sp.label} holder can accept these, with this dragon or another one.</p>
                <div className="mt-3 space-y-2">
                  {asking.data?.offers.length ? asking.data.offers.map((o) => <OfferRow key={o.id} stored={o} me={address} ranks={asking.data.ranks} />) : <p className="text-sm text-mist">None right now.</p>}
                </div>
              </>
            )}
            <h2 className="mt-10 font-display text-xl font-semibold">Offers giving this dragon</h2>
            <div className="mt-3 space-y-2">
              {offers.data?.offers.length ? offers.data.offers.map((o) => <OfferRow key={o.id} stored={o} me={address} ranks={offers.data.ranks} />) : <p className="text-sm text-mist">No open offers.</p>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
