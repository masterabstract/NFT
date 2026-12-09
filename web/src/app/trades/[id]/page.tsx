"use client";
import { TRADING_ENABLED as __TRADING, ethFeeOf } from "@/lib/config";
import { Empty as __Empty } from "@/components/ui";
import Link from "next/link";
import { use, useState } from "react";
import { useAccount, useBalance } from "wagmi";
import { useQueryClient } from "@tanstack/react-query";
import { useOfferEligible, useOffer, useTokens, post, type EligibleToken } from "@/lib/api";
import { offerFromJson, STATUS_LABEL, ZERO_ADDRESS, declineMessage, tokensLabel, wantLabel, wantsLabel, type Offer, type StoredWant } from "@/lib/offer";
import { approveToken, cancelOffer, executeOffer, sign, tokensNeedingApproval } from "@/lib/actions";
import { explainError } from "@/lib/errors";
import { formatDate, formatEth, shortAddress, timeLeft, txUrl } from "@/lib/format";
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
  const [picks, setPicks] = useState<(string | null)[] | null>(null);

  const stored = data?.offer;
  const offer: Offer | null = stored ? offerFromJson(stored.offer) : null;
  const ids = offer ? [...offer.makerTokenIds.map(String), ...(stored?.filledTokenIds ?? [])] : [];
  const tokens = useTokens({ ids }, ids.length > 0);
  const notMaker = !!address && !!offer && address !== offer.maker;
  // Pour chaque dragon demande : mes dragons qui conviennent (avec la preuve a donner au contrat).
  const eligible = useOfferEligible(stored?.id, address, notMaker && stored?.status === "active" && (stored?.wants.length ?? 0) > 0);
  const balance = useBalance({ address });
  const tokenById = new Map((tokens.data?.tokens ?? []).map((t) => [t.id, t]));

  if (isLoading) return <p className="text-mist">Loading…</p>;
  if (error || !stored || !offer) return <Notice tone="error">{(error as Error)?.message ?? "Offer not found"}</Notice>;

  const me = address;
  const iAmMaker = me === offer.maker;
  const wants = stored.wants ?? [];
  const slots: EligibleToken[][] = eligible.data?.slots ?? wants.map(() => []);
  const allowedTaker = offer.taker === ZERO_ADDRESS || offer.taker === me;
  const canFill = wants.length === 0 || !!eligible.data?.suggestion;
  const iAmTaker = !!me && !iAmMaker && allowedTaker && (wants.length === 0 || !!eligible.data) && canFill;
  const chosen = picks ?? eligible.data?.suggestion ?? wants.map(() => null);
  const chosenOk = chosen.every((c) => !!c) && new Set(chosen).size === chosen.length;
  const active = stored.status === "active";
  const total = offer.takerEth + FEE_WEI;
  const wrongChain = chainId !== CHAIN_ID;
  const giveSummary = tokensLabel(offer.makerTokenIds);
  const wantSummary = wantsLabel(wants);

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
      qc.invalidateQueries({ queryKey: ["eligible"] });
    } catch (e) {
      setMsg({ tone: "error", text: explainError(e) });
    } finally {
      setBusy(null);
    }
  }

  const accept = () =>
    run("accept", async () => {
      if (!me || !chosenOk) return;
      const mine = chosen.map((c) => BigInt(c!));
      const proofs = chosen.map((c, k) => slots[k].find((t) => t.id === c)!.proof);
      for (const t of await tokensNeedingApproval(me, mine)) await approveToken(t);
      await executeOffer(offer, stored.signature as Hex, mine, proofs, me);
      return `Trade completed: you gave ${tokensLabel(mine)} and received ${giveSummary}.`;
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
        {offer.taker !== ZERO_ADDRESS ? `, sent to ${offer.taker === me ? "you" : shortAddress(offer.taker)} only` : ", open to everyone who owns the requested dragons"}
      </p>
      {stored.message && <blockquote className="mt-4 max-w-xl border-l-2 border-brass/50 pl-4 text-porcelain/90">{stored.message}</blockquote>}

      <div className="mt-8 grid gap-4 lg:grid-cols-[minmax(0,1fr)_17rem_minmax(0,1fr)]">
        {iAmTaker && wants.length > 0 ? (
          <PickSide wants={wants} slots={slots} chosen={chosen} onPick={(k, v) => setPicks(chosen.map((c, x) => (x === k ? v : c)))} />
        ) : iAmTaker ? (
          <WantsSide title="You give" wants={wants} filled={null} tokens={tokenById} />
        ) : (
          <Side title={iAmMaker ? "You give" : `${shortAddress(offer.maker)} offers`} ids={offer.makerTokenIds} tokens={tokenById} />
        )}
        <Balance
          viewer={iAmMaker ? "maker" : iAmTaker ? "taker" : "spectator"}
          giveLabel={iAmTaker ? tokensLabel(chosen.map((c) => c ?? "?")) : giveSummary}
          getLabel={iAmTaker ? giveSummary : wantSummary}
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
          <Side title="You get" ids={offer.makerTokenIds} tokens={tokenById} />
        ) : (
          <WantsSide title={iAmMaker ? "You get" : "In exchange for"} wants={wants} filled={stored.filledTokenIds} tokens={tokenById} />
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
            <Button variant="primary" onClick={accept} busy={busy === "accept"} disabled={!!busy || wrongChain || !chosenOk || data.issues.length > 0 || (balance.data ? balance.data.value < total : false)}>
              Accept the trade ({formatEth(total)} ETH)
            </Button>
            <Link href={counterHref} className="rounded-full border border-line px-5 py-2.5 text-[15px] hover:border-mist">Make a counter-offer</Link>
            {offer.taker === me && <Button variant="danger" onClick={decline} busy={busy === "decline"} disabled={!!busy}>Decline</Button>}
          </div>
        )}
        {active && iAmTaker && balance.data && balance.data.value < total && <p className="text-sm text-rust">Not enough ETH to accept.</p>}
        {active && iAmTaker && wants.length > 0 && !chosenOk && <p className="text-sm text-rust">Pick a different dragon for each line.</p>}
        {active && iAmTaker && wants.length > 0 && <p className="text-xs text-mist">Your wallet will first ask you to allow the exchange contract to move each dragon you give, and only those. The contract checks on-chain that each dragon matches what the author asked for.</p>}
        {active && notMaker && allowedTaker && eligible.data && !canFill && (
          <p className="text-sm text-mist">To accept, you need a different dragon for each requested line ({wantSummary}). This wallet does not have them.</p>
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

/** Dragons demandes ; une fois l'echange fait, les dragons recus. */
function WantsSide({ title, wants, filled, tokens }: { title: string; wants: StoredWant[]; filled: string[] | null; tokens: ThumbMap }) {
  return (
    <section className="rounded-pan border border-line bg-ink-2/70 p-4" aria-label={title}>
      <h2 className="mb-3 font-display text-lg font-semibold">{title}</h2>
      {wants.length === 0 && <p className="text-sm text-mist">No dragon.</p>}
      <ul className="space-y-2">
        {wants.map((w, k) => (
          <li key={k} className="rounded-xl border border-line px-3 py-2">
            <p className={w.kind === "token" ? "token-number text-xl" : "font-display text-lg font-semibold text-brass"}>{wantLabel(w)}</p>
            {w.kind === "traits" && <p className="text-xs text-mist">{w.count} dragon{w.count > 1 ? "s" : ""} qualify</p>}
          </li>
        ))}
      </ul>
      {filled && filled.length > 0 && (
        <div className="mt-4">
          <p className="mb-2 text-sm text-mist">Dragons received:</p>
          <div className="flex flex-wrap gap-3">
            {filled.map((f) => {
              const t = tokens.get(f) ?? { id: f, image: null, name: `Token ${f}` };
              return <Link key={f} href={`/nft/${f}`}><TokenThumb token={t} /></Link>;
            })}
          </div>
        </div>
      )}
    </section>
  );
}

/** Pour la personne qui accepte : un dragon different pour chaque dragon demande. */
function PickSide({ wants, slots, chosen, onPick }: { wants: StoredWant[]; slots: EligibleToken[][]; chosen: (string | null)[]; onPick: (slot: number, id: string) => void }) {
  return (
    <section className="rounded-pan border border-line bg-ink-2/70 p-4" aria-label="You give">
      <h2 className="mb-1 font-display text-lg font-semibold">You give</h2>
      <p className="mb-3 text-sm text-mist">Choose one of your dragons for each line. Each dragon can only be used once.</p>
      <div className="max-h-[32rem] space-y-4 overflow-y-auto pr-1">
        {wants.map((w, k) => (
          <div key={k}>
            <p className="mb-1.5 text-sm"><span className="text-mist">{k + 1}.</span> {wantLabel(w)}</p>
            <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label={`Dragon for ${wantLabel(w)}`}>
              {slots[k].map((t) => {
                const usedElsewhere = chosen.some((c, x) => x !== k && c === t.id);
                return (
                  <TokenCard key={t.id} token={{ ...t, owner: null, attributes: [] }} compact selected={chosen[k] === t.id} disabled={usedElsewhere} onToggle={() => onPick(k, t.id)} />
                );
              })}
            </div>
          </div>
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
