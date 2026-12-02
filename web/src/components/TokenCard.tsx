"use client";
import Link from "next/link";
import type { Token } from "@/lib/api";

function Art({ token }: { token: Pick<Token, "id" | "image" | "name"> }) {
  return token.image ? (
    <img src={token.image} alt={token.name} loading="lazy" className="aspect-square w-full rounded-xl bg-ink-3 object-cover" />
  ) : (
    <div className="grid aspect-square w-full place-items-center rounded-xl bg-ink-3 text-mist">
      <span className="token-number text-4xl">#{token.id}</span>
    </div>
  );
}

/** Carte NFT. En mode selection, c'est une case a cocher accessible. */
export function TokenCard({
  token,
  href,
  selected,
  onToggle,
  disabled,
  compact,
}: {
  token: Token;
  href?: string;
  selected?: boolean;
  onToggle?: () => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  const body = (
    <>
      <Art token={token} />
      <div className={`flex items-baseline justify-between gap-2 ${compact ? "mt-1.5" : "mt-2.5"}`}>
        <span className={`token-number ${compact ? "text-base" : "text-xl"}`}>#{token.id}</span>
        {!compact && token.name && !token.name.endsWith(`#${token.id}`) && <span className="truncate text-xs text-mist">{token.name}</span>}
      </div>
    </>
  );

  if (onToggle) {
    return (
      <button
        type="button"
        role="checkbox"
        aria-checked={!!selected}
        aria-label={`NFT #${token.id}`}
        onClick={onToggle}
        disabled={disabled && !selected}
        className={`relative rounded-2xl border p-2 text-left transition-colors disabled:opacity-40 ${
          selected ? "border-brass bg-brass/10" : "border-line hover:border-mist"
        }`}
      >
        {selected && (
          <span className="absolute right-3 top-3 grid size-6 place-items-center rounded-full bg-brass text-ink" aria-hidden>
            <svg viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M3 8.5l3 3 7-7" /></svg>
          </span>
        )}
        {body}
      </button>
    );
  }
  if (href) {
    return (
      <Link href={href} className="block rounded-2xl border border-transparent p-2 hover:border-line">
        {body}
      </Link>
    );
  }
  return <div className="rounded-2xl p-2">{body}</div>;
}

export function TokenThumb({ token }: { token: Pick<Token, "id" | "image" | "name"> }) {
  return (
    <div className="w-24 shrink-0 sm:w-28">
      <Art token={token} />
      <p className="token-number mt-1 text-sm">#{token.id}</p>
    </div>
  );
}
