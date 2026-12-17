/* app/api/inbox/email/route.js — kvittoinkorgen.
 *
 * Vidarebefordra ett kvitto (Anthropic, Higgsfield, flygbiljett, kundmiddag)
 * till inkorgsadressen, och det landar här: filen sparas, tolkas, och blir en
 * GRANSKNINGSRAD i Kvitton — aldrig en bokning. Appens lag gäller även posten:
 * en OCR-siffra når aldrig böckerna osedd. Människan bekräftar, sedan bokförs.
 *
 * Postmark inbound → POST hit med ?token=NORDBOK_INBOUND_TOKEN. Ingen session:
 * webhooken autentiseras med token och skriver via service-klienten till den
 * användare NORDBOK_INBOX_USER_ID pekar ut.
 */

import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { serviceClient } from "@/lib/supabase-server";
import { harledBehandling } from "@/lib/momsbehandling";
import { sammaKop, valjOriginal } from "@/lib/dubblett";

export const runtime = "nodejs";
export const maxDuration = 60;

const OK_MIME = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);
const MAX_BYTES = 15 * 1024 * 1024;

async function ocr(bytes, mime) {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  const b64 = bytes.toString("base64");
  const block = mime === "application/pdf"
    ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: b64 } }
    : { type: "image", source: { type: "base64", media_type: mime, data: b64 } };
  const prompt = `Du är en bokföringsassistent för svensk enskild firma. Extrahera från detta kvitto och svara ENDAST med strikt JSON:
{"vendor":"<leverantör>","receipt_date":"YYYY-MM-DD","total":<tal>,"vat_amount":<tal|null>,"vat_rate":<25|12|6|0|null>,"currency":"<ISO>","category":"<svensk kategori>","description":"<kort sammanfattning>","document_kind":"<faktura|kvitto>","document_number":"<fakturanummer/kvittonummer exakt, annars null>","references_document":"<nummer på ett annat dokument underlaget hänvisar till, annars null>","service_period":"<den period köpet avser, exakt som den står, annars null>","seller_vat_number":"<säljarens momsnummer exakt som det står, annars null>","seller_country":"<ISO-2 ur säljarens adress>","reverse_charge_note":<true|false>,"kind":"<tjanst|vara>","confidence":<0.0-1.0>}
Momsnumret ska skrivas av tecken för tecken med sitt landsprefix — ett irländskt bolag kan fakturera under svenskt nummer, och prefixet är det som avgör. Hitta aldrig på ett nummer som inte står där; skriv null.
reverse_charge_note är true bara om underlaget uttryckligen nämner omvänd betalningsskyldighet, reverse charge eller artikel 196.
kind är "vara" för fysiska varor som skickas, annars "tjanst".
document_kind är "faktura" för en faktura eller invoice, "kvitto" för ett betalkvitto eller receipt.
Okänt fält = null. Ingen text utanför JSON.`;
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model: "claude-haiku-4-5-20251001", max_tokens: 500,
      messages: [{ role: "user", content: [block, { type: "text", text: prompt }] }] }),
  });
  if (!r.ok) throw new Error(`anthropic ${r.status}`);
  const j = await r.json();
  const txt = j.content?.map((c) => c.text || "").join("") || "";
  const m = txt.match(/\{[\s\S]*\}/);
  return m ? JSON.parse(m[0]) : null;
}

export async function POST(req) {
  try {
    const token = new URL(req.url).searchParams.get("token");
    if (!process.env.NORDBOK_INBOUND_TOKEN || token !== process.env.NORDBOK_INBOUND_TOKEN) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }
    const userId = process.env.NORDBOK_INBOX_USER_ID;
    if (!userId) return NextResponse.json({ error: "NORDBOK_INBOX_USER_ID saknas" }, { status: 500 });

    const sb = serviceClient();
    let body;
    try { body = await req.json(); } catch { return NextResponse.json({ error: "ogiltig JSON" }, { status: 400 }); }

    const from = body.FromFull?.Email || body.From || "okänd avsändare";
    const fromName = body.FromFull?.Name || "";
    const subject = String(body.Subject || "").slice(0, 160);
    const atts = (body.Attachments || []).filter((a) => a?.Content && OK_MIME.has(a.ContentType));

    const created = [], skipped = [];
    for (const a of atts) {
      const bytes = Buffer.from(a.Content, "base64");
      if (bytes.length > MAX_BYTES) { skipped.push(`${a.Name}: över 15 MB`); continue; }

      const hash = createHash("sha256").update(bytes).digest("hex");
      const { data: dup } = await sb.from("studio_receipts").select("id").eq("user_id", userId).eq("file_hash", hash).maybeSingle();
      if (dup) { skipped.push(`${a.Name}: dubblett av befintligt kvitto`); continue; }

      const safe = String(a.Name || "kvitto").replace(/[^\w.\-åäöÅÄÖ]/g, "_").slice(0, 80);
      const path = `${userId}/inbox/${hash.slice(0, 16)}-${safe}`;
      const up = await sb.storage.from("studio-receipts").upload(path, bytes, { contentType: a.ContentType, upsert: true });
      if (up.error) { skipped.push(`${a.Name}: ${up.error.message}`); continue; }

      let sug = null;
      try { sug = await ocr(bytes, a.ContentType); }
      catch (e) { console.error("[inbox] tolkning misslyckades:", e.message); }

      /* Momsbehandlingen härleds av lib/momsbehandling.js, aldrig av tolkningen
         själv: modellen läser vad som står, regeln avgör vad det betyder. Blir
         behandlingen null stannar fältet tomt och skälet skrivs ut — en tom ruta
         med en förklaring är ärlig, en gissning är det inte. */
      const beh = harledBehandling({
        saljarMomsnummer: sug?.seller_vat_number,
        land: sug?.seller_country,
        momsbelopp: sug?.vat_amount,
        momssats: sug?.vat_rate,
        slag: sug?.kind,
        omvandNotis: sug?.reverse_charge_note === true,
      });

      /* Omvänd betalningsskyldighet betyder att leverantören inte debiterat moms.
         granskaKvitto vägrar raden om båda påstås samtidigt, så nollan skrivs
         explicit i stället för att lämnas tom. */
      const omvand = beh.behandling === "rc_eu" || beh.behandling === "rc_non_eu";
      const momsbelopp = omvand ? 0 : (sug?.vat_amount ?? null);

      /* Samma köp kan komma in som två olika filer — Anthropic skickar både
         faktura och kvitto för en och samma dragning, och hashen skiljer dem åt.
         lib/dubblett.js avgör om något BINDER dem till samma transaktion; samma
         belopp samma dag räcker inte, för två likadana köp förekommer på riktigt.
         Hör de ihop raderas ingenting: den ena raden pekas på den andra, så båda
         filerna står kvar som underlag men bara ett köp bokförs. */
      let dubblettNot = null, pekaPa = null, flyttaOriginal = null;
      if (sug?.total != null && sug?.receipt_date && sug?.vendor) {
        const { data: kandidater } = await sb.from("studio_receipts")
          .select("id, vendor, total, currency, receipt_date, document_kind, document_number, references_document, service_period, file_name, created_at, duplicate_of")
          .eq("user_id", userId).eq("receipt_date", sug.receipt_date)
          .eq("total", sug.total).is("duplicate_of", null)
          .limit(20);
        const ny = { ...sug, currency: sug.currency, created_at: new Date().toISOString() };
        for (const k of kandidater || []) {
          const dom = sammaKop(ny, k);
          if (!dom.samma) continue;
          /* Fakturan är den bokförda raden: den bär momsuppgifterna och notisen om
             omvänd betalningsskyldighet. Är det nya underlaget fakturan tar den över
             som original — men bara om inget redan pekar på det gamla, annars skulle
             kedjan dölja ett underlag (spärras av triggern i 022). */
          const original = valjOriginal(ny, k);
          if (original === ny) {
            const { count } = await sb.from("studio_receipts")
              .select("id", { count: "exact", head: true })
              .eq("user_id", userId).eq("duplicate_of", k.id);
            if (!count) { flyttaOriginal = k.id; dubblettNot = `Samma köp som ${k.file_name || "ett tidigare underlag"} (${dom.skal}). Den här fakturan är den bokförda raden; det andra underlaget ligger kvar som bilaga.`; break; }
          }
          pekaPa = k.id;
          dubblettNot = `Annat underlag för samma köp som ${k.file_name || "en tidigare rad"} (${dom.skal}) — bokförs på den raden, inte här.`;
          break;
        }
      }

      const momsnot = [beh.skal ? `Momsbehandling: ${beh.skal}.` : null, beh.varning, dubblettNot]
        .filter(Boolean).join(" ");

      const { data: nyRad, error: insErr } = await sb.from("studio_receipts").insert({
        user_id: userId, status: "review", source: "email-inbox",
        vendor: sug?.vendor || fromName || from,
        receipt_date: sug?.receipt_date || null,
        total: sug?.total ?? null, vat_amount: momsbelopp, vat_rate: sug?.vat_rate ?? null,
        currency: sug?.currency || null, category: sug?.category || null,
        vat_treatment: beh.behandling,
        is_deductible: beh.behandling !== "oss_non_ded",
        duplicate_of: pekaPa,
        document_kind: sug?.document_kind || null,
        document_number: sug?.document_number || null,
        references_document: sug?.references_document || null,
        service_period: sug?.service_period || null,
        description: [sug?.description, `Via e-post från ${from}${subject ? " · " + subject : ""}`, momsnot]
          .filter(Boolean).join(" — "),
        storage_path: path, ocr_confidence: sug?.confidence ?? null,
        file_hash: hash, file_mime: a.ContentType, file_size: bytes.length, file_name: safe,
        uploaded_at: new Date().toISOString(),
      }).select("id").maybeSingle();
      const nyId = nyRad?.id || null;
      if (insErr) { skipped.push(`${a.Name}: ${insErr.message}`); continue; }

      /* Det nya underlaget är fakturan: peka den gamla raden hit i stället. */
      if (flyttaOriginal && nyId) {
        const { error: flyttErr } = await sb.from("studio_receipts")
          .update({ duplicate_of: nyId }).eq("id", flyttaOriginal).eq("user_id", userId);
        if (flyttErr) console.error("[inbox] kunde inte flytta originalet:", flyttErr.message);
      }
      created.push(safe);
    }

    /* Mejl helt utan läsbar bilaga: en stubbe i granskningskön i stället för
       tystnad — ett vidarebefordrat kvitto får aldrig försvinna spårlöst. */
    if (!created.length && !atts.length) {
      await sb.from("studio_receipts").insert({
        user_id: userId, status: "review", source: "email-inbox",
        vendor: fromName || from,
        description: `E-post utan läsbar bilaga${subject ? " · " + subject : ""} — öppna mejlet och lägg in kvittot för hand.`,
        uploaded_at: new Date().toISOString(),
      });
    }

    return NextResponse.json({ ok: true, created: created.length, skipped });
  } catch (e) {
    console.error("[inbox]", e);
    return NextResponse.json({ error: e.message || String(e) }, { status: 500 });
  }
}
