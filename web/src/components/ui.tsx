"use client";
import { useState, type ButtonHTMLAttributes, type ReactNode } from "react";

type Variant = "primary" | "quiet" | "danger";

export function Button({ variant = "quiet", className = "", busy, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; busy?: boolean }) {
  const base = "inline-flex items-center justify-center gap-2 rounded-full px-5 py-2.5 text-[15px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45";
  const styles: Record<Variant, string> = {
    primary: "bg-brass text-ink hover:bg-[#d6b46e]",
    quiet: "border border-line text-porcelain hover:border-mist",
    danger: "border border-rust/60 text-rust hover:bg-rust/10",
  };
  return (
    <button className={`${base} ${styles[variant]} ${className}`} disabled={busy || rest.disabled} aria-busy={busy} {...rest}>
      {busy && <span className="size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />}
      {children}
    </button>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "error" | "success" | "warn"; children: ReactNode }) {
  const t = {
    info: "border-line text-mist",
    error: "border-rust/50 text-[#e6a092] bg-rust/5",
    success: "border-verdigris/50 text-verdigris bg-verdigris/5",
    warn: "border-brass/40 text-[#dcc28d] bg-brass/5",
  }[tone];
  return (
    <div role={tone === "error" ? "alert" : "status"} className={`rounded-xl border px-4 py-3 text-sm ${t}`}>
      {children}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-pan border border-dashed border-line px-6 py-12 text-center">
      <p className="font-display text-lg">{title}</p>
      {children && <div className="mx-auto mt-2 max-w-md text-sm text-mist">{children}</div>}
    </div>
  );
}

export function StatusPill({ status, label }: { status: string; label: string }) {
  const c: Record<string, string> = {
    active: "text-brass border-brass/40",
    executed: "text-verdigris border-verdigris/40",
    countered: "text-porcelain border-line",
    declined: "text-rust border-rust/40",
    cancelled: "text-mist border-line",
    expired: "text-mist border-line",
  };
  return <span className={`inline-block rounded-full border px-2.5 py-0.5 text-xs ${c[status] ?? "text-mist border-line"}`}>{label}</span>;
}

/** Image de NFT avec repli lisible si elle ne charge pas (passerelle IPFS lente, lien mort). */
export function NftImage({ src, alt, fallback, className = "" }: { src: string | null; alt: string; fallback: string; className?: string }) {
  const [broken, setBroken] = useState(false);
  if (!src || broken) {
    return <div className={`grid aspect-square w-full place-items-center rounded-xl bg-ink-3 font-display text-2xl text-mist ${className}`}>{fallback}</div>;
  }
  return <img src={src} alt={alt} loading="lazy" onError={() => setBroken(true)} className={`aspect-square w-full rounded-xl bg-ink-3 object-cover ${className}`} />;
}
