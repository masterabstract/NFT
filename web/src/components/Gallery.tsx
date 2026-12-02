"use client";
import { useState, useDeferredValue } from "react";
import { useAccount } from "wagmi";
import { useTokens } from "@/lib/api";
import { TokenCard } from "./TokenCard";
import { Empty, Notice } from "./ui";
import { HAS_COLLECTION } from "@/lib/config";

const PAGE = 48;

export function Gallery() {
  const { address } = useAccount();
  const [q, setQ] = useState("");
  const [mine, setMine] = useState(false);
  const [traits, setTraits] = useState<Record<string, string>>({});
  const [limit, setLimit] = useState(PAGE);
  const dq = useDeferredValue(q);

  const { data, isLoading, error } = useTokens({ q: dq, owner: mine ? address : undefined, traits, limit }, HAS_COLLECTION);
  const traitEntries = Object.entries(data?.traits ?? {});

  if (!HAS_COLLECTION) {
    return <Empty title="The gallery will appear once the collection is configured">Set the collection address in <code>.env.local</code>.</Empty>;
  }

  return (
    <section aria-labelledby="gallery-title">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h2 id="gallery-title" className="font-display text-2xl font-semibold">
          The collection
          {data && <span className="ml-3 text-base font-normal text-mist tabular">{data.total} NFT{data.total === 1 ? "" : "s"}</span>}
        </h2>
      </div>

      <div className="mt-5 flex flex-wrap gap-3">
        <label className="relative">
          <span className="sr-only">Search by number</span>
          <input
            inputMode="numeric"
            value={q}
            onChange={(e) => {
              setQ(e.target.value.replace(/[^\d#]/g, ""));
              setLimit(PAGE);
            }}
            placeholder="Number, e.g. 421"
            className="w-44 rounded-full border border-line bg-ink-2 px-4 py-2 text-sm placeholder:text-mist/70 focus:border-brass"
          />
        </label>
        {traitEntries.map(([k, values]) => (
          <label key={k} className="text-sm">
            <span className="sr-only">{k}</span>
            <select
              value={traits[k] ?? ""}
              onChange={(e) => {
                setTraits((t) => ({ ...t, [k]: e.target.value }));
                setLimit(PAGE);
              }}
              className={`rounded-full border bg-ink-2 px-3.5 py-2 ${traits[k] ? "border-brass text-porcelain" : "border-line text-mist"}`}
            >
              <option value="">{k}: all</option>
              {values.map((v) => (
                <option key={v} value={v}>
                  {k}: {v}
                </option>
              ))}
            </select>
          </label>
        ))}
        {address && (
          <label className="flex cursor-pointer items-center gap-2 rounded-full border border-line px-3.5 py-2 text-sm">
            <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} className="accent-[#c8a45e]" />
            Only my NFTs
          </label>
        )}
        {(Object.values(traits).some(Boolean) || q) && (
          <button className="text-sm text-mist underline underline-offset-2 hover:text-porcelain" onClick={() => { setTraits({}); setQ(""); }}>
            Clear filters
          </button>
        )}
      </div>

      {data && data.metaIndexed < data.metaTotal && (
        <p className="mt-3 text-xs text-mist" role="status">
          Loading traits: {data.metaIndexed} of {data.metaTotal} NFTs indexed. Trait filters may be incomplete until this finishes.
        </p>
      )}

      <div className="mt-6">
        {error && <Notice tone="error">Could not load the collection: {(error as Error).message}</Notice>}
        {isLoading && <GridSkeleton />}
        {data && data.tokens.length === 0 && <Empty title="No NFT matches">Try another number or remove a filter.</Empty>}
        {data && data.tokens.length > 0 && (
          <>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
              {data.tokens.map((t) => (
                <TokenCard key={t.id} token={t} href={`/nft/${t.id}`} />
              ))}
            </div>
            {data.total > data.tokens.length && (
              <div className="mt-8 text-center">
                <button className="rounded-full border border-line px-5 py-2 text-sm hover:border-mist" onClick={() => setLimit((l) => l + PAGE)}>
                  Show {Math.min(PAGE, data.total - data.tokens.length)} more
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </section>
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
