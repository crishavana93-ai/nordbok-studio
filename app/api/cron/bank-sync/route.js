/* Vercel cron, daily: sync every live connection. Guarded like the other crons. */
import { NextResponse } from "next/server";
import { serviceClient } from "@/lib/supabase-server";
import { authorizeCron } from "@/lib/cron-auth";
import { syncConnection } from "@/lib/bank-sync";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function GET(req) {
  const guard = authorizeCron(req);
  if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
  const sb = serviceClient();
  const { data: conns } = await sb.from("studio_bank_connections").select("*").not("session_id", "is", null);
  const out = [];
  for (const c of conns || []) {
    if (c.valid_until && new Date(c.valid_until) < new Date()) { out.push({ id: c.id, skipped: "consent expired" }); continue; }
    try { out.push({ id: c.id, inserted: await syncConnection(sb, c, c.user_id) }); }
    catch (e) {
      out.push({ id: c.id, error: e.message });
      await sb.from("studio_bank_connections").update({ last_error: String(e.message).slice(0, 300) }).eq("id", c.id);
    }
  }
  return NextResponse.json({ ok: true, results: out });
}
