import { NextResponse } from "next/server";
import { mockMetadata } from "@/lib/mockArt";

/** TEST UNIQUEMENT : sert de baseURI a la collection de test. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (process.env.ENABLE_MOCK_METADATA !== "true") return NextResponse.json({ error: "Disabled" }, { status: 404 });
  const { id } = await ctx.params;
  if (!/^\d{1,8}$/.test(id)) return NextResponse.json({ error: "Invalid offer id" }, { status: 400 });
  const origin = process.env.PUBLIC_APP_URL || new URL(req.url).origin;
  return NextResponse.json(mockMetadata(Number(id), origin));
}
