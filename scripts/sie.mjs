/* scripts/sie.mjs — SIE typ 4 ur huvudboken.
 *
 *   npm run sie                           innevarande år, kontroll utan att skriva
 *   npm run sie -- --ar 2026              ett annat år
 *   npm run sie -- --user <uuid>          vems bok, när flera finns
 *   npm run sie -- --skriv                skriv filen
 *
 * OMSKRIVEN 2026-12-13: FILEN ÄR EN UTSKRIFT AV HUVUDBOKEN.
 * Tidigare byggde det här skriptet fram verifikationer i minnet ur kvitton och
 * fakturor — en andra bokföringsmotor över samma data, som redan hade glidit
 * isär från lib/moms.js (fel konton för EU-försäljning, ingen EU/icke-EU-skillnad,
 * ingen hantering av delvis privata köp). Sedan migration 019 finns riktiga
 * verifikationer med nummer i obruten följd i studio_verifikationer.
 * Det en revisor får är nu exakt det som står i boken: samma A-nummer, samma
 * datum, samma rader. Ingenting räknas fram vid export.
 *
 * TRE SAKER SIE-SPECEN ÄR STRÄNG MED
 * 1. FILEN ÄR CP437, INTE UTF-8. "Malmö" i UTF-8 blir "MalmÃ¶" hos mottagaren.
 *    Node saknar CP437-kodare, så det finns en nedan.
 * 2. BELOPP MED PUNKT, datum YYYYMMDD, högst två decimaler.
 * 3. VARJE VERIFIKAT SUMMERAR TILL NOLL. Databasen garanterar det redan
 *    (trg_ver_balans), men skriptet vägrar ändå skriva en obalanserad fil.
 */

import { createHash } from "node:crypto";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import { KONTON } from "../lib/bokforing.js";

/* ── CP437 ────────────────────────────────────────────────────────────────── */
const CP437 = {
  "Ç":128,"ü":129,"é":130,"â":131,"ä":132,"à":133,"å":134,"ç":135,"ê":136,"ë":137,
  "è":138,"ï":139,"î":140,"ì":141,"Ä":142,"Å":143,"É":144,"æ":145,"Æ":146,"ô":147,
  "ö":148,"ò":149,"û":150,"ù":151,"ÿ":152,"Ö":153,"Ü":154,"ø":155,"£":156,"Ø":157,
  "×":158,"ƒ":159,"á":160,"í":161,"ó":162,"ú":163,"ñ":164,"Ñ":165,"ª":166,"º":167,
  "¿":168,"®":169,"¬":170,"½":171,"¼":172,"¡":173,"«":174,"»":175,"ß":225,"µ":230,
  "±":241,"°":248,"·":250,"²":253,"€":63,
};
function toCp437(str) {
  const out = [];
  for (const ch of String(str)) {
    const c = ch.codePointAt(0);
    if (c < 0x80) { out.push(c); continue; }
    const mapped = CP437[ch];
    out.push(mapped == null ? 63 : mapped);   // 63 = "?"
  }
  return Buffer.from(out);
}

/* ── SIE-fält ─────────────────────────────────────────────────────────────── */
const fld = (v) => {
  const s = String(v ?? "");
  if (s === "") return '""';
  const needs = /[\s"{}]/.test(s);
  const esc = s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return needs ? `"${esc}"` : esc;
};
const ymd = (d) => String(d).slice(0, 10).replace(/-/g, "");
/* Öre → krontal med punkt, högst två decimaler, inget tusenavskiljartecken. */
const oreAmt = (ore) => {
  const v = ore / 100;
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
};

/* ── Rendera huvudboken som SIE 4 ─────────────────────────────────────────── */
export function renderSie({ settings, vers, year, programVersion = "2.0" }) {
  const used = new Set();
  const perAccount = {};
  const unbalanced = [];

  for (const v of vers) {
    let sum = 0;
    for (const r of v.rader) {
      used.add(r.konto);
      const a = perAccount[r.konto] || { ore: 0, antal: 0 };
      a.ore += r.belopp_ore; a.antal += 1;
      perAccount[r.konto] = a;
      sum += r.belopp_ore;
    }
    if (sum !== 0) unbalanced.push({ ver: `${v.serie}${v.nummer}`, date: v.datum, text: v.text, diffOre: sum });
  }

  const orgnr = String(settings?.org_nr || settings?.personnummer || "").replace(/\D/g, "");
  const orgFormatted = orgnr.length === 12 ? `${orgnr.slice(2, 8)}-${orgnr.slice(8)}`
                     : orgnr.length === 10 ? `${orgnr.slice(0, 6)}-${orgnr.slice(6)}` : orgnr;

  const L = [];
  L.push(`#FLAGGA 0`);
  L.push(`#PROGRAM ${fld("Nordbok Studio")} ${fld(programVersion)}`);
  L.push(`#FORMAT PC8`);
  L.push(`#GEN ${ymd(new Date().toISOString())}`);
  L.push(`#SIETYP 4`);
  L.push(`#ORGNR ${fld(orgFormatted)}`);
  L.push(`#FNAMN ${fld(settings?.business_name || "")}`);
  if (settings?.address_street) {
    L.push(`#ADRESS ${fld("")} ${fld(settings.address_street)} ${fld(`${settings.address_zip || ""} ${settings.address_city || ""}`.trim())} ${fld(settings.contact_email || "")}`);
  }
  L.push(`#RAR 0 ${year}0101 ${year}1231`);
  L.push(`#KPTYP ${fld("BAS2014")}`);
  L.push(`#VALUTA SEK`);

  for (const acc of [...used].sort()) L.push(`#KONTO ${acc} ${fld(KONTON[acc] || "Konto " + acc)}`);

  for (const v of vers) {
    /* #VER serie nr verdatum text regdatum — registreringsdatumet är ett av de
       fält BFL kräver, och huvudboken har det på riktigt. */
    L.push(`#VER ${v.serie} ${v.nummer} ${ymd(v.datum)} ${fld(v.text)} ${ymd(v.registrerad_at)}`);
    L.push("{");
    for (const r of v.rader) L.push(`\t#TRANS ${r.konto} {} ${oreAmt(r.belopp_ore)}`);
    L.push("}");
  }

  const text = L.join("\r\n") + "\r\n";
  return { text, unbalanced, perAccount, accounts: [...used].sort() };
}

/* ── CLI ──────────────────────────────────────────────────────────────────── */
const isMain = process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]));
if (isMain) {
  const args = process.argv.slice(2);
  const WRITE = args.includes("--skriv");
  const yi = args.indexOf("--ar");
  const year = yi > -1 ? Number(args[yi + 1]) : new Date().getFullYear();
  const ui = args.indexOf("--user");

  const env = {};
  for (const line of (await readFile(new URL("../.env.local", import.meta.url), "utf8")).split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) env[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
  }
  const { createClient } = await import("@supabase/supabase-js");
  const sb = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const dö = (msg) => { console.error(`\n✗ ${msg}\n`); process.exit(1); };

  /* Vems bok. Servicenyckeln ser alla; en fil får bara innehålla en ägares bok. */
  let owner = ui > -1 ? args[ui + 1] : null;
  if (!owner) {
    const { data: agare, error } = await sb.from("studio_verifikationer").select("user_id").limit(1000);
    if (error) dö(`Kunde inte läsa huvudboken: ${error.message}`);
    const unika = [...new Set((agare || []).map((r) => r.user_id))];
    if (unika.length === 0) dö("Huvudboken är tom. Kör npm run bokfor -- --skriv först.");
    if (unika.length > 1) dö(`${unika.length} ägare har verifikationer. Ange vems bok med --user <uuid>.`);
    owner = unika[0];
  }

  const [{ data: settings }, versRes, radRes] = await Promise.all([
    sb.from("studio_settings").select("*").eq("user_id", owner).maybeSingle(),
    sb.from("studio_verifikationer").select("*").eq("user_id", owner)
      .gte("datum", `${year}-01-01`).lte("datum", `${year}-12-31`)
      .order("serie").order("nummer"),
    sb.from("studio_verifikation_rader").select("verifikation_id, rad, konto, belopp_ore").eq("user_id", owner).order("rad"),
  ]);
  if (versRes.error) dö(`verifikationer: ${versRes.error.message}`);
  if (radRes.error) dö(`rader: ${radRes.error.message}`);

  const raderAv = {};
  for (const r of radRes.data || []) (raderAv[r.verifikation_id] = raderAv[r.verifikation_id] || []).push(r);
  const vers = (versRes.data || []).map((v) => ({ ...v, rader: raderAv[v.id] || [] }));

  /* Fullständighetskontroll: underlag i året som inte står i boken. En tyst
     lucka i en bokföringsexport går inte att skilja från en försvunnen affär. */
  const bokfordaKallor = new Set(vers.filter((v) => v.kalla_id).map((v) => `${v.kalla}:${v.kalla_id}`));
  const [invRes, recRes] = await Promise.all([
    sb.from("studio_invoices").select("id, invoice_number, status, paid_at").eq("user_id", owner)
      .gte("paid_at", `${year}-01-01`).lte("paid_at", `${year}-12-31T23:59:59Z`),
    sb.from("studio_receipts").select("id, vendor, receipt_date, status").eq("user_id", owner)
      .gte("receipt_date", `${year}-01-01`).lte("receipt_date", `${year}-12-31`),
  ]);
  const saknas = [];
  for (const i of invRes.data || []) {
    if (i.status === "paid" && !bokfordaKallor.has(`faktura:${i.id}`)) saknas.push(`Faktura ${i.invoice_number}`);
  }
  for (const r of recRes.data || []) {
    if (r.status !== "rejected" && !bokfordaKallor.has(`kvitto:${r.id}`)) saknas.push(`Kvitto ${r.vendor} ${r.receipt_date}`);
  }

  const res = renderSie({ settings, vers, year });

  console.log(`\nNordbök — SIE ${year} ur huvudboken\n`);
  console.log(`  Verifikat        ${vers.length} (${vers[0] ? vers[0].serie + vers[0].nummer + "–" + vers.at(-1).serie + vers.at(-1).nummer : "—"})`);
  console.log(`  Rader            ${(radRes.data || []).length}`);
  console.log(`  Konton           ${res.accounts.length}`);
  console.log(`  Obalanserade     ${res.unbalanced.length}`);
  console.log(`  Ej i boken       ${saknas.length}`);

  if (saknas.length) {
    console.log(`\n  Underlag i ${year} som inte är bokförda — filen är ofullständig tills de är det:`);
    for (const s of saknas.slice(0, 12)) console.log(`    · ${s}`);
    console.log(`  Kör npm run bokfor -- --skriv, och kör sedan exporten igen.`);
  }

  const kontoRader = Object.entries(res.perAccount).sort((a, b) => a[0].localeCompare(b[0]));
  if (kontoRader.length) {
    console.log(`\n  Kontofördelning:`);
    for (const [acc, v] of kontoRader) {
      const belopp = (v.ore / 100).toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, " ");
      console.log(`    ${acc}  ${String(v.antal).padStart(3)} rad${v.antal === 1 ? "" : "er"}  ${belopp.padStart(14)} kr`);
    }
    const catchAll = (res.perAccount["6991"]?.antal || 0) + (res.perAccount["6992"]?.antal || 0);
    const kostnadsrader = kontoRader
      .filter(([a]) => /^[4-7]/.test(a))
      .reduce((s, [, v]) => s + v.antal, 0);
    if (kostnadsrader && catchAll / kostnadsrader > 0.5) {
      console.log(`\n  ! ${catchAll} av ${kostnadsrader} kostnadsrader ligger på 6991/6992 (övriga externa kostnader).`);
      console.log(`    Filen är korrekt men grovhuggen — npm run kontera ger kvittona riktiga konton,`);
      console.log(`    och sedan makuleras och ombokförs raderna.`);
    }
  }

  for (const u of res.unbalanced) console.log(`    ✗ ${u.ver} ${u.date} ${u.text} — diff ${u.diffOre} öre`);
  if (res.unbalanced.length) {
    console.error(`\n✗ ${res.unbalanced.length} verifikat balanserar inte. Ingen fil skrevs.\n`);
    process.exit(2);
  }
  if (!vers.length) dö(`Inga verifikationer för ${year}.`);
  if (!WRITE) {
    console.log(`\n✓ Filen går att skapa. Kör med --skriv för att spara den.\n`);
    process.exit(0);
  }

  const dir = path.join(process.env.HOME || ".", "Nordbok-arkiv");
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, `nordbok-${year}.se`);
  const bytes = toCp437(res.text);
  await writeFile(file, bytes);
  console.log(`\n✓ ${file}`);
  console.log(`  ${bytes.length} byte · CP437 · SHA-256 ${createHash("sha256").update(bytes).digest("hex").slice(0, 16)}\n`);
}
