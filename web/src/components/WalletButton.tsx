"use client";
import { useEffect, useRef, useState } from "react";
import { useAccount, useConnect, useDisconnect } from "wagmi";
import { usePrivy, useLogin, useConnectWallet, useWallets } from "@privy-io/react-auth";
import { CHAIN_ID, PRIVY_ENABLED, READ_ONLY } from "@/lib/config";
import { shortAddress } from "@/lib/format";
import { explainError } from "@/lib/errors";

const primary = "inline-flex items-center gap-2 rounded-full bg-brass px-5 py-2.5 text-[15px] font-medium text-ink hover:bg-[#d6b46e] disabled:opacity-50";

/** Bouton de connexion : Privy si configure, sinon wallets de navigateur (mode provisoire). */
export function WalletButton({ label = "Connect" }: { label?: string }) {
  return PRIVY_ENABLED ? <PrivyWalletButton label={label} /> : <BrowserWalletButton label={label} />;
}

// --------------------------------------------------------------------------- Privy
function PrivyWalletButton({ label }: { label: string }) {
  const { ready, authenticated, logout } = usePrivy();
  const { login } = useLogin();
  const { connectWallet } = useConnectWallet();
  const { wallets } = useWallets();
  const { address } = useAccount();
  // Si Privy ne repond pas (App ID errone, domaine non autorise, reseau coupe), on l'explique.
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (ready) return;
    const t = setTimeout(() => setSlow(true), 12_000);
    return () => clearTimeout(t);
  }, [ready]);

  if (!ready) {
    return slow ? (
      <button className={primary} onClick={() => window.location.reload()} title="Privy did not respond. Check the Privy App ID and that this domain is allowed in the Privy dashboard.">
        Login unavailable, retry
      </button>
    ) : (
      <button className={primary} disabled aria-busy>
        Loading…
      </button>
    );
  }

  // Connecte : wallet actif dans wagmi (wallet externe ou wallet integre Privy).
  if (address && (authenticated || READ_ONLY)) {
    return (
      <AccountMenu
        address={address}
        onDisconnect={async () => {
          // Wallets externes : deconnexion par wallet ; session Privy : logout.
          await Promise.all(wallets.map((w) => (w.walletClientType !== "privy" ? Promise.resolve(w.disconnect()) : Promise.resolve())));
          if (authenticated) await logout();
        }}
      />
    );
  }

  // En lecture seule : simple connexion de wallet, SANS connexion Privy (aucune signature demandee).
  // Ailleurs : connexion Privy complete (wallet ou e-mail avec wallet integre).
  return (
    <button className={primary} onClick={() => (READ_ONLY ? connectWallet() : authenticated ? connectWallet() : login())}>
      {label}
    </button>
  );
}

// --------------------------------------------------------------------------- Provisoire
function BrowserWalletButton({ label }: { label: string }) {
  const { address } = useAccount();
  const { connectors, connectAsync, isPending } = useConnect();
  const { disconnect } = useDisconnect();
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (address) return <AccountMenu address={address} onDisconnect={() => disconnect()} />;

  // Un seul bouton par wallet detecte (EIP-6963) ; le connecteur generique seulement s'il est seul.
  const named = connectors.filter((c) => c.id !== "injected");
  const list = named.length ? named : connectors;

  return (
    <div className="relative">
      <button className={primary} onClick={() => setOpen(!open)} aria-expanded={open} disabled={isPending}>
        {isPending ? "Connecting…" : label}
      </button>
      {open && (
        <Popover onClose={() => setOpen(false)} label="Connect a wallet">
          <p className="px-2 pb-2 text-xs text-mist">Browser wallets detected on this device</p>
          {list.length === 0 && <p className="px-2 py-2 text-sm">No wallet found. Install MetaMask, then reload the page.</p>}
          {list.map((c) => (
            <button
              key={c.uid}
              className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm hover:bg-ink-3"
              onClick={() =>
                connectAsync({ connector: c, chainId: CHAIN_ID })
                  .then(() => setOpen(false))
                  .catch((e) => setErr(explainError(e)))
              }
            >
              {c.icon && <img src={c.icon} alt="" className="size-6 rounded" />}
              {c.name === "Injected" ? "Browser wallet" : c.name}
            </button>
          ))}
          {err && <p className="px-2 pt-2 text-xs text-rust">{err}</p>}
        </Popover>
      )}
    </div>
  );
}

// --------------------------------------------------------------------------- Commun
function AccountMenu({ address, onDisconnect }: { address: string; onDisconnect: () => void | Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  return (
    <div className="relative">
      <button className="whitespace-nowrap rounded-full border border-line bg-ink-2 px-3 py-2 text-sm font-medium tabular hover:border-mist sm:px-4 sm:py-2.5 sm:text-[15px]" onClick={() => setOpen(!open)} aria-expanded={open}>
        {shortAddress(address)}
      </button>
      {open && (
        <Popover onClose={() => setOpen(false)} label="Account">
          <p className="break-all px-2 pb-2 font-mono text-xs text-mist">{address}</p>
          <button
            className="w-full rounded-xl px-3 py-2 text-left text-sm hover:bg-ink-3"
            onClick={() => navigator.clipboard?.writeText(address).then(() => setCopied(true))}
          >
            {copied ? "Address copied" : "Copy address"}
          </button>
          <button
            className="w-full rounded-xl px-3 py-2 text-left text-sm text-rust hover:bg-ink-3"
            onClick={async () => {
              await onDisconnect();
              setOpen(false);
            }}
          >
            Disconnect
          </button>
        </Popover>
      )}
    </div>
  );
}

function Popover({ children, onClose, label }: { children: React.ReactNode; onClose: () => void; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDoc = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && onClose();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);
  return (
    <div ref={ref} role="dialog" aria-label={label} className="absolute right-0 top-full z-30 mt-2 w-72 rounded-2xl border border-line bg-ink-2 p-2 shadow-2xl">
      {children}
    </div>
  );
}
