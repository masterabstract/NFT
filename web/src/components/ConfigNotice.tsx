"use client";
import { useAccount, useSwitchChain } from "wagmi";
import { APP_ENV, CHAIN_ID, COLLECTION_ADDRESS, EXCHANGE_ADDRESS, PRIVY_APP_ID_INVALID, PRIVY_ENABLED, READ_ONLY } from "@/lib/config";
import { useState } from "react";
import { explainError } from "@/lib/errors";

const ENV_TEXT = {
  demo: "Local demo: a simulated blockchain on your computer with a test collection. Nothing is sent to Ethereum.",
  "demo-fork": "Demo: a local copy of Ethereum Mainnet with the official collection. Transactions are simulated locally; nothing is sent to Mainnet.",
  testnet: "Ethereum Sepolia (testnet): transactions are real but use test ETH with no value.",
  "mainnet-readonly": "Ethereum Mainnet, view only: browse the official collection. Trading is not open yet, so no signature or transaction can be made here.",
  mainnet: "Ethereum Mainnet: trades here are real. They move real dragons and real ETH, and cannot be undone.",
} as const;

/** Bandeaux : environnement (toujours visible), configuration provisoire, mauvais reseau. */
export function ConfigNotice() {
  const { chainId, isConnected } = useAccount();
  const { switchChainAsync, isPending } = useSwitchChain();
  const [err, setErr] = useState<string | null>(null);
  const missing = [!COLLECTION_ADDRESS && "collection address", !READ_ONLY && !EXCHANGE_ADDRESS && "exchange contract address"].filter(Boolean);
  const demo = APP_ENV === "demo" || APP_ENV === "demo-fork";

  return (
    <div className="relative z-10">
      <p
        data-testid="env-banner"
        data-env={APP_ENV}
        className={`px-5 py-2 text-center text-sm ${demo ? "bg-brass text-ink" : READ_ONLY ? "bg-ink-3 text-porcelain" : APP_ENV === "mainnet" ? "bg-[#4a2620] text-porcelain" : "bg-ink-2 text-mist"}`}
      >
        {demo && <strong className="mr-1 font-semibold">Demo environment.</strong>}
        {ENV_TEXT[APP_ENV]}
      </p>
      {missing.length > 0 && (
        <p className="bg-rust/15 px-5 py-2 text-center text-sm text-[#e6a092]">
          Provisional setup: {missing.join(" and ")} missing. Fill in <code>.env.local</code> (see README).
        </p>
      )}
      {PRIVY_APP_ID_INVALID ? (
        <p data-testid="privy-invalid" className="bg-rust/15 px-5 py-1.5 text-center text-xs text-[#e6a092]">
          The Privy App ID (NEXT_PUBLIC_PRIVY_APP_ID) is not valid, so Privy is turned off and only browser wallets such as MetaMask can connect. Copy the App ID from the Privy dashboard.
        </p>
      ) : (
        !PRIVY_ENABLED && (
          <p data-testid="privy-missing" className="bg-ink-2 px-5 py-1.5 text-center text-xs text-mist">
            Provisional setup: Privy is not configured (NEXT_PUBLIC_PRIVY_APP_ID), so only browser wallets such as MetaMask can connect.
          </p>
        )
      )}
      {isConnected && chainId !== CHAIN_ID && (
        <p role="alert" data-testid="wrong-network" className="bg-rust/20 px-5 py-2 text-center text-sm text-[#f0b3a5]">
          Your wallet is on another network{READ_ONLY ? "." : ": signing and transactions are blocked."}{" "}
          <button
            className="font-medium underline underline-offset-2"
            disabled={isPending}
            onClick={() => switchChainAsync({ chainId: CHAIN_ID }).then(() => setErr(null)).catch((e) => setErr(explainError(e)))}
          >
            {isPending ? "Switching…" : "Switch to the right network"}
          </button>
          {err && <span className="ml-2">{err}</span>}
        </p>
      )}
    </div>
  );
}
