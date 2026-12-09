import Link from "next/link";
import { Gallery } from "@/components/Gallery";
import { erc721Abi } from "viem";
import { COLLECTION_ADDRESS, TRADING_ENABLED } from "@/lib/config";
import { publicClient } from "@/lib/server/chain";

export const revalidate = 3600; // nom de la collection relu au plus une fois par heure

/** Nom affiche : NEXT_PUBLIC_COLLECTION_NAME, sinon name() lu sur la blockchain, sinon generique. */
async function collectionName(): Promise<string> {
  if (process.env.NEXT_PUBLIC_COLLECTION_NAME) return process.env.NEXT_PUBLIC_COLLECTION_NAME;
  if (!COLLECTION_ADDRESS) return "a single collection";
  const name = await publicClient.readContract({ address: COLLECTION_ADDRESS, abi: erc721Abi, functionName: "name" }).catch(() => "");
  return name.trim() || "a single collection";
}

export default async function Home() {
  const name = await collectionName();
  return (
    <>
      <section className="grid gap-10 pb-14 pt-6 md:grid-cols-[1.3fr_1fr] md:items-end">
        <div>
          <h1 className="font-display text-[2.6rem] font-bold leading-[1.02] tracking-tight text-balance sm:text-6xl" style={{ fontStretch: "88%" }}>
            Your dragons for the ones you want.
            <br />
            <span className="text-mist">In a single transaction.</span>
          </h1>
          <p className="mt-5 max-w-[34rem] text-lg text-mist">
            A swap desk for {name} only. Offer one or several of your dragons for one or several others: a precise dragon, or any dragon with the traits you pick (species, origin, outfit color, tier). Anyone who owns them can accept. Your dragons stay in your wallet until the trade, and every trade goes through in full or not at all.
          </p>
          {TRADING_ENABLED ? (
            <div className="mt-7 flex flex-wrap gap-3">
              <Link href="/propose" className="rounded-full bg-brass px-6 py-3 font-medium text-ink hover:bg-[#d6b46e]">
                Propose a trade
              </Link>
              <Link href="/trades" className="rounded-full border border-line px-6 py-3 hover:border-mist">
                View my offers
              </Link>
            </div>
          ) : (
            <p className="mt-7 max-w-[34rem] rounded-xl border border-brass/40 px-4 py-3 text-sm text-[#dcc28d]">
              Trading is not open yet. You can already browse the collection and find dragons by number, species or trait.
            </p>
          )}
        </div>
        <ol className="space-y-4 border-l border-brass/40 pl-6 text-[15px]">
          <li>
            <p className="font-medium">1. You build the offer</p>
            <p className="text-mist">The dragons you give, the dragons or traits you want, and ETH on top if needed.</p>
          </li>
          <li>
            <p className="font-medium">2. You sign it, for free</p>
            <p className="text-mist">A simple signature in your wallet. No NFT moves.</p>
          </li>
          <li>
            <p className="font-medium">3. Someone who owns them accepts</p>
            <p className="text-mist">The contract checks every dragon against your request and swaps them all in one go. A flat 0.001 ETH fee, plus 1% of any ETH added to the trade.</p>
          </li>
        </ol>
      </section>
      <Gallery />
    </>
  );
}
