/* POST /api/bank/sync — "Synka nu" for the signed-in user. */
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase-server";
import { syncConnection } from "@/lib/bank-sync";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST() {
  try {
    const { sb, user } = await requireUser();
    const { data: conns } = await sb.from("studio_bank_connections").select("*").eq("user_id", user.id).not("session_id", "is", null);
    let total = 0; const errors = [];
    for (const c of conns || []) {
      try { total += await syncConnection(sb, c, user.id); }
      catch (e) {
        errors.push(`${c.aspsp_name}: ${e.message}`);
        await sb.from("studio_bank_connections").update({ last_error: String(e.message).slice(0, 300) }).eq("id", c.id);
      }
    }
    return NextResponse.json({ ok: errors.length === 0, inserted: total, errors });
  } catch (e) {
    return NextResponse.json({ error: e.message || String(e) }, { status: e.status || 500 });
  }
}
