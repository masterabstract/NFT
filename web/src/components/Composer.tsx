"use client";
import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useAccount } from "wagmi";
import { WalletButton } from "@/components/WalletButton";
import { getAddress, type Address } from "viem";
import { useOffer, useTokens, post, type Token } from "@/lib/api";
import { TokenCard } from "./TokenCard";
import { Button, Notice, Empty } from "./ui";
import { GridSkeleton } from "./Gallery";
import { COLLECTION_ADDRESS, FEE_WEI, TRADING_ENABLED, MAX_TOKENS_PER_SIDE, CHAIN_ID } from "@/lib/config";
import { formatEth, parseEthInput, shortAddress } from "@/lib/format";
import { offerToJson, randomSalt, hashOffer, type Offer, offerFromJson } from "@/lib/offer";
import { approveExchange, depositEth, isApproved, readDeposit, readNonce, signOffer } from "@/lib/actions";
import { explainError } from "@/lib/errors";

type EthMode = "none" | "give" | "ask";
type Step = { label: string; state: "todo" | "doing" | "done" };

const DURATIONS = [
  { label: "24 hours", s: 86400 },
  { label: "3 days", s: 3 * 86400 },
  { label: "7 days", s: 7 * 86400 },
  { label: "30 days", s: 30 * 86400 },
];

const idsParam = (v: string | null) => (v ?? "").split(",").filter((x) => /^\d+$/.test(x)).slice(0, MAX_TOKENS_PER_SIDE);

export function Composer() {
  const sp = useSearchParams();
  const router = useRouter();
  const { address, chainId } = useAccount();
  const parentId = sp.get("parent");
  const parent = useOffer(parentId ?? "");
  const parentOffer = parentId && parent.data ? offerFromJson(parent.data.offer.offer) : null;

  const [give, setGive] = useState<string[]>(idsParam(sp.get("give")));
  const [want, setWant] = useState<string[]>(idsParam(sp.get("want")));
  const [ethMode, setEthMode] = useState<EthMode>("none");
  const [ethInput, setEthInput] = useState("");
  const [duration, setDuration] = useState(DURATIONS[2].s);
  const [message, setMessage] = useState("");
  const [addInput, setAddInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [busy, setBusy] = useState(false);

  // Contre-offre : on inverse les roles de l'offre d'origine.
  useEffect(() => {
    if (!parentOffer) return;
    setGive(parentOffer.takerTokenIds.map(String));
    setWant(parentOffer.makerTokenIds.map(String));
    if (parentOffer.makerEth > 0n) { setEthMode("ask"); setEthInput(formatEth(parentOffer.makerEth, 18)); }
    else if (parentOffer.takerEth > 0n) { setEthMode("give"); setEthInput(formatEth(parentOffer.takerEth, 18)); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parent.data?.offer.id]);

  const mine = useTokens({ owner: address, limit: 200 }, !!address && TRADING_ENABLED);
  const wanted = useTokens({ ids: want }, want.length > 0 && TRADING_ENABLED);
  const counterparty: Address | null = useMemo(() => {
    const owners = new Set((wanted.data?.tokens ?? []).map((t) => t.owner).filter(Boolean));
    return owners.size === 1 ? ([...owners][0] as Address) : null;
  }, [wanted.data]);
  const theirs = useTokens({ owner: counterparty ?? undefined, limit: 200 }, !!counterparty);

  const ethAmount = parseEthInput(ethInput);
  const makerEth = ethMode === "give" && ethAmount ? ethAmount : 0n;
  const takerEth = ethMode === "ask" && ethAmount ? ethAmount : 0n;

  const wantedTokens = wanted.data?.tokens ?? [];
  const missingWanted = want.filter((id) => wanted.data && !wantedTokens.some((t) => t.id === id));
  const ownersOfWanted = new Set(wantedTokens.map((t) => t.owner));

  const problems: string[] = [];
  if (give.length === 0) problems.push("Pick at least one NFT to give.");
  if (want.length === 0) problems.push("Pick at least one NFT to receive.");
  if (ownersOfWanted.size > 1) problems.push("The requested NFTs must belong to the same holder.");
  if (address && counterparty && getAddress(counterparty) === getAddress(address)) problems.push("You already own the requested NFTs.");
  if (missingWanted.length) problems.push(`NFT not found: ${missingWanted.map((i) => "#" + i).join(", ")}.`);
  if (ethMode !== "none" && (ethAmount === null || ethAmount === 0n)) problems.push("Enter a valid ETH amount.");
  if (parentOffer && counterparty && counterparty !== parentOffer.maker) problems.push("A counter-offer must target the author of the original offer.");

  function toggle(list: string[], set: (v: string[]) => void, id: string) {
    set(list.includes(id) ? list.filter((x) => x !== id) : list.length >= MAX_TOKENS_PER_SIDE ? list : [...list, id]);
  }

  function addWanted() {
    const id = addInput.replace(/\D/g, "");
    if (id && !want.includes(id) && want.length < MAX_TOKENS_PER_SIDE) setWant([...want, id]);
    setAddInput("");
  }

  async function submit() {
    if (!address || !counterparty || !COLLECTION_ADDRESS) return;
    setError(null);
    setBusy(true);
    const s: Step[] = [
      { label: "Approve the exchange contract for your NFTs", state: "todo" },
      ...(makerEth > 0n ? [{ label: `Deposit the ${formatEth(makerEth)} ETH you are adding`, state: "todo" as const }] : []),
      { label: "Sign the offer (free)", state: "todo" },
      { label: "Publish the offer", state: "todo" },
    ];
    let i = 0;
    const advance = (state: Step["state"]) => {
      s[i] = { ...s[i], state };
      setSteps([...s]);
      if (state === "done") i++;
    };
    setSteps(s);
    try {
      advance("doing");
      if (!(await isApproved(address))) await approveExchange();
      advance("done");

      if (makerEth > 0n) {
        advance("doing");
        const dep = await readDeposit(address);
        if (dep < makerEth) await depositEth(makerEth - dep);
        advance("done");
      }

      advance("doing");
      const offer: Offer = {
        collection: COLLECTION_ADDRESS,
        maker: address,
        taker: counterparty,
        makerTokenIds: give.map(BigInt),
        takerTokenIds: want.map(BigInt),
        makerEth,
        takerEth,
        expiry: BigInt(Math.floor(Date.now() / 1000) + duration),
        nonce: await readNonce(address),
        salt: randomSalt(),
      };
      const signature = await signOffer(offer);
      advance("done");

      advance("doing");
      await post("/api/offers", { offer: offerToJson(offer), signature, parentId, message: message || null });
      advance("done");
      router.push(`/trades/${hashOffer(offer)}`);
    } catch (e) {
      setError(explainError(e));
      s[i] = { ...s[i], state: "todo" };
      setSteps([...s]);
    } finally {
      setBusy(false);
    }
  }

  if (!TRADING_ENABLED) return <Empty title="Trading is not open yet">You can browse the collection in the gallery in the meantime.</Empty>;
  if (!address) {
    return (
      <Empty title="Connect your wallet to build a trade">
        <div className="mt-4 flex justify-center"><WalletButton label="Connect a wallet" /></div>
      </Empty>
    );
  }

  const otherTokens = (theirs.data?.tokens ?? []).filter((t) => !want.includes(t.id));

  return (
    <div>
      <h1 className="font-display text-3xl font-bold tracking-tight sm:text-4xl">{parentOffer ? "Make a counter-offer" : "Build a trade"}</h1>
      <p className="mt-2 max-w-2xl text-mist">
        {parentOffer
          ? `You are replying to ${shortAddress(parentOffer.maker)}. Change anything you like, then sign.`
          : "Pick what you give on the left and what you want on the right. Nothing moves until the other side accepts."}
      </p>

      <div className="mt-8 grid gap-4 lg:grid-cols-[minmax(0,1fr)_17rem_minmax(0,1fr)]">
        {/* Plateau gauche */}
        <Pan title="You give" count={give.length}>
          {mine.isLoading && <GridSkeleton n={6} />}
          {mine.data?.tokens.length === 0 && <p className="text-sm text-mist">You do not own any NFT from this collection.</p>}
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-3">
            {mine.data?.tokens.map((t) => (
              <TokenCard key={t.id} token={t} compact selected={give.includes(t.id)} disabled={give.length >= MAX_TOKENS_PER_SIDE} onToggle={() => toggle(give, setGive, t.id)} />
            ))}
          </div>
        </Pan>

        {/* Colonne d'equilibre */}
        <Balance give={give.length} want={want.length} makerEth={makerEth} takerEth={takerEth}>
          <fieldset>
            <legend className="text-sm font-medium">ETH on top</legend>
            <div className="mt-2 grid grid-cols-3 rounded-full border border-line p-0.5 text-xs" role="radiogroup">
              {([["none", "None"], ["give", "I add"], ["ask", "I ask"]] as const).map(([m, l]) => (
                <button key={m} role="radio" aria-checked={ethMode === m} onClick={() => setEthMode(m)} className={`rounded-full py-1.5 ${ethMode === m ? "bg-ink-3 text-porcelain" : "text-mist"}`}>{l}</button>
              ))}
            </div>
            {ethMode !== "none" && (
              <label className="mt-3 block">
                <span className="sr-only">Amount in ETH</span>
                <div className="flex items-center rounded-xl border border-line bg-ink px-3 focus-within:border-brass">
                  <input inputMode="decimal" value={ethInput} onChange={(e) => setEthInput(e.target.value)} placeholder="0.05" className="w-full bg-transparent py-2 text-lg tabular outline-none focus-visible:outline-none" />
                  <span className="text-sm text-mist">ETH</span>
                </div>
                <span className="mt-1.5 block text-xs text-mist">
                  {ethMode === "give" ? "Deposited into the contract before signing. You can withdraw it any time before the offer is accepted." : "Paid by the other side when they accept."}
                </span>
              </label>
            )}
          </fieldset>

          <label className="block">
            <span className="text-sm font-medium">Valid for</span>
            <select value={duration} onChange={(e) => setDuration(Number(e.target.value))} className="mt-2 w-full rounded-xl border border-line bg-ink px-3 py-2 text-sm">
              {DURATIONS.map((d) => <option key={d.s} value={d.s}>{d.label}</option>)}
            </select>
          </label>

          <label className="block">
            <span className="text-sm font-medium">Message <span className="font-normal text-mist">(optional)</span></span>
            <textarea value={message} onChange={(e) => setMessage(e.target.value.slice(0, 280))} rows={2} className="mt-2 w-full resize-none rounded-xl border border-line bg-ink px-3 py-2 text-sm" placeholder="A note for the other side" />
          </label>

          <div className="border-t border-line pt-3 text-xs leading-relaxed text-mist">
            Flat fee of <span className="text-porcelain tabular">{formatEth(FEE_WEI)} ETH</span>, paid by whoever accepts. No percentage.
          </div>
        </Balance>

        {/* Plateau droit */}
        <Pan title="You get" count={want.length} aside={counterparty ? `from ${shortAddress(counterparty)}` : undefined}>
          <div className="flex gap-2">
            <label className="flex-1">
              <span className="sr-only">Add an NFT by number</span>
              <input inputMode="numeric" value={addInput} onChange={(e) => setAddInput(e.target.value.replace(/\D/g, ""))} onKeyDown={(e) => e.key === "Enter" && addWanted()} placeholder="Number of the NFT you want" className="w-full rounded-full border border-line bg-ink px-4 py-2 text-sm" />
            </label>
            <Button onClick={addWanted} disabled={!addInput}>Add</Button>
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-3">
            {wantedTokens.map((t: Token) => (
              <TokenCard key={t.id} token={t} compact selected onToggle={() => toggle(want, setWant, t.id)} />
            ))}
          </div>
          {counterparty && otherTokens.length > 0 && (
            <details className="mt-4">
              <summary className="cursor-pointer text-sm text-mist hover:text-porcelain">Other NFTs from this holder ({otherTokens.length})</summary>
              <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-3">
                {otherTokens.map((t) => (
                  <TokenCard key={t.id} token={t} compact selected={false} disabled={want.length >= MAX_TOKENS_PER_SIDE} onToggle={() => toggle(want, setWant, t.id)} />
                ))}
              </div>
            </details>
          )}
          {want.length === 0 && <p className="mt-3 text-sm text-mist">Add a number, or open an NFT from the gallery and choose “Propose a trade for this NFT”.</p>}
        </Pan>
      </div>

      <div className="mt-6 flex flex-col items-start gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="space-y-2">
          {problems.length > 0 && !steps && <ul className="text-sm text-mist">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
          {steps && (
            <ol className="space-y-1.5 text-sm" aria-live="polite">
              {steps.map((st, k) => (
                <li key={k} className={st.state === "done" ? "text-verdigris" : st.state === "doing" ? "text-porcelain" : "text-mist"}>
                  {k + 1}. {st.label}{st.state === "done" ? ": done" : st.state === "doing" ? ": waiting for your wallet…" : ""}
                </li>
              ))}
            </ol>
          )}
          {error && <Notice tone="error">{error}</Notice>}
          {chainId !== CHAIN_ID && <Notice tone="warn">Switch your wallet to the right network before signing.</Notice>}
        </div>
        <Button variant="primary" className="px-8 py-3 text-base" onClick={submit} busy={busy} disabled={problems.length > 0 || !counterparty || chainId !== CHAIN_ID}>
          Sign and publish the offer
        </Button>
      </div>
    </div>
  );
}

function Pan({ title, count, aside, children }: { title: string; count: number; aside?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-pan border border-line bg-ink-2/70 p-4" aria-label={title}>
      <header className="mb-3 flex items-baseline justify-between">
        <h2 className="font-display text-lg font-semibold">{title}</h2>
        <span className="text-sm text-mist tabular">{aside ? `${aside}, ` : ""}{count}/{MAX_TOKENS_PER_SIDE}</span>
      </header>
      <div className="max-h-[32rem] overflow-y-auto pr-1">{children}</div>
    </section>
  );
}

/** La colonne de laiton : resume visuel de l'equilibre de l'echange. */
/**
 * give/want et youPay/youGet sont exprimes du point de vue de la personne qui regarde.
 * viewer = "spectator" : libelles neutres (proposes/demandes).
 */
export function Balance({ give, want, makerEth, takerEth, viewer = "maker", children }: { give: number; want: number; makerEth: bigint; takerEth: bigint; viewer?: "maker" | "taker" | "spectator"; children?: React.ReactNode }) {
  const key = `${give}-${want}-${makerEth}-${takerEth}`;
  const youPay = viewer === "maker" ? makerEth : viewer === "taker" ? takerEth : 0n;
  const youGet = viewer === "maker" ? takerEth : viewer === "taker" ? makerEth : 0n;
  const labels = viewer === "spectator" ? ["offered", "requested"] : ["you give", "you get"];
  return (
    <section aria-label="Trade balance" className="relative rounded-pan border border-brass/30 bg-ink p-4">
      <div key={key} className="settle relative mb-4 flex items-center justify-between rounded-xl bg-ink-2 px-4 py-3">
        <div className="text-center">
          <p className="token-number text-3xl">{give}</p>
          <p className="text-xs text-mist">{labels[0]}</p>
        </div>
        <svg viewBox="0 0 24 24" className="size-6 text-brass" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden><path d="M4 9h14l-3-3M20 15H6l3 3" /></svg>
        <div className="text-center">
          <p className="token-number text-3xl">{want}</p>
          <p className="text-xs text-mist">{labels[1]}</p>
        </div>
      </div>
      {(makerEth > 0n || takerEth > 0n) && (
        <p className="relative mb-4 text-center text-sm tabular">
          {youPay > 0n && <span className="text-porcelain">+ {formatEth(youPay)} ETH from you</span>}
          {youGet > 0n && <span className="text-verdigris">+ {formatEth(youGet)} ETH for you</span>}
          {viewer === "spectator" && makerEth > 0n && <span className="text-mist">+ {formatEth(makerEth)} ETH added by the author</span>}
          {viewer === "spectator" && takerEth > 0n && <span className="text-mist">+ {formatEth(takerEth)} ETH requested by the author</span>}
        </p>
      )}
      <div className="relative space-y-4">{children}</div>
    </section>
  );
}
