"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { WalletButton } from "@/components/WalletButton";
import { useState } from "react";
import { useAccount, useReadContract } from "wagmi";
import { EXCHANGE_ADDRESS, TRADING_ENABLED } from "@/lib/config";
import { trocExchangeAbi } from "@/lib/abi/TrocExchange";

/** En lecture seule (Mainnet), seules les pages de consultation apparaissent. */
const NAV = [
  { href: "/", label: "Gallery" },
  ...(TRADING_ENABLED
    ? [
        { href: "/propose", label: "Propose a trade" },
        { href: "/trades", label: "My trades" },
        { href: "/history", label: "History" },
      ]
    : []),
  { href: "/about", label: "About" },
];
const ADMIN_LINK = { href: "/admin", label: "Admin" };

/** Le lien Admin n'apparait que pour le wallet administrateur du contrat (lu on-chain). */
function useNav() {
  const { address } = useAccount();
  const owner = useReadContract({ address: EXCHANGE_ADDRESS ?? undefined, abi: trocExchangeAbi, functionName: "owner", query: { enabled: !!EXCHANGE_ADDRESS && !!address } });
  const isAdmin = !!address && !!owner.data && owner.data.toLowerCase() === address.toLowerCase();
  return isAdmin ? [...NAV, ADMIN_LINK] : NAV;
}

export function Header() {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const nav = useNav();
  return (
    <header className="relative z-30 border-b border-line/70">
      <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-4 sm:gap-6 sm:px-5">
        <Link href="/" className="flex shrink-0 items-center gap-2" aria-label="Pocket Dragons Swap, home">
          <Mark />
          <span className="whitespace-nowrap font-display text-base font-bold tracking-tight sm:text-xl">
            <span className="min-[440px]:hidden" aria-hidden>PD Swap</span>
            <span className="hidden min-[440px]:inline">Pocket Dragons Swap</span>
          </span>
        </Link>
        <nav className="hidden flex-1 gap-1 md:flex" aria-label="Main navigation">
          {nav.map((n) => {
            const active = n.href === "/" ? path === "/" : path.startsWith(n.href);
            return (
              <Link key={n.href} href={n.href} aria-current={active ? "page" : undefined} className={`rounded-full px-3.5 py-1.5 text-sm ${active ? "bg-ink-3 text-porcelain" : "text-mist hover:text-porcelain"}`}>
                {n.label}
              </Link>
            );
          })}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <WalletButton />
          <button className="rounded-full border border-line p-2 md:hidden" aria-expanded={open} aria-controls="menu-mobile" aria-label="Menu" onClick={() => setOpen(!open)}>
            <svg viewBox="0 0 20 20" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M3 6h14M3 10h14M3 14h14" /></svg>
          </button>
        </div>
      </div>
      {open && (
        <nav id="menu-mobile" className="border-t border-line px-5 py-3 md:hidden" aria-label="Mobile navigation">
          {nav.map((n) => (
            <Link key={n.href} href={n.href} onClick={() => setOpen(false)} className="block py-2 text-mist hover:text-porcelain">
              {n.label}
            </Link>
          ))}
        </nav>
      )}
    </header>
  );
}

/** Logo : deux plateaux qui s'equilibrent. */
function Mark() {
  return (
    <svg viewBox="0 0 32 32" className="size-8" aria-hidden>
      <rect x="15" y="5" width="2" height="22" rx="1" fill="#c8a45e" />
      <rect x="5" y="9" width="22" height="2" rx="1" fill="#c8a45e" />
      <path d="M4 17a4 4 0 0 0 8 0z" fill="#ece7dc" />
      <path d="M20 17a4 4 0 0 0 8 0z" fill="#ece7dc" />
      <rect x="11" y="26" width="10" height="2" rx="1" fill="#8f733b" />
    </svg>
  );
}
