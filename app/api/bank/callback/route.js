/* GET /api/bank/callback?code=…&state=… — Revolut sends the user back here.
   Exchange the code for a session, store the accounts, run the first sync,
   then land on Pengar. */
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/supabase-server";
import { eb } from "@/lib/enablebanking";
import { syncConnection } from "@/lib/bank-sync";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(req) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const back = (q) => NextResponse.redirect(new URL(`/bank?${q}`, url.origin));
  if (!code || !state) return back("koppling=avbruten");

  try {
    const { sb, user } = await requireUser();
    const { data: conn } = await sb.from("studio_bank_connections")
      .select("*").eq("user_id", user.id).eq("state", state).maybeSingle();
    if (!conn) return back("koppling=okand");

    const s = await eb.createSession(code);
    const accounts = (s.accounts || []).map((a) => ({
      uid: a.uid, name: a.name || null, iban: a.account_id?.iban || null, currency: a.currency || null,
    }));
    await sb.from("studio_bank_connections").update({
      session_id: s.session_id, valid_until: s.access?.valid_until || null, accounts, last_error: null,
    }).eq("id", conn.id);

    const n = await syncConnection(sb, { ...conn, session_id: s.session_id, accounts }, user.id);
    return back(`koppling=klar&nya=${n}`);
  } catch (e) {
    return back(`koppling=fel&msg=${encodeURIComponent(String(e.message || e).slice(0, 160))}`);
  }
}
