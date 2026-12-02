"use client";
import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useAccount } from "wagmi";
import { WalletButton } from "@/components/WalletButton";
import { useOffer, useSpecies, post, type SpeciesInfo } from "@/lib/api";
import { TokenCard } from "./TokenCard";
import { Button, Notice, Empty, NftImage } from "./ui";
import { GridSkeleton } from "./Gallery";
import { COLLECTION_ADDRESS, FEE_WEI, TRADING_ENABLED, CHAIN_ID, ethFeeOf } from "@/lib/config";
import { dragonLabel, formatEth, parseEthInput, shortAddress } from "@/lib/format";
import { offerToJson, randomSalt, hashOffer, type Offer, offerFromJson, ZERO_ADDRESS } from "@/lib/offer";
import { approveToken, chainTime, depositEth, isTokenApproved, readDeposit, readNonce, signOffer } from "@/lib/actions";
import { explainError } from "@/lib/errors";

type EthMode = "none" | "give" | "ask";
type Step = { label: string; state: "todo" | "doing" | "done" };

const DURATIONS = [
  { label: "1 hour", s: 3600 },
  { label: "2 hours", s: 2 * 3600 },
  { label: "6 hours", s: 6 * 3600 },
  { label: "12 hours", s: 12 * 3600 },
  { label: "24 hours", s: 86400 },
  { label: "3 days", s: 3 * 86400 },
  { label: "7 days", s: 7 * 86400 },
  { label: "30 days", s: 30 * 86400 },
];

const CUSTOM = -1;
/** Duree personnalisee : en heures entieres, de 1 h a 90 jours (limite du serveur). */
const MAX_HOURS = 90 * 24;

const idParam = (v: string | null) => (v && /^\d+$/.test(v) ? v : null);

/**
 * Composeur d'offre PAR ESPECE (1 contre 1) : je donne UN dragon precis, je demande
 * N'IMPORTE QUEL dragon d'une espece. Tout detenteur de cette espece pourra accepter.
 * Contre-offre : adressee a l'auteur de l'offre d'origine uniquement.
 */
export function Composer() {
  const sp = useSearchParams();
  const router = useRouter();
  const { address, chainId } = useAccount();
  const parentId = sp.get("parent");
  const parent = useOffer(parentId ?? "");
  const parentOffer = parentId && parent.data ? offerFromJson(parent.data.offer.offer) : null;
  const counterTo = parentOffer ? parentOffer.maker : null;

  const [give, setGive] = useState<string | null>(idParam(sp.get("give")));
  const [giveRoot, setGiveRoot] = useState<string | null>(sp.get("giveSpecies"));
  const [wantRoot, setWantRoot] = useState<string | null>(sp.get("species"));
  const [ethMode, setEthMode] = useState<EthMode>("none");
  const [ethInput, setEthInput] = useState("");
  const [durationChoice, setDurationChoice] = useState(7 * 86400);
  const [customHours, setCustomHours] = useState("2");
  const customOk = /^\d+$/.test(customHours) && Number(customHours) >= 1 && Number(customHours) <= MAX_HOURS;
  const duration = durationChoice === CUSTOM ? (customOk ? Number(customHours) * 3600 : 0) : durationChoice;
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [busy, setBusy] = useState(false);

  // Mes dragons, regroupes par espece (lus on-chain).
  const mineCat = useSpecies(address, !!address && TRADING_ENABLED);
  const mySpecies = useMemo(() => (mineCat.data?.species ?? []).filter((s) => (s.mine?.length ?? 0) > 0), [mineCat.data]);
  // Contre-offre : on ne propose que les especes que l'auteur d'origine possede vraiment.
  const catalog = useSpecies(counterTo ?? undefined, TRADING_ENABLED);
  const trait = catalog.data?.trait ?? "species";
  const species = useMemo(() => catalog.data?.species ?? [], [catalog.data]);
  const wanted = species.find((s) => s.root === wantRoot || s.label.toLowerCase() === wantRoot?.toLowerCase()) ?? null;
  const giveGroup = mySpecies.find((s) => s.root === giveRoot) ?? mySpecies.find((s) => s.mine!.some((d) => d.id === give)) ?? null;
  const giveDragon = giveGroup?.mine?.find((d) => d.id === give) ?? null;
  const giveSpecies = giveGroup?.label ?? null;

  // Espece choisie (ou dragon venant de l'URL) : on selectionne un dragon precis de cette espece.
  useEffect(() => {
    if (!giveGroup) return;
    if (giveRoot !== giveGroup.root) setGiveRoot(giveGroup.root);
    if (!giveGroup.mine!.some((d) => d.id === give)) setGive(giveGroup.mine![0].id);
  }, [giveGroup, giveRoot, give]);

  // Lien depuis la galerie avec ?species=Ember : on convertit le nom en racine.
  useEffect(() => {
    if (wanted && wantRoot !== wanted.root) setWantRoot(wanted.root);
  }, [wanted, wantRoot]);

  // Contre-offre : je donne un dragon de l'espece demandee, je demande l'espece du dragon propose.
  useEffect(() => {
    if (!parentOffer || !parent.data || !mineCat.data || !catalog.data) return;
    const myMatch = mySpecies.find((s) => s.root === parentOffer.speciesRoot.toLowerCase());
    if (!give && myMatch) setGiveRoot(myMatch.root);
    const back = species.find((s) => s.label === parent.data!.offer.makerSpecies);
    if (!wantRoot && back) setWantRoot(back.root);
    if (parentOffer.makerEth > 0n) { setEthMode("ask"); setEthInput(formatEth(parentOffer.makerEth, 18)); }
    else if (parentOffer.takerEth > 0n) { setEthMode("give"); setEthInput(formatEth(parentOffer.takerEth, 18)); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parent.data?.offer.id, !!mineCat.data, !!catalog.data]);

  const ethAmount = parseEthInput(ethInput);
  const makerEth = ethMode === "give" && ethAmount ? ethAmount : 0n;
  const takerEth = ethMode === "ask" && ethAmount ? ethAmount : 0n;

  const problems: string[] = [];
  if (!give || !giveDragon) problems.push("Pick the species you give.");
  if (!wanted) problems.push("Pick the species you want.");
  if (wanted && wanted.registered === false) problems.push(`${wanted.label} is not open for trading yet.`);
  if (wanted && counterTo && wanted.owned === false) problems.push(`${shortAddress(counterTo)} does not own any ${wanted.label}.`);
  if (catalog.data && !catalog.data.complete) problems.push("The species list is still loading.");
  if (ethMode !== "none" && (ethAmount === null || ethAmount === 0n)) problems.push("Enter a valid ETH amount.");
  if (durationChoice === CUSTOM && !customOk) problems.push(`Enter a duration between 1 and ${MAX_HOURS} hours.`);

  async function submit() {
    if (!address || !give || !wanted || !COLLECTION_ADDRESS) return;
    setError(null);
    setBusy(true);
    const s: Step[] = [
      { label: "Allow the exchange contract to move this dragon only", state: "todo" },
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
      if (!(await isTokenApproved(address, BigInt(give)))) await approveToken(BigInt(give));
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
        taker: counterTo ?? ZERO_ADDRESS,
        makerTokenId: BigInt(give),
        speciesRoot: wanted.root,
        makerEth,
        takerEth,
        expiry: (await chainTime()) + BigInt(duration),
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

  return (
    <div>
      <h1 className="font-display text-3xl font-bold tracking-tight sm:text-4xl">{parentOffer ? "Make a counter-offer" : "Trade a dragon for a species"}</h1>
      <p className="mt-2 max-w-2xl text-mist">
        {parentOffer
          ? `You are replying to ${shortAddress(parentOffer.maker)}. Only they can accept this counter-offer.`
          : "Give one of your dragons, ask for any dragon of another species. Every holder of that species can accept, and the contract checks the species on-chain."}
      </p>

      <div className="mt-8 grid gap-4 lg:grid-cols-[minmax(0,1fr)_17rem_minmax(0,1fr)]">
        <Pan title="You give" aside={giveDragon ? `${dragonLabel(giveDragon.id, giveDragon.rank)}, ${giveSpecies}` : "one of your species"}>
          {mineCat.isLoading && <GridSkeleton n={4} />}
          {mineCat.data && mySpecies.length === 0 && <p className="text-sm text-mist">You do not own any dragon from this collection.</p>}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-3" role="radiogroup" aria-label="Species you give">
            {mySpecies.map((s) => (
              <SpeciesCard
                key={s.root}
                s={s}
                label={`Give species ${s.label}`}
                selected={giveGroup?.root === s.root}
                note={`you own ×${s.mine!.length}`}
                onSelect={() => setGiveRoot(s.root)}
              />
            ))}
          </div>
          {giveGroup && giveGroup.mine!.length > 1 && (
            <div className="mt-4 border-t border-line pt-3">
              <p className="mb-2 text-sm">Which {giveGroup.label} do you give?</p>
              <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label={`Your ${giveGroup.label} dragons`}>
                {giveGroup.mine!.map((d) => (
                  <TokenCard key={d.id} token={d} compact selected={give === d.id} onToggle={() => setGive(d.id)} />
                ))}
              </div>
            </div>
          )}
        </Pan>

        <Balance giveLabel={giveDragon ? dragonLabel(giveDragon.id, giveDragon.rank) : "?"} getLabel={wanted ? `any ${wanted.label}` : "?"} makerEth={makerEth} takerEth={takerEth}>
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
                  {ethMode === "give" ? "Deposited into the contract before signing. You can withdraw it any time before the offer is accepted." : "Paid by whoever accepts."}
                </span>
              </label>
            )}
          </fieldset>

          <label className="block">
            <span className="text-sm font-medium">Valid for</span>
            <select value={durationChoice} onChange={(e) => setDurationChoice(Number(e.target.value))} className="mt-2 w-full rounded-xl border border-line bg-ink px-3 py-2 text-sm">
              {DURATIONS.map((d) => <option key={d.s} value={d.s}>{d.label}</option>)}
              <option value={CUSTOM}>Custom duration</option>
            </select>
          </label>
          {durationChoice === CUSTOM && (
            <label className="block">
              <span className="sr-only">Duration in hours</span>
              <div className="flex items-center rounded-xl border border-line bg-ink px-3 focus-within:border-brass">
                <input inputMode="numeric" value={customHours} onChange={(e) => setCustomHours(e.target.value.replace(/\D/g, "").slice(0, 4))} className="w-full bg-transparent py-2 text-lg tabular outline-none focus-visible:outline-none" aria-label="Duration in hours" />
                <span className="text-sm text-mist">hours</span>
              </div>
            </label>
          )}

          <label className="block">
            <span className="text-sm font-medium">Message <span className="font-normal text-mist">(optional)</span></span>
            <textarea value={message} onChange={(e) => setMessage(e.target.value.slice(0, 280))} rows={2} className="mt-2 w-full resize-none rounded-xl border border-line bg-ink px-3 py-2 text-sm" placeholder="A note for the other side" />
          </label>

          <div className="border-t border-line pt-3 text-xs leading-relaxed text-mist">
            Flat fee of <span className="text-porcelain tabular">{formatEth(FEE_WEI)} ETH</span>, paid by whoever accepts.
            {(makerEth > 0n || takerEth > 0n) && (
              <>
                {" "}Plus 1% of the ETH on top, kept from the ETH received:{" "}
                <span className="text-porcelain tabular">
                  {takerEth > 0n ? `you receive ${formatEth(takerEth - ethFeeOf(takerEth), 8)} ETH` : `they receive ${formatEth(makerEth - ethFeeOf(makerEth), 8)} ETH`}
                </span>.
              </>
            )}
          </div>
        </Balance>

        <Pan title="You get" aside={wanted ? `any ${wanted.label}` : "one species"}>
          {catalog.isLoading && <GridSkeleton n={8} />}
          {catalog.data && !catalog.data.complete && (
            <p className="mb-3 text-sm text-mist">Reading species from the collection: {catalog.data.indexed} of {catalog.data.total} dragons.</p>
          )}
          {catalog.error && <Notice tone="error">{(catalog.error as Error).message}</Notice>}
          {catalog.data?.complete && species.length === 0 && (
            <p className="text-sm text-mist">No dragon has a “{trait}” trait yet, so no species can be offered.</p>
          )}
          {catalog.data?.complete && species.length > 0 && species.every((s) => s.registered === false) && (
            <Notice tone="warn">The species are not open for trading yet: the administrator must first register the official species list in the contract.</Notice>
          )}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-3" role="radiogroup" aria-label="Species you want">
            {species.map((s) => (
              <SpeciesCard
                key={s.root}
                s={s}
                selected={wanted?.root === s.root}
                disabled={s.registered === false || (!!counterTo && s.owned === false)}
                note={s.registered === false ? "Not open yet" : counterTo && s.owned === false ? "They have none" : s.label === giveSpecies ? `${s.count} dragons, same as yours` : undefined}
                onSelect={() => setWantRoot(wanted?.root === s.root ? null : s.root)}
              />
            ))}
          </div>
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
        <Button variant="primary" className="px-8 py-3 text-base" onClick={submit} busy={busy} disabled={problems.length > 0 || chainId !== CHAIN_ID}>
          Sign and publish the offer
        </Button>
      </div>
    </div>
  );
}

/** Carte d'espece : visuel d'un dragon representatif, nom, nombre de dragons. */
export function SpeciesCard({ s, selected, disabled, note, label, onSelect }: { s: SpeciesInfo; selected: boolean; disabled?: boolean; note?: string; label?: string; onSelect: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-label={label ?? `Species ${s.label}`}
      disabled={disabled && !selected}
      onClick={onSelect}
      className={`relative rounded-2xl border p-2 text-left transition-colors disabled:opacity-40 ${selected ? "border-brass bg-brass/10" : "border-line hover:border-mist"}`}
    >
      <NftImage src={s.image} alt="" fallback={s.label} />
      <p className="mt-1.5 font-display text-base font-semibold leading-tight">{s.label}</p>
      <p className="text-xs text-mist tabular">{note ?? `${s.count} dragons`}</p>
    </button>
  );
}

function Pan({ title, aside, children }: { title: string; aside?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-pan border border-line bg-ink-2/70 p-4" aria-label={title}>
      <header className="mb-3 flex items-baseline justify-between gap-2">
        <h2 className="font-display text-lg font-semibold">{title}</h2>
        {aside && <span className="truncate text-sm text-mist">{aside}</span>}
      </header>
      <div className="max-h-[32rem] overflow-y-auto pr-1">{children}</div>
    </section>
  );
}

/**
 * La colonne de laiton : resume visuel de l'echange (1 dragon contre 1 espece).
 * viewer : point de vue de la personne qui regarde ("spectator" = libelles neutres).
 */
export function Balance({
  giveLabel,
  getLabel,
  makerEth,
  takerEth,
  viewer = "maker",
  children,
}: {
  giveLabel: string;
  getLabel: string;
  makerEth: bigint;
  takerEth: bigint;
  viewer?: "maker" | "taker" | "spectator";
  children?: React.ReactNode;
}) {
  const key = `${giveLabel}-${getLabel}-${makerEth}-${takerEth}`;
  const youPay = viewer === "maker" ? makerEth : viewer === "taker" ? takerEth : 0n;
  // ETH recu : net de la commission de 1 % retenue par le contrat.
  const gross = viewer === "maker" ? takerEth : viewer === "taker" ? makerEth : 0n;
  const youGet = gross - ethFeeOf(gross);
  const labels = viewer === "spectator" ? ["offered", "requested"] : ["you give", "you get"];
  return (
    <section aria-label="Trade balance" className="relative rounded-pan border border-brass/30 bg-ink p-4">
      <div key={key} className="settle relative mb-4 flex items-center justify-between gap-2 rounded-xl bg-ink-2 px-4 py-3">
        <div className="min-w-0 text-center">
          <p className="token-number whitespace-nowrap text-lg xl:text-xl">{giveLabel}</p>
          <p className="text-xs text-mist">{labels[0]}</p>
        </div>
        <svg viewBox="0 0 24 24" className="size-6 shrink-0 text-brass" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden><path d="M4 9h14l-3-3M20 15H6l3 3" /></svg>
        <div className="min-w-0 text-center">
          <p className="break-words font-display text-base font-semibold leading-tight text-brass xl:text-lg">{getLabel}</p>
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
