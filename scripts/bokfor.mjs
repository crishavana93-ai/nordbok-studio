#!/usr/bin/env node
/* ═══════════════════════════════════════════════════════════════════════════
   bokfor.mjs — för in kvitton och fakturor i huvudboken
   ───────────────────────────────────────────────────────────────────────────
     npm run bokfor                    kontroll, skriver ingenting
     npm run bokfor -- --ar 2025       ett annat år
     npm run bokfor -- --skriv         bokför (kräver migration 019)

   Kontrollen gör tre saker innan något skrivs:
     1. kör lib/bokforing.js över alla underlag och visar vad som inte går att
        bokföra, och varför
     2. räknar momsrutorna ur verifikationerna och jämför dem, kvartal för
        kvartal, med lib/moms.js — samma siffror som /moms visar i dag
     3. jämför med det som faktiskt lämnats till Skatteverket
        (studio_moms_perioder), när det finns

   Skrivningen går via bokfor() i databasen: nummer, balans och låsning
   kontrolleras där, inte här. Samma underlag två gånger gör ingenting —
   idempotensnyckeln är kvitto:<id> / faktura:<id>. Har ett underlag ändrats
   sedan det bokfördes säger svaret det, och då ska verifikationen makuleras
   och bokföras om — det gör inte det här skriptet på eget bevåg.
   ═══════════════════════════════════════════════════════════════════════════ */

import { readFile } from "node:fs/promises";
import { bokforUnderlag, rutorUrVerifikationer, KONTON } from "../lib/bokforing.js";
import { computeMoms, quartersOf } from "../lib/moms.js";
import { withinPeriod } from "../lib/tid.js";

const args = process.argv.slice(2);
const SKRIV = args.includes("--skriv");
const ai = args.indexOf("--ar");
const AR = ai > -1 ? Number(args[ai + 1]) : new Date().getFullYear();
const ui = args.indexOf("--user");

const env = {};
for (const line of (await readFile(new URL("../.env.local", import.meta.url), "utf8")).split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m) env[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
}
const { createClient } = await import("@supabase/supabase-js");
const sb = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

const kr = (n) => Number(n).toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, " ");
const dö = (msg) => { console.error(`\n✗ ${msg}\n`); process.exit(1); };

/* ── Vems bok ─────────────────────────────────────────────────────────────── */
const { data: allaSettings, error: es } = await sb.from("studio_settings").select("*");
if (es) dö(`Kunde inte läsa inställningar: ${es.message}`);
let settings;
if (ui > -1) settings = allaSettings.find((s) => s.user_id === args[ui + 1]);
else if (allaSettings.length === 1) settings = allaSettings[0];
else dö(`${allaSettings.length} användare har inställningar. Ange vem med --user <uuid>.`);
if (!settings) dö("Hittade ingen sådan användare.");
const userId = settings.user_id;

/* ── Underlag ─────────────────────────────────────────────────────────────── */
const [invRes, recRes, perRes] = await Promise.all([
  sb.from("studio_invoices").select("*, studio_clients(name, country_code)").eq("user_id", userId),
  sb.from("studio_receipts").select("*").eq("user_id", userId),
  sb.from("studio_moms_perioder").select("*").eq("user_id", userId),
]);
for (const [n, r] of [["studio_invoices", invRes], ["studio_receipts", recRes]]) {
  if (r.error) dö(`Kunde inte läsa ${n}: ${r.error.message}`);
}
const invoices = (invRes.data || []).map((i) => ({
  ...i, client_name: i.studio_clients?.name, buyer_country: i.studio_clients?.country_code || "SE",
}));
const receipts = recRes.data || [];
const lamnade = perRes.error ? [] : (perRes.data || []);

const { vers, utelamnade, varningar, obalanserade } = bokforUnderlag({ invoices, receipts, settings });
const arets = vers.filter((v) => v.datum.startsWith(String(AR)));

console.log(`\nNordbök — huvudbok ${AR}\n`);
console.log(`  Underlag          ${invoices.length} fakturor · ${receipts.length} kvitton (alla år)`);
console.log(`  Verifikationer    ${arets.length} för ${AR} · ${vers.length} totalt`);
console.log(`  Ej bokförda       ${utelamnade.length}`);
console.log(`  Obalanserade      ${obalanserade.length}`);

if (utelamnade.length) {
  console.log(`\n  Bokförs inte:`);
  for (const u of utelamnade) console.log(`    ${u.allvarlig ? "✗" : "·"} ${u.kind} ${u.label} — ${u.skal}`);
  const allvarliga = utelamnade.filter((u) => u.allvarlig).length;
  if (allvarliga) console.log(`\n  ${allvarliga} av dem borde komma med. Rätta underlaget och kör igen.`);
}
if (varningar.length) {
  console.log(`\n  Att kontrollera:`);
  for (const w of [...new Set(varningar)]) console.log(`    ! ${w}`);
}
for (const o of obalanserade) console.log(`    ✗ ${o.datum} ${o.text} — ${o.diff} öre`);

/* ── Kontofördelning ──────────────────────────────────────────────────────── */
const perKonto = {};
for (const v of arets) for (const r of v.rader) perKonto[r.konto] = (perKonto[r.konto] || 0) + r.ore;
console.log(`\n  Saldon ${AR}:`);
for (const k of Object.keys(perKonto).sort()) {
  console.log(`    ${k}  ${(KONTON[k] || "").padEnd(48).slice(0, 48)} ${kr(perKonto[k] / 100).padStart(14)} kr`);
}
const samling = (perKonto["6991"] ? 1 : 0) + (perKonto["6992"] ? 1 : 0);
if (samling) console.log(`    (6991/6992 är samlingskonton — npm run kontera ger kvittona riktiga konton.)`);

/* ── Momsen: huvudboken mot lib/moms.js mot det som lämnats ──────────────── */
console.log(`\n  Moms per kvartal — huvudbok / lib/moms.js / lämnat:`);
let avvikelser = 0;
for (const q of quartersOf(AR)) {
  const qInv = invoices.filter((i) => withinPeriod(i.paid_at, q.start, q.end));
  const qRc = receipts.filter((r) => r.receipt_date && r.receipt_date >= q.start && r.receipt_date <= q.end);
  const motor = computeMoms({ invoices: qInv, receipts: qRc, period: q });
  const hb = rutorUrVerifikationer(vers, { from: q.start, to: q.end });
  const lamnad = lamnade.find((p) => p.period_key === q.key || p.period_key === `${AR}-Q${q.key.slice(-1)}`);

  const lamTxt = lamnad?.belopp != null ? `${kr(lamnad.belopp)} kr` : "—";
  const lika = Object.keys(hb).every((k) => Math.abs(hb[k] - (motor.rutor[k] || 0)) < 0.005);
  console.log(`    ${q.label}   ruta 49: ${kr(hb.r49).padStart(10)} / ${kr(motor.rutor.r49).padStart(10)} / ${lamTxt.padStart(12)}   ${lika ? "✓" : "≠"}`);
  if (!lika) {
    avvikelser++;
    for (const k of Object.keys(hb)) {
      const d = hb[k] - (motor.rutor[k] || 0);
      if (Math.abs(d) >= 0.005) console.log(`        ${k}: huvudbok ${kr(hb[k])}  moms.js ${kr(motor.rutor[k] || 0)}`);
    }
  }
  if (lamnad?.belopp != null && Math.abs(Number(lamnad.belopp) - Math.round(hb.r49)) >= 1) {
    console.log(`        ! Lämnat ${kr(lamnad.belopp)} kr, huvudboken ger ${kr(Math.round(hb.r49))} kr.`);
  }
}
if (avvikelser) {
  console.log(`\n  Där huvudbok och moms.js skiljer sig har en av dem fel. Kända skillnader, där huvudboken har rätt:`);
  console.log(`    · moms på kvitton före momsregistreringen: moms.js drar av den, huvudboken gör det inte`);
  console.log(`    · avvisade kvitton (status rejected) räknas inte i huvudboken`);
  console.log(`    · EUR-faktura med sparad momsuppdelning: moms.js läser beloppen i euro`);
  console.log(`    · 0 %-rad på svensk faktura: moms.js ruta 05, huvudboken ruta 42`);
  console.log(`    · omvänd moms på kvitto som ändå bär moms: moms.js räknar den, huvudboken vägrar`);
}

/* ── Skriv ────────────────────────────────────────────────────────────────── */
if (!SKRIV) {
  console.log(`\n✓ Ingenting skrevs. Kör med --skriv för att bokföra ${arets.length} verifikationer för ${AR}.\n`);
  process.exit(0);
}
if (obalanserade.length) dö("Obalanserade verifikationer — ingenting skrevs.");

let nya = 0, fanns = 0, andrade = [], fel = 0;
for (const v of arets) {
  const { data, error } = await sb.rpc("bokfor", { p_ver: v, p_user: userId, p_efterregistrering: true });
  if (error) {
    fel++;
    console.error(`  ✗ ${v.datum} ${v.text}: ${error.message}`);
    if (/function .*bokfor|does not exist/i.test(error.message)) dö("bokfor() finns inte. Kör migration 019 först.");
    continue;
  }
  if (data.ny) nya++; else fanns++;
  if (data.andrad) andrade.push(`${data.serie}${data.nummer} ${v.datum} ${v.text}`);
}
console.log(`\n✓ ${nya} bokförda, ${fanns} fanns redan${fel ? `, ${fel} misslyckades` : ""}.`);
if (andrade.length) {
  console.log(`\n  Underlaget har ändrats sedan de här bokfördes — makulera och bokför om:`);
  for (const a of andrade) console.log(`    ${a}`);
}
console.log();
if (fel) process.exit(1);
