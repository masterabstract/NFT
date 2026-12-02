"use client";
import Link from "next/link";
import { useReadContracts } from "wagmi";
import { useQuery } from "@tanstack/react-query";
import type { Address } from "viem";
import { trocExchangeAbi } from "@/lib/abi/TrocExchange";
import { COLLECTION_ADDRESS, EXCHANGE_ADDRESS, FEE_WEI } from "@/lib/config";
import { addressUrl, formatEth, shortAddress } from "@/lib/format";
import { get, useSpecies } from "@/lib/api";

/**
 * Page publique de transparence : contrats, administrateur, tresorerie, liste officielle des
 * especes (lues on-chain) et explication des alertes de securite des wallets.
 */
export default function AboutPage() {
  const ex = { address: EXCHANGE_ADDRESS ?? undefined, abi: trocExchangeAbi } as const;
  const reads = useReadContracts({
    contracts: [
      { ...ex, functionName: "owner" },
      { ...ex, functionName: "treasury" },
      { ...ex, functionName: "paused" },
    ],
    query: { enabled: !!EXCHANGE_ADDRESS },
  });
  const [owner, treasury, paused] = (reads.data ?? []).map((r) => r.result) as [Address?, Address?, boolean?];
  const species = useSpecies();
  const history = useQuery({
    queryKey: ["about-history"],
    queryFn: () => get<{ totals: { executed: number } }>("/api/history?kind=executed&limit=1"),
    enabled: !!EXCHANGE_ADDRESS,
  });

  return (
    <div className="max-w-4xl space-y-12">
      <header>
        <h1 className="font-display text-3xl font-bold tracking-tight sm:text-4xl">About Pocket Dragons Swap</h1>
        <p className="mt-3 text-lg text-mist">
          A community swap desk for Pocket Dragons: offer one of your dragons for any dragon of another species, wallet to wallet, in a single
          transaction. Your dragons never leave your wallet until the trade happens.
        </p>
      </header>

      <section aria-labelledby="who">
        <h2 id="who" className="font-display text-2xl font-semibold">Who runs this site</h2>
        <p className="mt-3 leading-relaxed">
          Pocket Dragons Swap is built and run by a long-standing member of the NFT ecosystem, known in the community. Its only goal is to help
          Pocket Dragons holders trade with each other simply and safely, without giving their dragons to a middleman.
        </p>
        <p className="mt-3 leading-relaxed text-mist">
          Everything that matters is public and can be checked by anyone: the exchange contract source code is verified on Etherscan, and the
          addresses below are read live from the blockchain.
        </p>
      </section>

      <section aria-labelledby="contracts">
        <h2 id="contracts" className="font-display text-2xl font-semibold">Contracts</h2>
        <dl className="mt-4 divide-y divide-line rounded-pan border border-line">
          <AddressRow k="Exchange" a={EXCHANGE_ADDRESS} note="Source code verified on Etherscan" code />
          <AddressRow k="Allowed collection" a={COLLECTION_ADDRESS} note="Pocket Dragons, the only collection accepted by the contract" />
          <AddressRow k="Administrator" a={owner ?? null} loading={reads.isLoading} />
          <AddressRow k="Treasury" a={treasury ?? null} loading={reads.isLoading} note="Receives the fees" />
          <div className="flex flex-wrap items-baseline justify-between gap-2 px-5 py-4">
            <dt className="text-mist">Status</dt>
            <dd className={paused ? "text-rust" : "text-verdigris"}>{paused === undefined ? "…" : paused ? "Paused" : "Active"}</dd>
          </div>
          <div className="flex flex-wrap items-baseline justify-between gap-2 px-5 py-4">
            <dt className="text-mist">Fees</dt>
            <dd className="text-right">
              {formatEth(FEE_WEI)} ETH per completed trade, plus 1% of any ETH added to a trade
              <span className="block text-sm text-mist">Fixed in the contract: nobody can change them.</span>
            </dd>
          </div>
          <div className="flex flex-wrap items-baseline justify-between gap-2 px-5 py-4">
            <dt className="text-mist">Completed trades</dt>
            <dd className="tabular">{history.data ? history.data.totals.executed : "…"}</dd>
          </div>
        </dl>
      </section>

      <section aria-labelledby="species">
        <h2 id="species" className="font-display text-2xl font-semibold">Official species list</h2>
        <p className="mt-3 leading-relaxed text-mist">
          Each species is read from the “{species.data?.trait ?? "species"}” trait of every dragon. Registering a species writes the fingerprint of its
          list of dragons (a Merkle root) into the contract: from then on, the contract itself checks that a dragon belongs to the species requested in
          an offer. Removing a species makes the offers asking for it impossible to execute.
        </p>
        {species.data && !species.data.complete && (
          <p className="mt-3 text-sm text-mist" role="status">
            Reading the collection: {species.data.indexed} of {species.data.total} dragons.
          </p>
        )}
        {species.data && (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-sm">
              <thead className="text-mist">
                <tr className="border-b border-line">
                  <th className="py-2 font-normal">Species</th>
                  <th className="py-2 font-normal">Dragons</th>
                  <th className="py-2 font-normal">Fingerprint</th>
                  <th className="py-2 font-normal">In the contract</th>
                </tr>
              </thead>
              <tbody>
                {species.data.species.map((s) => (
                  <tr key={s.root} className="border-b border-line/60" data-testid="public-species-row">
                    <td className="py-2.5 font-display font-semibold">{s.label}</td>
                    <td className="py-2.5 tabular">{s.count}</td>
                    <td className="py-2.5 font-mono text-xs text-mist" title={s.root}>{shortAddress(s.root)}</td>
                    <td className="py-2.5">{s.registered ? <span className="text-verdigris">Registered</span> : <span className="text-mist">Not registered yet</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {species.data.withoutSpecies > 0 && (
              <p className="mt-2 text-sm text-mist">{species.data.withoutSpecies} special dragons have no species and cannot be traded here.</p>
            )}
          </div>
        )}
      </section>

      <section aria-labelledby="alerts">
        <h2 id="alerts" className="font-display text-2xl font-semibold">Why your wallet may show a warning</h2>
        <p className="mt-3 leading-relaxed">
          MetaMask and other wallets automatically check every website and every request. Pocket Dragons Swap is new, and it uses the same kind of
          requests as any NFT marketplace: connecting your wallet, signing an offer, allowing a contract to move an NFT. Scam sites use those requests
          too, so a new site that makes them can be flagged automatically, before anyone has reviewed it. A warning is a precaution, not a finding
          about this site. We have asked for a review.
        </p>
        <p className="mt-4 font-medium">What this site asks, and what it never asks</p>
        <ul className="mt-2 space-y-2 leading-relaxed text-mist">
          <li><span className="text-porcelain">One dragon at a time.</span> You only allow the exchange contract to move the dragon of your trade, never all your NFTs.</li>
          <li><span className="text-porcelain">A readable signature.</span> Your offer signature shows the dragon you give, the species you want, the ETH amounts and the expiry. Signing is free and moves nothing.</li>
          <li><span className="text-porcelain">Both sides or nothing.</span> The contract swaps the two dragons in one transaction, or cancels everything.</li>
          <li><span className="text-porcelain">Never your recovery phrase or private key.</span> No real site will ever ask for them.</li>
        </ul>
        <p className="mt-4 leading-relaxed text-mist">
          Before you sign, check that the address in your browser is this site, and that your wallet shows the exchange contract{" "}
          {EXCHANGE_ADDRESS && <span className="font-mono text-porcelain">{shortAddress(EXCHANGE_ADDRESS)}</span>}. If anything looks different, stop.
        </p>
      </section>

      <p className="text-sm text-mist">
        <Link href="/" className="underline underline-offset-2 hover:text-porcelain">Back to the species</Link>
      </p>
    </div>
  );
}

function AddressRow({ k, a, note, code, loading }: { k: string; a: Address | null; note?: string; code?: boolean; loading?: boolean }) {
  const url = a ? addressUrl(a) : null;
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2 px-5 py-4">
      <dt className="text-mist">{k}</dt>
      <dd className="min-w-0 text-right">
        {a ? (
          url ? (
            <a href={code ? `${url}#code` : url} target="_blank" rel="noreferrer" className="break-all font-mono text-sm underline underline-offset-2 hover:text-brass">{a}</a>
          ) : (
            <span className="break-all font-mono text-sm">{a}</span>
          )
        ) : (
          <span className="text-mist">{loading ? "…" : "Not configured"}</span>
        )}
        {note && <span className="block text-xs text-mist">{note}</span>}
      </dd>
    </div>
  );
}
