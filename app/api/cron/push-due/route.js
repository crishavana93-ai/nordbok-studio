import { NextResponse } from "next/server";
export const runtime = "nodejs";   // node:crypto for the constant-time compare
import { serviceClient } from "@/lib/supabase-server";
import { authorizeCron } from "@/lib/cron-auth";
import { momsStatus } from "@/lib/moms-status";
import { momsNotiser } from "@/lib/moms-notis";

/** Daily 07:00 UTC cron. For every user with push_enabled, find tasks due
 *  in the next 1 day that haven't been notified yet, and send a Web Push.
 *
 *  Web Push from server side traditionally needs the `web-push` npm package
 *  for VAPID signing. To keep our dependency surface minimal, we use the
 *  Web Crypto API directly — but to keep this file simple we delegate the
 *  actual signing to a small dynamic import. If `web-push` isn't installed,
 *  we no-op gracefully so the absence of the package never breaks builds.  */
export async function GET(req) {
  const guard = authorizeCron(req);
  if (!guard.ok) {
    if (guard.status === 503) console.error("[cron] " + guard.error);
    return NextResponse.json({ error: guard.error }, { status: guard.status });
  }

  if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) {
    return NextResponse.json({ ok: true, skipped: "VAPID keys not configured" });
  }

  let webpush;
  try { webpush = (await import("web-push")).default; }
  catch { return NextResponse.json({ ok: true, skipped: "web-push package not installed" }); }

  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT || "mailto:hello@turquinostudios.com",
    process.env.VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY,
  );

  const sb = serviceClient();
  const now = new Date();
  const horizon = new Date(now.getTime() + 24 * 3600 * 1000).toISOString();

  const { data: prefs } = await sb.from("studio_notif_prefs").select("user_id, webpush_subscription").eq("push_enabled", true);
  const sent = [];
  const momsSkickade = [];

  /* Om en prenumeration har gått ut städas den bort — samma hantering som för
     uppgiftsnotiserna nedan, men den behövs på båda ställena. */
  const slutaPrenumerera = async (userId) =>
    sb.from("studio_notif_prefs")
      .update({ push_enabled: false, webpush_subscription: null })
      .eq("user_id", userId);

  /* ── Momsdeklarationens nedräkning ─────────────────────────────────────────
     Styrelsens dom 18 dec: det här är telefonens uppgift. Vad som får sägas
     avgörs av lib/moms-notis.js — aldrig här — och varje notis går en gång,
     spärrad av unikt index på (user_id, nyckel, kanal) i migration 023. */
  for (const p of prefs || []) {
    if (!p.webpush_subscription?.endpoint) continue;

    const { data: settings } = await sb.from("studio_settings")
      .select("vat_registered_from, vat_dereg_from, vat_period_type, vat_eu_trade, vat_large_turnover")
      .eq("user_id", p.user_id).maybeSingle();
    if (!settings?.vat_registered_from || !settings?.vat_period_type) continue;

    const { data: lamnade } = await sb.from("studio_moms_perioder")
      .select("period_key, lamnad_at, belopp").eq("user_id", p.user_id);

    const status = momsStatus({
      registreradFrom: settings.vat_registered_from,
      avregistreradFrom: settings.vat_dereg_from,
      /* momsStatus vill ha YYYY-MM-DD, inte ett Date. Utan den här raden
         kastar den på första användaren och hela loopen dör tyst i cronen. */
      idag: new Date().toISOString().slice(0, 10),
      periodTyp: settings.vat_period_type,
      euHandel: !!settings.vat_eu_trade,
      storOmsattning: !!settings.vat_large_turnover,
      lamnade: lamnade || [],
    });

    /* Siffran i notisen måste vara sann. Den räknas, den antas inte. */
    const kommande = (status.perioder || []).find(
      (x) => x.dagar_till_deadline >= 0 && x.status !== "lämnad"
    );
    let okategoriserade = 0;
    if (kommande) {
      /* Appens egen definition av en rad som inte är hanterad, samma som
         hem-sidan, briefen och assistenten använder: en utbetalning utan
         vare sig kvitto eller faktura kopplad. Kolumnen `category` på
         studio_bank_tx skrivs aldrig av någon kodväg — den är null på
         samtliga rader, så ett antal räknat på den hade varit en siffra
         som aldrig kunde sjunka hur mycket arbete som än gjordes. */
      const { count } = await sb.from("studio_bank_tx")
        .select("id", { count: "exact", head: true })
        .eq("user_id", p.user_id)
        .lt("amount", 0)
        .is("matched_receipt", null).is("matched_invoice", null)
        .gte("tx_date", kommande.start).lte("tx_date", kommande.end);
      okategoriserade = count || 0;
    }

    for (const n of momsNotiser({ status, okategoriserade })) {
      /* Unikt index gör dubbelutskick omöjligt; vi skriver FÖRE utskicket så
         att ett krasch mitt i hellre tappar en notis än skickar den två gånger. */
      const { error: dupErr } = await sb.from("studio_notiser").insert({
        user_id: p.user_id, nyckel: n.nyckel, kanal: "webpush",
        titel: n.titel, text: n.text,
      });
      if (dupErr) continue;

      try {
        await webpush.sendNotification(
          p.webpush_subscription,
          JSON.stringify({ title: n.titel, body: n.text, url: n.url }),
        );
        momsSkickade.push(n.nyckel);
      } catch (e) {
        if (e.statusCode === 410 || e.statusCode === 404) await slutaPrenumerera(p.user_id);
      }
    }
  }
  for (const p of prefs || []) {
    if (!p.webpush_subscription?.endpoint) continue;

    const { data: tasks } = await sb.from("studio_tasks")
      .select("id, title, due_at, priority")
      .eq("user_id", p.user_id)
      .eq("status", "open")
      .lte("due_at", horizon)
      .is("notified_at", null);
    if (!tasks?.length) continue;

    for (const t of tasks) {
      const payload = JSON.stringify({
        title: t.priority === "high" ? "🔴 " + t.title : t.title,
        body: `Förfaller ${new Date(t.due_at).toLocaleString("sv-SE")}`,
        url: "/deadlines",
      });
      try {
        await webpush.sendNotification(p.webpush_subscription, payload);
        await sb.from("studio_tasks").update({ notified_at: new Date().toISOString() }).eq("id", t.id);
        sent.push(t.id);
      } catch (e) {
        // Subscription expired/invalid — clear it
        if (e.statusCode === 410 || e.statusCode === 404) {
          await sb.from("studio_notif_prefs").update({ push_enabled: false, webpush_subscription: null }).eq("user_id", p.user_id);
        }
      }
    }
  }
  return NextResponse.json({ ok: true, sent, moms: momsSkickade });
}
