import "server-only";
import { NextResponse } from "next/server";
import { HttpError } from "./httpError";
import { ServiceUnavailableError } from "./chain";

export function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export function handleError(e: unknown) {
  if (e instanceof HttpError) return json({ error: e.message }, e.status);
  if (e instanceof ServiceUnavailableError) return json({ error: e.message }, 503);
  console.error(e);
  return json({ error: "Server error. Please try again." }, 500);
}

/**
 * Lit un corps JSON en refusant les corps trop gros (protection memoire / deni de service).
 * Une offre complete fait moins de 4 Ko ; 32 Ko laisse une large marge.
 */
export async function readJson(req: Request, maxBytes = 32_768): Promise<unknown> {
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > maxBytes) throw new HttpError(413, "Request body too large");
  const text = await req.text();
  if (text.length > maxBytes) throw new HttpError(413, "Request body too large");
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, "Invalid JSON body");
  }
}

/** Limitation de debit simple en memoire (par IP). Suffisant en dev ; en production, preferer un service dedie. */
const hits = new Map<string, number[]>();
export function resetRateLimits() {
  hits.clear();
}
export function rateLimit(req: Request, max = 30, windowMs = 60_000) {
  // RATE_LIMIT_SCALE permet d'assouplir la limite (ex. 10 pour les tests d'integration locaux).
  max = Math.round(max * Math.max(Number(process.env.RATE_LIMIT_SCALE ?? 1) || 1, 0.1));
  // IP du client : en-tete pose par l'hebergeur (Vercel) en priorite. X-Forwarded-For seul peut
  // etre falsifie si le site n'est pas derriere un proxy de confiance.
  const ip =
    req.headers.get("x-vercel-forwarded-for")?.split(",")[0].trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    req.headers.get("x-forwarded-for")?.split(",")[0].trim() ||
    "local";
  // Un compteur par route ET par IP (sinon les routes se volent mutuellement le quota).
  const route = new URL(req.url).pathname.replace(/0x[0-9a-fA-F]{64}/g, ":id");
  const key = `${req.method} ${route}|${ip}`; // GET et POST ont des quotas distincts
  const now = Date.now();
  const arr = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  arr.push(now);
  hits.set(key, arr);
  if (hits.size > 10_000) hits.clear(); // garde-fou memoire
  if (arr.length > max) throw new HttpError(429, "Too many requests. Please wait a minute and try again.");
}
