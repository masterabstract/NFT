"use client";
import { TRADING_ENABLED as __TRADING } from "@/lib/config";
import { Empty as __Empty } from "@/components/ui";
import Link from "next/link";
import { use, useState } from "react";
import { useAccount, useBalance } from "wagmi";
import { useQueryClient } from "@tanstack/react-query";
import { useOffer, useTokens, post } from "@/lib/api";
import { offerFromJson, STATUS_LABEL, ZERO_ADDRESS, declineMessage, type Offer } from "@/lib/offer";
import { approveExchange, cancelOffer, executeOffer, isApproved, sign } from "@/lib/actions";
import { explainError } from "@/lib/errors";
import { formatDate, formatEth, shortAddress, timeLeft, txUrl } from "@/lib/format";
import { CHAIN_ID, FEE_WEI } from "@/lib/config";
import { Button, Notice, StatusPill } from "@/components/ui";
import { TokenThumb } from "@/components/TokenCard";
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

  const stored = data?.offer;
  const offer: Offer | null = stored ? offerFromJson(stored.offer) : null;
  const ids = offer ? [...offer.makerTokenIds, ...offer.takerTokenIds].map(String) : [];
  const tokens = useTokens({ ids }, ids.length > 0);
  const balance = useBalance({ address });
  const tokenById = new Map((tokens.data?.tokens ?? []).map((t) => [t.id, t]));

  if (isLoading) return <p className="text-mist">Loading…</p>;
  if (error || !stored || !offer) return <Notice tone="error">{(error as Error)?.message ?? "Offer not found"}</Notice>;

  const me = address;
  const iAmMaker = me === offer.maker;
  const takerOwners = offer.takerTokenIds.map((t) => tokenById.get(t.toString())?.owner);
  const iAmTaker = !!me && !iAmMaker && (offer.taker === me || (offer.taker === ZERO_ADDRESS && takerOwners.every((o) => o === me)));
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
      if (!(await isApproved(me))) await approveExchange();
      await executeOffer(offer, stored.signature as Hex, me);
      return "Trade completed. The NFTs are in the wallets.";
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
        {offer.taker !== ZERO_ADDRESS && `, sent to ${offer.taker === me ? "you" : shortAddress(offer.taker)}`}
      </p>
      {stored.message && <blockquote className="mt-4 max-w-xl border-l-2 border-brass/50 pl-4 text-porcelain/90">{stored.message}</blockquote>}

      <div className="mt-8 grid gap-4 lg:grid-cols-[minmax(0,1fr)_17rem_minmax(0,1fr)]">
        {iAmTaker ? (
          <Side title="You give" ids={offer.takerTokenIds} tokens={tokenById} />
        ) : (
          <Side title={iAmMaker ? "You give" : `${shortAddress(offer.maker)} offers`} ids={offer.makerTokenIds} tokens={tokenById} />
        )}
        <Balance
          viewer={iAmMaker ? "maker" : iAmTaker ? "taker" : "spectator"}
          give={iAmTaker ? offer.takerTokenIds.length : offer.makerTokenIds.length}
          want={iAmTaker ? offer.makerTokenIds.length : offer.takerTokenIds.length}
          makerEth={offer.makerEth}
          takerEth={offer.takerEth}
        >
          <dl className="space-y-1.5 text-sm">
            {offer.takerEth > 0n && <Row k="ETH requested" v={`${formatEth(offer.takerEth)} ETH`} />}
            {offer.makerEth > 0n && <Row k="ETH added" v={`${formatEth(offer.makerEth)} ETH`} />}
            <Row k="Flat fee" v={`${formatEth(FEE_WEI)} ETH`} />
            {iAmTaker && <Row k="You will pay" v={`${formatEth(total)} ETH + gas`} strong />}
          </dl>
        </Balance>
        {iAmTaker ? (
          <Side title="You get" ids={offer.makerTokenIds} tokens={tokenById} />
        ) : (
          <Side title={iAmMaker ? "You get" : "In exchange for"} ids={offer.takerTokenIds} tokens={tokenById} />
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
            <Button variant="danger" onClick={decline} busy={busy === "decline"} disabled={!!busy}>Decline</Button>
          </div>
        )}
        {active && iAmTaker && balance.data && balance.data.value < total && <p className="text-sm text-rust">Not enough ETH to accept.</p>}
        {active && iAmTaker && <p className="text-xs text-mist">If needed, your wallet will first ask you to approve the exchange contract for your NFTs (one time only).</p>}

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
              <div className="mt-2 space-y-2">{data.thread.map((o) => <OfferRow key={o.id} stored={o} me={me} />)}</div>
            </>
          )}
          {data.counters.length > 0 && (
            <>
              <p className="mt-4 text-sm text-mist">Replies to this offer:</p>
              <div className="mt-2 space-y-2">{data.counters.map((o) => <OfferRow key={o.id} stored={o} me={me} />)}</div>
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

function Side({ title, ids, tokens }: { title: string; ids: bigint[]; tokens: Map<string, { id: string; image: string | null; name: string }> }) {
  return (
    <section className="rounded-pan border border-line bg-ink-2/70 p-4" aria-label={title}>
      <h2 className="mb-3 font-display text-lg font-semibold">{title}</h2>
      <div className="flex flex-wrap gap-3">
        {ids.map((i) => {
          const t = tokens.get(i.toString()) ?? { id: i.toString(), image: null, name: `#${i}` };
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
