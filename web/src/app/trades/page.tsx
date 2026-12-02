"use client";
import { useState } from "react";
import Link from "next/link";
import { useAccount, useReadContract } from "wagmi";
import { WalletButton } from "@/components/WalletButton";
import { useQueryClient } from "@tanstack/react-query";
import { useOffers, useTokens } from "@/lib/api";
import { OfferRow } from "@/components/OfferRow";
import { ChainHistory, useChainHistory } from "@/components/ChainHistory";
import { Button, Empty, Notice } from "@/components/ui";
import { trocExchangeAbi } from "@/lib/abi/TrocExchange";
import { EXCHANGE_ADDRESS, TRADING_ENABLED } from "@/lib/config";
import { formatEth, parseEthInput } from "@/lib/format";
import { cancelAllOffers, depositEth, revokeExchange, withdrawEth } from "@/lib/actions";
import { explainError } from "@/lib/errors";

const TABS = [
  { key: "recues", label: "I can accept" },
  { key: "envoyees", label: "Sent" },
  { key: "historique", label: "History" },
  { key: "fonds", label: "Deposit and security" },
] as const;
type Tab = (typeof TABS)[number]["key"];

export default function Page() {
  if (!TRADING_ENABLED) return <Empty title="Trading is not open yet">You can browse the collection in the gallery in the meantime.</Empty>;
  return <Dashboard />;
}

function Dashboard() {
  const { address } = useAccount();
  const [tab, setTab] = useState<Tab>("recues");
  const received = useOffers({ address, role: "taker", status: "active" }, !!address);
  const sent = useOffers({ address, role: "maker", status: "active,countered,declined" }, !!address);
  const closed = useOffers({ address, role: "any", status: "cancelled,expired,declined" }, !!address);
  const chain = useChainHistory({ address, kind: "executed" }, !!address);
  const mine = useTokens({ owner: address, limit: 1 }, !!address);

  if (!address) {
    return (
      <Empty title="Connect your wallet to see your trades">
        <div className="mt-4 flex justify-center"><WalletButton label="Connect a wallet" /></div>
      </Empty>
    );
  }

  const counts: Record<Tab, number | undefined> = {
    recues: received.data?.offers.length,
    envoyees: sent.data?.offers.length,
    historique: chain.data?.events.length,
    fonds: undefined,
  };

  const list = tab === "recues" ? received : sent;

  return (
    <div>
      <h1 className="font-display text-3xl font-bold tracking-tight sm:text-4xl">My trades</h1>
      <dl className="mt-5 flex flex-wrap gap-x-10 gap-y-3">
        <Stat k="Dragons owned" v={mine.data?.total} />
        <Stat k="Offers I can accept" v={received.data?.offers.length} />
        <Stat k="Completed trades" v={counts.historique} />
      </dl>

      <div role="tablist" aria-label="Sections" className="mt-8 flex gap-1 overflow-x-auto border-b border-line">
        {TABS.map((t) => (
          <button key={t.key} role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)} className={`-mb-px whitespace-nowrap border-b-2 px-4 py-2.5 text-sm ${tab === t.key ? "border-brass text-porcelain" : "border-transparent text-mist hover:text-porcelain"}`}>
            {t.label}
            {counts[t.key] ? <span className="ml-2 tabular text-mist">{counts[t.key]}</span> : null}
          </button>
        ))}
      </div>

      <div role="tabpanel" className="mt-5">
        {tab === "fonds" ? (
          <Funds />
        ) : tab === "historique" ? (
          <div className="space-y-8">
            <ChainHistory address={address} me={address} emptyText="No completed trade on the blockchain yet" />
            {closed.data && closed.data.offers.length > 0 && (
              <section>
                <h2 className="mb-2 font-display text-lg font-semibold">Closed offers without a trade</h2>
                <div className="space-y-2">{closed.data.offers.map((o) => <OfferRow key={o.id} stored={o} me={address} ranks={closed.data.ranks} />)}</div>
              </section>
            )}
          </div>
        ) : list.isLoading ? (
          <p className="text-mist">Loading…</p>
        ) : list.error ? (
          <Notice tone="error">{(list.error as Error).message}</Notice>
        ) : list.data?.offers.length ? (
          <div className="space-y-2">{list.data.offers.map((o) => <OfferRow key={o.id} stored={o} me={address} ranks={list.data.ranks} />)}</div>
        ) : (
          <Empty title={tab === "recues" ? "No offer asks for a species you own right now" : tab === "envoyees" ? "You have no open offers" : "No history yet"}>
            <Link href="/propose" className="text-brass underline underline-offset-2">Propose a trade</Link>
          </Empty>
        )}
      </div>
    </div>
  );
}

function Stat({ k, v }: { k: string; v?: number }) {
  return (
    <div>
      <dt className="text-sm text-mist">{k}</dt>
      <dd className="token-number text-3xl">{v ?? "…"}</dd>
    </div>
  );
}

function Funds() {
  const { address } = useAccount();
  const qc = useQueryClient();
  const dep = useReadContract({ address: EXCHANGE_ADDRESS ?? undefined, abi: trocExchangeAbi, functionName: "deposits", args: address ? [address] : undefined, query: { enabled: !!address && !!EXCHANGE_ADDRESS } });
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  const value = parseEthInput(amount);

  async function run(label: string, fn: () => Promise<unknown>, ok: string) {
    setBusy(label);
    setMsg(null);
    try {
      await fn();
      setMsg({ tone: "success", text: ok });
      setAmount("");
      await dep.refetch();
      qc.invalidateQueries({ queryKey: ["offers"] });
    } catch (e) {
      setMsg({ tone: "error", text: explainError(e) });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="grid gap-6 md:grid-cols-2">
      <section className="rounded-pan border border-line bg-ink-2/70 p-5">
        <h2 className="font-display text-lg font-semibold">ETH deposit</h2>
        <p className="mt-1 text-sm text-mist">Only used to pay the ETH you add to your offers. You can withdraw it at any time, even while trading is paused.</p>
        <p className="token-number mt-4 text-4xl">{dep.data !== undefined ? formatEth(dep.data) : "…"} <span className="text-lg font-normal text-mist">ETH</span></p>
        <div className="mt-4 flex items-center rounded-xl border border-line bg-ink px-3 focus-within:border-brass">
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Amount" aria-label="Amount in ETH" className="w-full bg-transparent py-2 tabular outline-none focus-visible:outline-none" />
          <span className="text-sm text-mist">ETH</span>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button onClick={() => run("dep", () => depositEth(value!), "Deposit done.")} busy={busy === "dep"} disabled={!value || !!busy}>Deposit</Button>
          <Button onClick={() => run("wd", () => withdrawEth(value!), "Withdrawal done.")} busy={busy === "wd"} disabled={!value || !!busy || (dep.data !== undefined && value! > dep.data)}>Withdraw</Button>
          {dep.data ? <Button onClick={() => run("wdall", () => withdrawEth(dep.data!), "Deposit fully withdrawn.")} busy={busy === "wdall"} disabled={!!busy}>Withdraw all</Button> : null}
        </div>
      </section>

      <section className="rounded-pan border border-line bg-ink-2/70 p-5">
        <h2 className="font-display text-lg font-semibold">Security</h2>
        <p className="mt-1 text-sm text-mist">Cancelling all your offers instantly invalidates every signature you have given so far.</p>
        <Button variant="danger" className="mt-4" onClick={() => run("all", cancelAllOffers, "All your offers are cancelled.")} busy={busy === "all"} disabled={!!busy}>Cancel all my offers</Button>
        <p className="mt-6 text-sm text-mist">
          The site only asks you to allow one dragon at a time. If you once gave the exchange contract access to all your dragons (older version of the site), you can remove it here.
        </p>
        <Button className="mt-3" onClick={() => run("revoke", revokeExchange, "Full approval removed.")} busy={busy === "revoke"} disabled={!!busy}>Remove full approval</Button>
      </section>
      {msg && <div className="md:col-span-2"><Notice tone={msg.tone}>{msg.text}</Notice></div>}
    </div>
  );
}
