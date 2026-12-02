import { mockSvg } from "@/lib/mockArt";

/** TEST UNIQUEMENT : visuel SVG genere de la collection de test. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (process.env.ENABLE_MOCK_METADATA !== "true") return new Response("Disabled", { status: 404 });
  const { id } = await ctx.params;
  if (!/^\d{1,8}$/.test(id)) return new Response("Invalid offer id", { status: 400 });
  return new Response(mockSvg(Number(id)), {
    headers: { "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=86400", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'" },
  });
}
