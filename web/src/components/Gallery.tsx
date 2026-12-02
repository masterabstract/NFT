"use client";
import { useState, useDeferredValue } from "react";
import { useAccount } from "wagmi";
import Link from "next/link";
import { useSpecies, useTokens, type SpeciesInfo } from "@/lib/api";
import { Empty, NftImage, Notice } from "./ui";
import { HAS_COLLECTION, TRADING_ENABLED } from "@/lib/config";
import { dragonLabel } from "@/lib/format";

/**
 * Galerie par ESPECE : une carte par espece (image d'un dragon representatif, effectif),
 * et pour un wallet connecte, ses dragons regroupes par espece (xN).
 * Les echanges se font par espece : afficher chaque NFT individuellement n'apporte rien ici.
 */
export function Gallery() {
  const { address } = useAccount();
  const [onlyMine, setOnlyMine] = useState(false);
  const catalog = useSpecies(address, HAS_COLLECTION);
  const data = catalog.data;
  const list = (data?.species ?? []).filter((s) => !onlyMine || (s.mine?.length ?? 0) > 0);
  const owned = (data?.species ?? []).reduce((n, s) => n + (s.mine?.length ?? 0), 0);

  if (!HAS_COLLECTION) {
    return <Empty title="The gallery will appear once the collection is configured">Set the collection address in <code>.env.local</code>.</Empty>;
  }

  return (
    <section aria-labelledby="gallery-title">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h2 id="gallery-title" className="font-display text-2xl font-semibold">
          The species
          {data && (
            <span className="ml-3 text-base font-normal text-mist tabular">
              {data.species.length} species, {data.total} dragons
            </span>
          )}
        </h2>
        <NumberSearch />
      </div>

      {address && data && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <label className="flex cursor-pointer items-center gap-2 rounded-full border border-line px-3.5 py-2 text-sm">
            <input type="checkbox" checked={onlyMine} onChange={(e) => setOnlyMine(e.target.checked)} className="accent-[#c8a45e]" />
            Only my species
          </label>
          <span className="text-sm text-mist tabular" data-testid="owned-count">You own {owned} dragon{owned === 1 ? "" : "s"}</span>
        </div>
      )}

      {data && !data.complete && (
        <p className="mt-3 text-xs text-mist" role="status">
          Reading species from the collection: {data.indexed} of {data.total} dragons.
        </p>
      )}

      <div className="mt-6">
        {catalog.error && <Notice tone="error">Could not load the collection: {(catalog.error as Error).message}</Notice>}
        {catalog.isLoading && <GridSkeleton n={8} />}
        {data?.complete && data.species.length === 0 && <Empty title="No species found">No dragon has a “{data.trait}” trait.</Empty>}
        {onlyMine && data && list.length === 0 && <Empty title="You do not own any dragon yet" />}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {list.map((s) => (
            <SpeciesTile key={s.root} s={s} />
          ))}
        </div>
      </div>
    </section>
  );
}

function SpeciesTile({ s }: { s: SpeciesInfo }) {
  const mine = s.mine ?? [];
  return (
    <article className="flex flex-col rounded-2xl border border-line bg-ink-2/50 p-2.5" aria-label={`Species ${s.label}`}>
      <NftImage src={s.image} alt="" fallback={s.label} />
      <div className="mt-2.5 flex items-baseline justify-between gap-2 px-1">
        <h3 className="font-display text-lg font-semibold leading-tight">{s.label}</h3>
        <span className="text-xs text-mist tabular">{s.count} dragons</span>
      </div>
      {mine.length > 0 && (
        <div className="mt-2 px-1">
          <p className="text-sm text-brass tabular">You own ×{mine.length}</p>
          <ul className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-xs">
            {mine.slice(0, 6).map((d) => (
              <li key={d.id}>
                <Link href={`/nft/${d.id}`} className="token-number text-mist hover:text-porcelain">{dragonLabel(d.id, d.rank)}</Link>
              </li>
            ))}
            {mine.length > 6 && <li className="text-mist">+{mine.length - 6}</li>}
          </ul>
        </div>
      )}
      {TRADING_ENABLED && s.registered !== false && (
        <div className="mt-auto flex flex-wrap gap-2 px-1 pt-3 text-sm">
          <Link href={`/propose?species=${s.root}`} className="rounded-full border border-line px-3 py-1 hover:border-brass">Ask for one</Link>
          {mine.length > 0 && <Link href={`/propose?giveSpecies=${s.root}`} className="rounded-full border border-line px-3 py-1 hover:border-brass">Offer one</Link>}
        </div>
      )}
    </article>
  );
}

/** Recherche d'un dragon par numero affiche (rang) ou par numero de jeton. */
function NumberSearch() {
  const [q, setQ] = useState("");
  const dq = useDeferredValue(q);
  const res = useTokens({ q: dq, limit: 6 }, dq.length > 0);
  return (
    <div className="relative">
      <label>
        <span className="sr-only">Find a dragon by number</span>
        <input
          inputMode="numeric"
          value={q}
          onChange={(e) => setQ(e.target.value.replace(/[^\d]/g, ""))}
          placeholder="Find a dragon by number"
          className="w-60 rounded-full border border-line bg-ink-2 px-4 py-2 text-sm placeholder:text-mist/70 focus:border-brass"
        />
      </label>
      {dq && res.data && (
        <ul className="absolute right-0 z-20 mt-2 w-60 rounded-2xl border border-line bg-ink p-2 text-sm shadow-xl">
          {res.data.tokens.length === 0 && <li className="px-2 py-1.5 text-mist">No dragon with this number</li>}
          {res.data.tokens.map((t) => (
            <li key={t.id}>
              <Link href={`/nft/${t.id}`} className="flex justify-between rounded-lg px-2 py-1.5 hover:bg-ink-2">
                <span className="token-number">{dragonLabel(t.id, t.rank)}</span>
                <span className="truncate pl-2 text-mist">{t.name}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function GridSkeleton({ n = 12 }: { n?: number }) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6" aria-hidden>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="p-2">
          <div className="aspect-square animate-pulse rounded-xl bg-ink-2" />
          <div className="mt-2.5 h-5 w-12 rounded bg-ink-2" />
        </div>
      ))}
    </div>
  );
}
