"use client";
import { TRADING_ENABLED as __TRADING } from "@/lib/config";
import { Empty as __Empty } from "@/components/ui";
import { useState } from "react";
import { useAccount, useBalance, useReadContracts } from "wagmi";
import { useQuery } from "@tanstack/react-query";
import { getAddress, isAddress, type Address } from "viem";
import { trocExchangeAbi } from "@/lib/abi/TrocExchange";
import { COLLECTION_ADDRESS, EXCHANGE_ADDRESS } from "@/lib/config";
import { adminRegisterSpecies, adminRevokeSpecies, adminSetTreasury, adminWrite, sign } from "@/lib/actions";
import { explainError } from "@/lib/errors";
import { formatEth, shortAddress } from "@/lib/format";
import { get, post, useSpecies } from "@/lib/api";
import { adminMessage, STATUS_LABEL, type StoredOffer } from "@/lib/offer";
import { Button, Empty, Notice, StatusPill } from "@/components/ui";

function AdminPage() {
  const { address } = useAccount();
  const ex = { address: EXCHANGE_ADDRESS ?? undefined, abi: trocExchangeAbi } as const;
  const reads = useReadContracts({
    contracts: [
      { ...ex, functionName: "owner" },
      { ...ex, functionName: "treasury" },
      { ...ex, functionName: "paused" },
      { ...ex, functionName: "accruedFees" },
      { ...ex, functionName: "FEE" },
    ],
    query: { enabled: !!EXCHANGE_ADDRESS },
  });
  const bal = useBalance({ address: EXCHANGE_ADDRESS ?? undefined });
  const species = useSpecies();
  const stats = useQuery({ queryKey: ["admin-stats"], queryFn: () => get<{ storage: string; total: number; hidden: number; byStatus: Record<string, number>; recent: StoredOffer[] }>("/api/admin") });

  const [owner, treasury, paused, fees, fee] = (reads.data ?? []).map((r) => r.result) as [Address?, Address?, boolean?, bigint?, bigint?];
  const isOwner = !!address && !!owner && getAddress(owner) === address;
  const [newTreasury, setNewTreasury] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "error" | "success"; text: string } | null>(null);

  async function run(label: string, fn: () => Promise<unknown>, ok: string) {
    setBusy(label);
    setMsg(null);
    try {
      await fn();
      setMsg({ tone: "success", text: ok });
      await Promise.all([reads.refetch(), bal.refetch(), stats.refetch(), species.refetch()]);
    } catch (e) {
      setMsg({ tone: "error", text: explainError(e) });
    } finally {
      setBusy(null);
    }
  }

  async function moderate(o: StoredOffer) {
    const action = o.hidden ? "unhide" : "hide";
    const ts = Math.floor(Date.now() / 1000);
    const signature = await sign(adminMessage(action, o.id, ts));
    await post("/api/admin", { action, id: o.id, signer: address, timestamp: ts, signature });
  }

  if (!EXCHANGE_ADDRESS) return <Empty title="Exchange contract not configured" />;

  return (
    <div className="space-y-10">
      <div>
        <h1 className="font-display text-3xl font-bold tracking-tight sm:text-4xl">Admin</h1>
        <p className="mt-2 text-mist">
          {isOwner ? "You are the contract administrator." : "Read only. Actions are reserved for the contract administrator, and the contract enforces it itself."}
        </p>
      </div>

      <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card k="Status" v={paused === undefined ? "…" : paused ? "Paused" : "Active"} tone={paused ? "text-rust" : "text-verdigris"} />
        <Card k="Fees to pay out" v={fees !== undefined ? `${formatEth(fees)} ETH` : "…"} />
        <Card k="Contract balance" v={bal.data ? `${formatEth(bal.data.value)} ETH` : "…"} hint="User deposits + fees" />
        <Card k="Flat fee" v={fee !== undefined ? `${formatEth(fee)} ETH` : "…"} />
      </dl>

      <section className="grid gap-4 md:grid-cols-2">
        <div className="rounded-pan border border-line bg-ink-2/70 p-5 text-sm">
          <h2 className="font-display text-lg font-semibold">Contracts</h2>
          <dl className="mt-3 space-y-2">
            <Line k="Exchange" v={EXCHANGE_ADDRESS} />
            <Line k="Allowed collection" v={COLLECTION_ADDRESS ?? "not configured"} />
            <Line k="Administrator" v={owner ?? "…"} />
            <Line k="Treasury" v={treasury ?? "…"} />
          </dl>
        </div>
        <div className="space-y-4 rounded-pan border border-line bg-ink-2/70 p-5">
          <h2 className="font-display text-lg font-semibold">Actions</h2>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => run("fees", () => adminWrite("withdrawFees"), "Fees paid out to the treasury.")} busy={busy === "fees"} disabled={!!busy || !fees}>Pay out fees</Button>
            {isOwner && (paused ? (
              <Button onClick={() => run("unpause", () => adminWrite("unpause"), "Trading resumed.")} busy={busy === "unpause"} disabled={!!busy}>Resume trading</Button>
            ) : (
              <Button variant="danger" onClick={() => run("pause", () => adminWrite("pause"), "Trading paused.")} busy={busy === "pause"} disabled={!!busy}>Pause trading</Button>
            ))}
          </div>
          <p className="text-xs text-mist">Pausing blocks new trades. Users can still cancel their offers and withdraw their deposits.</p>
          {isOwner && (
            <div>
              <label className="text-sm font-medium" htmlFor="treasury">New treasury address</label>
              <div className="mt-2 flex gap-2">
                <input id="treasury" value={newTreasury} onChange={(e) => setNewTreasury(e.target.value.trim())} placeholder="0x…" className="w-full rounded-full border border-line bg-ink px-4 py-2 text-sm" />
                <Button onClick={() => run("treasury", () => adminSetTreasury(getAddress(newTreasury)), "Treasury updated.")} busy={busy === "treasury"} disabled={!!busy || !isAddress(newTreasury)}>Save</Button>
              </div>
            </div>
          )}
        </div>
      </section>
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}

      <section>
        <h2 className="font-display text-xl font-semibold">Official species list</h2>
        <p className="mt-1 max-w-3xl text-sm text-mist">
          Each species is read from the “{species.data?.trait ?? "species"}” trait of every dragon. Registering a species writes the fingerprint of its
          list of dragons (a Merkle root) into the contract: from then on, the contract itself checks that a dragon belongs to the species requested in an offer.
          Removing a species makes the offers asking for it impossible to execute.
        </p>
        {species.data && !species.data.complete && (
          <Notice tone="warn">Metadata still loading ({species.data.indexed} of {species.data.total} dragons). Wait for the full list before registering.</Notice>
        )}
        {species.data?.complete && species.data.withoutSpecies > 0 && (
          <p className="mt-2 text-sm text-rust">{species.data.withoutSpecies} dragons have no species trait: they cannot be traded by species.</p>
        )}
        {species.data && (() => {
          const todo = species.data.species.filter((s) => s.registered === false);
          return (
            <>
              {isOwner && species.data.complete && todo.length > 0 && (
                <Button
                  className="mt-3"
                  variant="primary"
                  busy={busy === "register"}
                  disabled={!!busy}
                  onClick={() => run("register", () => adminRegisterSpecies(todo.map((s) => s.root), todo.map((s) => s.label), todo.map((s) => BigInt(s.count))), `${todo.length} species registered in the contract.`)}
                >
                  Register {todo.length} species in the contract
                </Button>
              )}
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[640px] text-left text-sm">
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
                      <tr key={s.root} className="border-b border-line/60" data-testid="species-row">
                        <td className="py-2.5 font-display font-semibold">{s.label}</td>
                        <td className="py-2.5 tabular">{s.count}</td>
                        <td className="py-2.5 font-mono text-xs text-mist">{shortAddress(s.root)}</td>
                        <td className="py-2.5">
                          {s.registered ? <span className="text-verdigris">Registered</span> : <span className="text-mist">Not registered</span>}
                          {isOwner && s.registered && (
                            <button className="ml-3 text-mist underline underline-offset-2 hover:text-rust" disabled={!!busy} onClick={() => run("revoke" + s.root, () => adminRevokeSpecies(s.root), `${s.label} removed from the official list.`)}>
                              Remove
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          );
        })()}
      </section>

      <section>
        <h2 className="font-display text-xl font-semibold">Offers</h2>
        {stats.data && (
          <p className="mt-1 text-sm text-mist">
            {stats.data.total} in total, {stats.data.hidden} hidden. Storage: {stats.data.storage === "json" ? "local file (development)" : "Supabase"}.{" "}
            {Object.entries(stats.data.byStatus).map(([s, n]) => `${STATUS_LABEL[s as keyof typeof STATUS_LABEL]}: ${n}`).join(", ")}
          </p>
        )}
        <p className="mt-1 text-xs text-mist">Hiding an offer removes it from public view. It does not stop on-chain execution: only its author can cancel it.</p>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="text-mist">
              <tr className="border-b border-line">
                <th className="py-2 font-normal">Trade</th>
                <th className="py-2 font-normal">Author</th>
                <th className="py-2 font-normal">Status</th>
                <th className="py-2 font-normal">Visibility</th>
              </tr>
            </thead>
            <tbody>
              {stats.data?.recent.map((o) => (
                <tr key={o.id} className="border-b border-line/60">
                  <td className="py-2.5"><a href={`/trades/${o.id}`} className="token-number hover:text-brass">Token {o.offer.makerTokenId} for any {o.speciesLabel ?? "species"}</a></td>
                  <td className="py-2.5 text-mist">{shortAddress(o.offer.maker)}</td>
                  <td className="py-2.5"><StatusPill status={o.status} label={STATUS_LABEL[o.status]} /></td>
                  <td className="py-2.5">
                    {address ? (
                      <button className="text-mist underline underline-offset-2 hover:text-porcelain" onClick={() => run("mod" + o.id, () => moderate(o), o.hidden ? "Offer visible again." : "Offer hidden.")}>
                        {o.hidden ? "Hidden, show" : "Visible, hide"}
                      </button>
                    ) : o.hidden ? "Hidden" : "Visible"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {stats.data?.recent.length === 0 && <p className="py-6 text-center text-sm text-mist">No offers yet.</p>}
        </div>
      </section>
    </div>
  );
}

function Card({ k, v, hint, tone = "" }: { k: string; v: string; hint?: string; tone?: string }) {
  return (
    <div className="rounded-pan border border-line px-5 py-4">
      <dt className="text-sm text-mist">{k}</dt>
      <dd className={`token-number mt-1 text-2xl ${tone}`}>{v}</dd>
      {hint && <p className="mt-1 text-xs text-mist">{hint}</p>}
    </div>
  );
}

function Line({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex flex-wrap justify-between gap-2">
      <dt className="text-mist">{k}</dt>
      <dd className="break-all font-mono text-xs">{v}</dd>
    </div>
  );
}

/** Lecture seule (Mainnet) ou echanges non configures : page fermee. */
export default function Page() {
  if (!__TRADING) return <__Empty title="Trading is not open yet">You can browse the collection in the gallery in the meantime.</__Empty>;
  return <AdminPage />;
}
