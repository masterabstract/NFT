"use client";
import { TRADING_ENABLED as __TRADING, ethFeeOf } from "@/lib/config";
import { Empty as __Empty } from "@/components/ui";
import Link from "next/link";
import { use, useState } from "react";
import { useAccount, useBalance } from "wagmi";
import { useQueryClient } from "@tanstack/react-query";
import { useEligible, useOffer, useTokens, post, type EligibleToken } from "@/lib/api";
import { offerFromJson, STATUS_LABEL, ZERO_ADDRESS, declineMessage, type Offer } from "@/lib/offer";
import { approveToken, cancelOffer, executeOffer, isTokenApproved, sign } from "@/lib/actions";
import { explainError } from "@/lib/errors";
import { dragonLabel, formatDate, formatEth, shortAddress, timeLeft, txUrl } from "@/lib/format";
import { CHAIN_ID, FEE_WEI } from "@/lib/config";
import { Button, Notice, StatusPill } from "@/components/ui";
import { TokenCard, TokenThumb } from "@/components/TokenCard";
import { Balance } from "@/components/Composer";
import { OfferRow } from "@/components/OfferRow";
import type { Hex } from "viem";

function OfferPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { address, chainId } = useAccount();
  const qc = useQueryClient();
  const { data, isLoading, error, refetch } = useOffer(id);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  const [pick, setPick] = useState<string | null>(null);

  const stored = data?.offer;
  const offer: Offer | null = stored ? offerFromJson(stored.offer) : null;
  const ids = offer ? [offer.makerTokenId.toString(), ...(stored?.filledTokenId ? [stored.filledTokenId] : [])] : [];
  const tokens = useTokens({ ids }, ids.length > 0);
  const notMaker = !!address && !!offer && address !== offer.maker;
  // Mes dragons de l'espece demandee (avec la preuve a donner au contrat).
  const eligible = useEligible(offer?.speciesRoot, address, notMaker && stored?.status === "active");
  const balance = useBalance({ address });
  const tokenById = new Map((tokens.data?.tokens ?? []).map((t) => [t.id, t]));
  const label = (id: string | bigint) => dragonLabel(id, tokenById.get(String(id))?.rank ?? data?.ranks?.[String(id)]);

  if (isLoading) return <p className="text-mist">Loading…</p>;
  if (error || !stored || !offer) return <Notice tone="error">{(error as Error)?.message ?? "Offer not found"}</Notice>;

  const me = address;
  const iAmMaker = me === offer.maker;
  const mySpecies: EligibleToken[] = eligible.data?.tokens ?? [];
  const allowedTaker = offer.taker === ZERO_ADDRESS || offer.taker === me;
  const iAmTaker = !!me && !iAmMaker && allowedTaker && mySpecies.length > 0;
  const chosen = mySpecies.find((t) => t.id === pick) ?? mySpecies[0];
  const speciesLabel = stored.speciesLabel ?? "species";
  const active = stored.status === "active";
  const total = offer.takerEth + FEE_WEI;
  const wrongChain = chainId !== CHAIN_ID;

  async function run(label: string, fn: () => Promise<string | void>) {
    setBusy(label);
    setMsg(null);
    try {
      const text = await fn();
      if (text) setMsg({ tone: "success", text });
      await post(`/api/offers/${id}/sync`, {}).catch(() => null);
      await refetch();
      qc.invalidateQueries({ queryKey: ["tokens"] });
      qc.invalidateQueries({ queryKey: ["offers"] });
    } catch (e) {
      setMsg({ tone: "error", text: explainError(e) });
    } finally {
      setBusy(null);
    }
  }

  const accept = () =>
    run("accept", async () => {
      if (!me) return;
      if (!chosen) return;
      if (!(await isTokenApproved(me, BigInt(chosen.id)))) await approveToken(BigInt(chosen.id));
      await executeOffer(offer, stored.signature as Hex, BigInt(chosen.id), chosen.proof, me);
      return `Trade completed: you gave ${dragonLabel(chosen.id, chosen.rank)} and received ${label(offer.makerTokenId)}.`;
    });

  const decline = () =>
    run("decline", async () => {
      if (!me) return;
      const ts = Math.floor(Date.now() / 1000);
      const signature = await sign(declineMessage(stored.id, ts));
      await post(`/api/offers/${id}/decline`, { signer: me, timestamp: ts, signature });
      return "Offer declined. Its author will see it in their trades.";
    });

  const cancel = () =>
    run("cancel", async () => {
      if (!me) return;
      await cancelOffer(offer, me);
      return "Offer cancelled on-chain: it can never be executed again.";
    });

  const counterHref = `/propose?parent=${stored.id}`;

  return (
    <div>
      <Link href="/trades" className="text-sm text-mist hover:text-porcelain">Back to my trades</Link>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <h1 className="font-display text-3xl font-bold tracking-tight">Offer from {iAmMaker ? "you" : shortAddress(offer.maker)}</h1>
        <StatusPill status={stored.status} label={STATUS_LABEL[stored.status]} />
      </div>
      <p className="mt-1 text-sm text-mist">
        Created {formatDate(stored.createdAt)}
        {active && `, expires in ${timeLeft(offer.expiry)}`}
        {offer.taker !== ZERO_ADDRESS ? `, sent to ${offer.taker === me ? "you" : shortAddress(offer.taker)} only` : `, open to every ${speciesLabel} holder`}
      </p>
      {stored.message && <blockquote className="mt-4 max-w-xl border-l-2 border-brass/50 pl-4 text-porcelain/90">{stored.message}</blockquote>}

      <div className="mt-8 grid gap-4 lg:grid-cols-[minmax(0,1fr)_17rem_minmax(0,1fr)]">
        {iAmTaker ? (
          <PickSide label={speciesLabel} tokens={mySpecies} chosen={chosen?.id ?? null} onPick={setPick} />
        ) : (
          <Side title={iAmMaker ? "You give" : `${shortAddress(offer.maker)} offers`} ids={[offer.makerTokenId]} tokens={tokenById} note={stored.makerSpecies ?? undefined} />
        )}
        <Balance
          viewer={iAmMaker ? "maker" : iAmTaker ? "taker" : "spectator"}
          giveLabel={iAmTaker ? (chosen ? dragonLabel(chosen.id, chosen.rank) : "?") : label(offer.makerTokenId)}
          getLabel={iAmTaker ? label(offer.makerTokenId) : `any ${speciesLabel}`}
          makerEth={offer.makerEth}
          takerEth={offer.takerEth}
        >
          <dl className="space-y-1.5 text-sm">
            {offer.takerEth > 0n && <Row k="ETH requested" v={`${formatEth(offer.takerEth)} ETH`} />}
            {offer.makerEth > 0n && <Row k="ETH added" v={`${formatEth(offer.makerEth)} ETH`} />}
            {(offer.takerEth > 0n || offer.makerEth > 0n) && (
              <Row k="1% fee on the ETH" v={`${formatEth(ethFeeOf(offer.takerEth + offer.makerEth), 8)} ETH, kept from the ETH received`} />
            )}
            <Row k="Flat fee" v={`${formatEth(FEE_WEI)} ETH`} />
            {iAmTaker && <Row k="You will pay" v={`${formatEth(total)} ETH + gas`} strong />}
            {iAmTaker && offer.makerEth > 0n && <Row k="You will receive" v={`${formatEth(offer.makerEth - ethFeeOf(offer.makerEth), 8)} ETH`} strong />}
            {iAmMaker && offer.takerEth > 0n && <Row k="You will receive" v={`${formatEth(offer.takerEth - ethFeeOf(offer.takerEth), 8)} ETH`} strong />}
          </dl>
        </Balance>
        {iAmTaker ? (
          <Side title="You get" ids={[offer.makerTokenId]} tokens={tokenById} note={stored.makerSpecies ?? undefined} />
        ) : (
          <SpeciesSide title={iAmMaker ? "You get" : "In exchange for"} label={speciesLabel} filled={stored.filledTokenId} tokens={tokenById} />
        )}
      </div>

      <div className="mt-6 space-y-3">
        {active && data.issues.length > 0 && (
          <Notice tone="warn">
            This offer cannot be executed right now: {data.issues.join("; ")}.
          </Notice>
        )}
        {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
        {stored.txHash && (
          <p className="text-sm text-mist">
            Transaction {shortAddress(stored.txHash)}:{" "}
            <Link className="underline underline-offset-2" href={`/history/tx/${stored.txHash}`}>verify on the blockchain</Link>
            {txUrl(stored.txHash) && <>{", "}<a className="underline underline-offset-2" href={txUrl(stored.txHash)!} target="_blank" rel="noreferrer">Etherscan</a></>}
          </p>
        )}

        {active && iAmTaker && (
          <div className="flex flex-wrap gap-3">
            <Button variant="primary" onClick={accept} busy={busy === "accept"} disabled={!!busy || wrongChain || data.issues.length > 0 || (balance.data ? balance.data.value < total : false)}>
              Accept the trade ({formatEth(total)} ETH)
            </Button>
            <Link href={counterHref} className="rounded-full border border-line px-5 py-2.5 text-[15px] hover:border-mist">Make a counter-offer</Link>
            {offer.taker === me && <Button variant="danger" onClick={decline} busy={busy === "decline"} disabled={!!busy}>Decline</Button>}
          </div>
        )}
        {active && iAmTaker && balance.data && balance.data.value < total && <p className="text-sm text-rust">Not enough ETH to accept.</p>}
        {active && iAmTaker && <p className="text-xs text-mist">Your wallet will first ask you to allow the exchange contract to move the dragon you give, and only that one. The contract checks on-chain that the dragon you give is a {speciesLabel}.</p>}
        {active && notMaker && allowedTaker && eligible.data && mySpecies.length === 0 && (
          <p className="text-sm text-mist">You need a {speciesLabel} to accept this offer. You do not own one with this wallet.</p>
        )}
        {active && notMaker && !allowedTaker && <p className="text-sm text-mist">This counter-offer is reserved for {shortAddress(offer.taker)}.</p>}

        {iAmMaker && (active || stored.status === "declined" || stored.status === "countered") && (
          <div>
            <Button variant="danger" onClick={cancel} busy={busy === "cancel"} disabled={!!busy || wrongChain}>Cancel the offer on-chain</Button>
            <p className="mt-2 max-w-xl text-xs text-mist">
              A declined or countered offer is still technically signed. Cancelling it on-chain (a small transaction) guarantees it can never be executed.
            </p>
          </div>
        )}
        {!me && active && <p className="text-sm text-mist">Connect your wallet to respond to this offer.</p>}
      </div>

      {(data.thread.length > 0 || data.counters.length > 0) && (
        <section className="mt-12">
          <h2 className="font-display text-xl font-semibold">Negotiation thread</h2>
          {data.thread.length > 0 && (
            <>
              <p className="mt-3 text-sm text-mist">This offer replies to:</p>
              <div className="mt-2 space-y-2">{data.thread.map((o) => <OfferRow key={o.id} stored={o} me={me} ranks={data.ranks} />)}</div>
            </>
          )}
          {data.counters.length > 0 && (
            <>
              <p className="mt-4 text-sm text-mist">Replies to this offer:</p>
              <div className="mt-2 space-y-2">{data.counters.map((o) => <OfferRow key={o.id} stored={o} me={me} ranks={data.ranks} />)}</div>
            </>
          )}
        </section>
      )}
    </div>
  );
}

function Row({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-mist">{k}</dt>
      <dd className={`tabular ${strong ? "font-semibold text-brass" : ""}`}>{v}</dd>
    </div>
  );
}

type ThumbMap = Map<string, { id: string; image: string | null; name: string; rank?: number | null }>;

/** Cote "espece" : n'importe quel dragon de l'espece ; une fois l'echange fait, le dragon recu. */
function SpeciesSide({ title, label, filled, tokens }: { title: string; label: string; filled: string | null; tokens: ThumbMap }) {
  const t = filled ? tokens.get(filled) ?? { id: filled, image: null, name: `Token ${filled}` } : null;
  return (
    <section className="rounded-pan border border-line bg-ink-2/70 p-4" aria-label={title}>
      <h2 className="mb-3 font-display text-lg font-semibold">{title}</h2>
      <p className="font-display text-3xl font-bold text-brass">Any {label}</p>
      <p className="mt-1 text-sm text-mist">Any holder of a {label} can accept with the dragon of their choice.</p>
      {t && (
        <div className="mt-4">
          <p className="mb-2 text-sm text-mist">Dragon received:</p>
          <Link href={`/nft/${t.id}`}><TokenThumb token={t} /></Link>
        </div>
      )}
    </section>
  );
}

/** Pour la personne qui accepte : choix du dragon de l'espece qu'elle donne. */
function PickSide({ label, tokens, chosen, onPick }: { label: string; tokens: EligibleToken[]; chosen: string | null; onPick: (id: string) => void }) {
  return (
    <section className="rounded-pan border border-line bg-ink-2/70 p-4" aria-label="You give">
      <h2 className="mb-1 font-display text-lg font-semibold">You give</h2>
      <p className="mb-3 text-sm text-mist">Choose which of your {label} dragons you hand over.</p>
      <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label={`Your ${label} dragons`}>
        {tokens.map((t) => (
          <TokenCard key={t.id} token={{ ...t, owner: null, attributes: [] }} compact selected={chosen === t.id} onToggle={() => onPick(t.id)} />
        ))}
      </div>
    </section>
  );
}

function Side({ title, ids, tokens, note }: { title: string; ids: bigint[]; tokens: ThumbMap; note?: string }) {
  return (
    <section className="rounded-pan border border-line bg-ink-2/70 p-4" aria-label={title}>
      <h2 className="mb-3 font-display text-lg font-semibold">{title}{note && <span className="ml-2 text-sm font-normal text-mist">{note}</span>}</h2>
      <div className="flex flex-wrap gap-3">
        {ids.map((i) => {
          const t = tokens.get(i.toString()) ?? { id: i.toString(), image: null, name: `Token ${i}` };
          return (
            <Link key={t.id} href={`/nft/${t.id}`}>
              <TokenThumb token={t} />
            </Link>
          );
        })}
      </div>
    </section>
  );
}

/** Lecture seule (Mainnet) ou echanges non configures : page fermee. */
export default function Page(props: { params: Promise<{ id: string }> }) {
  if (!__TRADING) return <__Empty title="Trading is not open yet">You can browse the collection in the gallery in the meantime.</__Empty>;
  return <OfferPage {...props} />;
}
