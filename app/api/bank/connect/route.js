/* POST /api/bank/connect — start the Revolut consent flow. Returns { url }. */
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase-server";
import { eb, configured } from "@/lib/enablebanking";

export const runtime = "nodejs";

export async function POST(req) {
  try {
    const { sb, user } = await requireUser();
    if (!configured()) return NextResponse.json({ error: "Bankkoppling är inte konfigurerad på servern ännu." }, { status: 503 });
    const { aspsp_name = "Revolut", aspsp_country = "SE", psu_type = "personal" } = await req.json().catch(() => ({}));

    const { data: conn, error } = await sb.from("studio_bank_connections")
      .insert({ user_id: user.id, aspsp_name, aspsp_country, psu_type })
      .select("id, state").single();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    const origin = process.env.NEXT_PUBLIC_APP_URL || new URL(req.url).origin;
    const auth = await eb.startAuth({
      aspspName: aspsp_name, country: aspsp_country, state: conn.state,
      redirectUrl: process.env.ENABLE_BANKING_REDIRECT_URL || `${origin}/api/bank/callback`, psuType: psu_type,
    });
    return NextResponse.json({ url: auth.url });
  } catch (e) {
    return NextResponse.json({ error: e.message || String(e) }, { status: e.status || 500 });
  }
}
