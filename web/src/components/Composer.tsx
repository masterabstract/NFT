"use client";
import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useAccount } from "wagmi";
import { WalletButton } from "@/components/WalletButton";
import { useOffer, useOfferEligible, useSpecies, useTraits, post, previewWants, type SpeciesInfo, type TraitInfo } from "@/lib/api";
import { TokenCard } from "./TokenCard";
import { Button, Notice, Empty, NftImage } from "./ui";
import { GridSkeleton } from "./Gallery";
import { COLLECTION_ADDRESS, FEE_WEI, TRADING_ENABLED, CHAIN_ID, ethFeeOf } from "@/lib/config";
import { formatEth, parseEthInput, shortAddress } from "@/lib/format";
import { offerToJson, randomSalt, hashOffer, type Offer, type WantSpec, offerFromJson, ZERO_ADDRESS, MAX_PER_SIDE, tokensLabel, wantLabel, wantsLabel } from "@/lib/offer";
import { approveToken, chainTime, depositEth, readDeposit, readNonce, signOffer, tokensNeedingApproval } from "@/lib/actions";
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
const ANY = "";

/**
 * Composeur d'offre : je donne de 0 a 10 dragons precis (+ ETH eventuel) et je demande de 0 a 10
 * dragons, chacun decrit soit par son numero, soit par des traits (Species, Origin, Outfit Color,
 * Tier, combinables ; aucun trait = n'importe quel dragon). Le contrat verifie chaque dragon recu
 * contre la liste signee. Contre-offre : adressee a l'auteur de l'offre d'origine uniquement.
 */
export function Composer() {
  const sp = useSearchParams();
  const router = useRouter();
  const { address, chainId } = useAccount();
  const parentId = sp.get("parent");
  const parent = useOffer(parentId ?? "");
  const parentOffer = parentId && parent.data ? offerFromJson(parent.data.offer.offer) : null;
  const counterTo = parentOffer ? parentOffer.maker : null;

  const [give, setGive] = useState<string[]>(() => (idParam(sp.get("give")) ? [sp.get("give")!] : []));
  const [wants, setWants] = useState<WantSpec[]>(() => (idParam(sp.get("want")) ? [{ kind: "token", tokenId: sp.get("want")! }] : []));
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
  const [openGroup, setOpenGroup] = useState<string | null>(sp.get("giveSpecies"));

  // Mes dragons, regroupes par espece (lus on-chain).
  const mineCat = useSpecies(address, !!address && TRADING_ENABLED);
  const groups = useMemo(() => {
    const list = (mineCat.data?.species ?? [])
      .filter((s) => (s.mine?.length ?? 0) > 0)
      .map((s) => ({ key: s.root as string, label: s.label, image: s.image, dragons: s.mine! }));
    if (mineCat.data?.unsorted?.length) list.push({ key: "other", label: "Other", image: null, dragons: mineCat.data.unsorted });
    return list;
  }, [mineCat.data]);
  const myIds = useMemo(() => new Set(groups.flatMap((g) => g.dragons.map((d) => d.id))), [groups]);
  const traits = useTraits(TRADING_ENABLED);

  // Lien depuis la galerie : ?species=Acid -> un dragon de cette espece demande.
  const speciesParam = sp.get("species");
  useEffect(() => {
    if (!speciesParam || !traits.data?.complete || wants.length) return;
    const t = traits.data.traits.find((x) => x.name.toLowerCase() === "species");
    const v = t?.values.find((x) => x.value.toLowerCase() === speciesParam.toLowerCase());
    if (v) setWants([{ kind: "traits", traits: { [t!.name]: v.value } }]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [speciesParam, traits.data?.complete]);

  // Contre-offre : je demande les dragons proposes, je donne de quoi remplir sa demande, ETH inverse.
  const parentEligible = useOfferEligible(parentId ?? undefined, address, !!parentOffer);
  useEffect(() => {
    if (!parentOffer) return;
    setWants(parentOffer.makerTokenIds.map((id) => ({ kind: "token", tokenId: id.toString() })));
    if (parentOffer.makerEth > 0n) { setEthMode("ask"); setEthInput(formatEth(parentOffer.makerEth, 18)); }
    else if (parentOffer.takerEth > 0n) { setEthMode("give"); setEthInput(formatEth(parentOffer.takerEth, 18)); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parent.data?.offer.id]);
  useEffect(() => {
    if (parentEligible.data?.suggestion && !give.length) setGive(parentEligible.data.suggestion);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parentEligible.data]);

  const ethAmount = parseEthInput(ethInput);
  const makerEth = ethMode === "give" && ethAmount ? ethAmount : 0n;
  const takerEth = ethMode === "ask" && ethAmount ? ethAmount : 0n;
  const giveMine = give.filter((id) => myIds.has(id));

  const problems: string[] = [];
  if (mineCat.data && give.some((id) => !myIds.has(id))) problems.push("Some selected dragons are no longer in your wallet.");
  if (give.length + wants.length === 0) problems.push("Add at least one dragon, on either side.");
  if (give.length > MAX_PER_SIDE || wants.length > MAX_PER_SIDE) problems.push(`At most ${MAX_PER_SIDE} dragons on each side.`);
  if (wants.some((w) => w.kind === "token" && give.includes(w.tokenId))) problems.push("You cannot ask for a dragon you are giving.");
  if (ethMode !== "none" && (ethAmount === null || ethAmount === 0n)) problems.push("Enter a valid ETH amount.");
  if (durationChoice === CUSTOM && !customOk) problems.push(`Enter a duration between 1 and ${MAX_HOURS} hours.`);
  const giveaway = give.length > 0 && wants.length === 0 && takerEth === 0n;

  function toggleGive(id: string) {
    setGive((g) => (g.includes(id) ? g.filter((x) => x !== id) : g.length >= MAX_PER_SIDE ? g : [...g, id]));
  }

  async function submit() {
    if (!address || !COLLECTION_ADDRESS) return;
    setError(null);
    setBusy(true);
    const ids = giveMine.map(BigInt);
    const s: Step[] = [
      ...(ids.length ? [{ label: ids.length > 1 ? `Allow the exchange contract to move these ${ids.length} dragons only (one confirmation each)` : "Allow the exchange contract to move this dragon only", state: "todo" as const }] : []),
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
      if (ids.length) {
        advance("doing");
        for (const id of await tokensNeedingApproval(address, ids)) await approveToken(id);
        advance("done");
      }

      if (makerEth > 0n) {
        advance("doing");
        const dep = await readDeposit(address);
        if (dep < makerEth) await depositEth(makerEth - dep);
        advance("done");
      }

      advance("doing");
      // Liste exacte des dragons acceptes pour chaque demande : le serveur la recalcule et refuse tout ecart.
      const preview = wants.length ? (await previewWants(wants)).wants : [];
      const offer: Offer = {
        collection: COLLECTION_ADDRESS,
        maker: address,
        taker: counterTo ?? ZERO_ADDRESS,
        makerTokenIds: ids,
        wantRoots: preview.map((p) => p.root),
        makerEth,
        takerEth,
        expiry: (await chainTime()) + BigInt(duration),
        nonce: await readNonce(address),
        salt: randomSalt(),
      };
      const signature = await signOffer(offer);
      advance("done");

      advance("doing");
      await post("/api/offers", { offer: offerToJson(offer), wants, signature, parentId, message: message || null });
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
      <h1 className="font-display text-3xl font-bold tracking-tight sm:text-4xl">{parentOffer ? "Make a counter-offer" : "Build a trade"}</h1>
      <p className="mt-2 max-w-2xl text-mist">
        {parentOffer
          ? `You are replying to ${shortAddress(parentOffer.maker)}. Only they can accept this counter-offer.`
          : "Give up to 10 of your dragons and ask for up to 10 in return: a precise dragon, or any dragon with the traits you choose. ETH can be added on either side. The contract checks every dragon on-chain."}
      </p>

      <div className="mt-8 grid gap-4 lg:grid-cols-[minmax(0,1fr)_17rem_minmax(0,1fr)]">
        <Pan title="You give" aside={give.length ? `${give.length} dragon${give.length > 1 ? "s" : ""}` : "nothing yet"}>
          {mineCat.isLoading && <GridSkeleton n={4} />}
          {mineCat.data && groups.length === 0 && <p className="text-sm text-mist">You do not own any dragon from this collection. You can still offer ETH.</p>}
          {give.length > 0 && (
            <div className="mb-3 flex flex-wrap gap-1.5" aria-label="Selected dragons">
              {give.map((id) => (
                <button key={id} onClick={() => toggleGive(id)} className="rounded-full border border-brass/60 bg-brass/10 px-2.5 py-0.5 text-sm tabular hover:border-rust" aria-label={`Remove dragon ${id}`}>
                  #{id} <span aria-hidden className="text-mist">×</span>
                </button>
              ))}
            </div>
          )}
          <div className="space-y-2">
            {groups.map((g) => {
              const picked = g.dragons.filter((d) => give.includes(d.id)).length;
              const open = openGroup === g.key;
              return (
                <div key={g.key} className="rounded-xl border border-line">
                  <button type="button" aria-expanded={open} onClick={() => setOpenGroup(open ? null : g.key)} className="flex w-full items-center gap-3 px-3 py-2 text-left">
                    <span className="size-9 shrink-0 overflow-hidden rounded-lg"><NftImage src={g.image} alt="" fallback={g.label} /></span>
                    <span className="flex-1 font-display font-semibold">{g.label}</span>
                    <span className="text-xs text-mist tabular">{picked ? `${picked} of ${g.dragons.length} picked` : `×${g.dragons.length}`}</span>
                  </button>
                  {open && (
                    <div className="grid grid-cols-3 gap-2 border-t border-line p-2" role="group" aria-label={`Your ${g.label} dragons`}>
                      {g.dragons.map((d) => (
                        <TokenCard key={d.id} token={d} compact selected={give.includes(d.id)} disabled={!give.includes(d.id) && give.length >= MAX_PER_SIDE} onToggle={() => toggleGive(d.id)} />
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </Pan>

        <Balance giveLabel={tokensLabel(give)} getLabel={wantsLabel(wants)} makerEth={makerEth} takerEth={takerEth}>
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

        <Pan title="You get" aside={wants.length ? `${wants.length} dragon${wants.length > 1 ? "s" : ""}` : "nothing yet"}>
          {wants.length > 0 && (
            <ul className="mb-4 space-y-1.5" aria-label="Requested dragons">
              {wants.map((w, k) => (
                <li key={k} className="flex items-center justify-between gap-2 rounded-xl border border-line px-3 py-2 text-sm">
                  <span className={w.kind === "token" ? "token-number" : "font-display font-semibold text-brass"}>{wantLabel(w)}</span>
                  <button onClick={() => setWants(wants.filter((_, x) => x !== k))} className="text-mist hover:text-rust" aria-label={`Remove ${wantLabel(w)}`}>Remove</button>
                </li>
              ))}
            </ul>
          )}
          {wants.length < MAX_PER_SIDE && (
            <WantBuilder
              traits={traits.data?.traits ?? []}
              loading={traits.isLoading || (!!traits.data && !traits.data.complete)}
              progress={traits.data ? `${traits.data.indexed} of ${traits.data.total} dragons` : undefined}
              room={MAX_PER_SIDE - wants.length}
              onAdd={(list) => setWants([...wants, ...list])}
            />
          )}
          {counterTo && <p className="mt-3 text-xs text-mist">{shortAddress(counterTo)} must own the dragons you ask for, otherwise the offer is refused.</p>}
        </Pan>
      </div>

      <div className="mt-6 flex flex-col items-start gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="space-y-2">
          {problems.length > 0 && !steps && <ul className="text-sm text-mist">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
          {giveaway && !steps && <Notice tone="warn">You ask for nothing in return: whoever accepts gets your dragons for free (plus the flat fee).</Notice>}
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

/**
 * Ajout d'un dragon demande : par traits (chaque trait sur "Any" ou une valeur, combinables) avec
 * une quantite, ou un dragon precis par son numero. Affiche combien de dragons correspondent.
 */
function WantBuilder({ traits, loading, progress, room, onAdd }: { traits: TraitInfo[]; loading: boolean; progress?: string; room: number; onAdd: (w: WantSpec[]) => void }) {
  const [mode, setMode] = useState<"traits" | "token">("traits");
  const [pick, setPick] = useState<Record<string, string>>({});
  const [qty, setQty] = useState(1);
  const [tokenInput, setTokenInput] = useState("");
  const [match, setMatch] = useState<{ count: number; error?: string } | null>(null);

  const chosen = Object.fromEntries(Object.entries(pick).filter(([, v]) => v !== ANY));
  const spec: WantSpec | null =
    mode === "token" ? (/^\d{1,7}$/.test(tokenInput) ? { kind: "token", tokenId: String(Number(tokenInput)) } : null) : { kind: "traits", traits: chosen };
  const key = JSON.stringify(spec);

  useEffect(() => {
    setMatch(null);
    if (!spec || loading) return;
    const t = setTimeout(() => {
      previewWants([spec])
        .then((r) => setMatch({ count: r.wants[0].count }))
        .catch((e) => setMatch({ count: 0, error: (e as Error).message }));
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, loading]);

  const n = mode === "token" ? 1 : Math.min(qty, room);
  const ok = !!spec && !!match && !match.error && match.count > 0;

  return (
    <div className="rounded-xl border border-dashed border-line p-3">
      <div className="grid grid-cols-2 rounded-full border border-line p-0.5 text-xs" role="radiogroup" aria-label="How to describe the dragon you want">
        {([["traits", "By traits"], ["token", "A precise dragon"]] as const).map(([m, l]) => (
          <button key={m} role="radio" aria-checked={mode === m} onClick={() => setMode(m)} className={`rounded-full py-1.5 ${mode === m ? "bg-ink-3 text-porcelain" : "text-mist"}`}>{l}</button>
        ))}
      </div>

      {mode === "traits" && (
        <div className="mt-3 space-y-2">
          {loading && <p className="text-xs text-mist">Reading traits from the collection{progress ? `: ${progress}` : ""}.</p>}
          {traits.map((t) => (
            <label key={t.name} className="flex items-center justify-between gap-3 text-sm">
              <span className="text-mist">{t.name}</span>
              <select value={pick[t.name] ?? ANY} onChange={(e) => setPick({ ...pick, [t.name]: e.target.value })} className="w-44 rounded-lg border border-line bg-ink px-2 py-1.5 text-sm" aria-label={t.name}>
                <option value={ANY}>Any</option>
                {t.values.map((v) => <option key={v.value} value={v.value}>{v.value} ({v.count})</option>)}
              </select>
            </label>
          ))}
          <label className="flex items-center justify-between gap-3 text-sm">
            <span className="text-mist">How many</span>
            <input type="number" min={1} max={room} value={qty} onChange={(e) => setQty(Math.max(1, Math.min(room, Number(e.target.value) || 1)))} className="w-20 rounded-lg border border-line bg-ink px-2 py-1.5 text-right tabular" aria-label="How many dragons" />
          </label>
        </div>
      )}

      {mode === "token" && (
        <label className="mt-3 flex items-center rounded-xl border border-line bg-ink px-3 focus-within:border-brass">
          <span className="text-mist">#</span>
          <input inputMode="numeric" value={tokenInput} onChange={(e) => setTokenInput(e.target.value.replace(/\D/g, "").slice(0, 7))} placeholder="137" className="w-full bg-transparent px-1 py-2 text-lg tabular outline-none focus-visible:outline-none" aria-label="Dragon number" />
        </label>
      )}

      <p className="mt-3 min-h-5 text-xs" aria-live="polite">
        {match?.error ? <span className="text-rust">{match.error}</span>
          : match ? <span className="text-mist">{mode === "token" ? "This dragon exists." : `${match.count} dragon${match.count > 1 ? "s" : ""} match${match.count > 1 ? "" : "es"}${n > 1 ? `, the other side gives ${n} different ones` : ""}.`}</span>
          : spec && !loading ? <span className="text-mist">Checking…</span> : null}
      </p>
      <Button className="mt-2 w-full" disabled={!ok} onClick={() => { if (spec) onAdd(Array.from({ length: n }, () => spec)); setTokenInput(""); }}>
        {mode === "token" ? "Ask for this dragon" : n > 1 ? `Ask for ${n} of these` : "Ask for one of these"}
      </Button>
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
 * La colonne de laiton : resume visuel de l'echange.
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
