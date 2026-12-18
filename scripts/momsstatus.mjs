#!/usr/bin/env node
/* ═══════════════════════════════════════════════════════════════════════════
   momsstatus.mjs — vilka momsperioder som är lämnade och vilka som inte är det

     npm run momsstatus
     npm run momsstatus -- --lamnad 2026-Q2 --belopp -430,50 --datum 2026-08-14
     npm run momsstatus -- --angra 2026-Q2

   Skriver ingenting utan --lamnad eller --angra.

   Att markera en period som lämnad här ersätter inte att lämna den hos
   Skatteverket. Det är en anteckning om att du gjort det, så att appen slutar
   påminna — och så att den kan påminna när du inte har.
   ═══════════════════════════════════════════════════════════════════════════ */

import { readFile } from "node:fs/promises";
import { momsStatus, deadlineFor, kvartal, manad, helar,
         FORSENINGSAVGIFT, FORSENINGSAVGIFT_LAGRUM } from "../lib/moms-status.js";

const kr = (n) =>
  (n == null ? "—" :
    Math.abs(Number(n)).toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, " ")
    + " kr" + (Number(n) < 0 ? " tillbaka" : ""));

const MARK = { "lämnad": "✓", "oregistrerad": "?", "brådskande": "!", "öppen": "·", "pågående": "…" };
const NAMN = { manad: "månadsvis", kvartal: "kvartalsvis", helar: "helår" };

const args = process.argv.slice(2);
const flagga = (n) => { const i = args.indexOf(n); return i > -1 ? args[i + 1] : null; };
const LAMNAD = flagga("--lamnad");
const ANGRA = flagga("--angra");
const BELOPP = flagga("--belopp");
/* lamnad_at defaultar till now(). Utan det här skulle en deklaration som
   lämnades 21 augusti registreras som lämnad den dag någon råkade köra
   skriptet — och migration 015 kallar själv en inlämning "en händelse med ett
   datum". Fel datum är en liten lögn av precis det slag kvällens arbete tog
   bort. --datum YYYY-MM-DD sätter det riktiga. */
const DATUM = flagga("--datum");

/** "2026-Q2" | "2026-04" | "2026" → periodobjekt, eller null. */
function tolkaPeriod(key) {
  let m;
  if ((m = /^(\d{4})-Q([1-4])$/.exec(key))) return kvartal(+m[1], +m[2]);
  if ((m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(key))) return manad(+m[1], +m[2]);
  if ((m = /^(\d{4})$/.exec(key))) return helar(+m[1]);
  return null;
}

const env = {};
for (const rad of (await readFile(new URL("../.env.local", import.meta.url), "utf8")).split("\n")) {
  const m = rad.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m) env[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
}
const { createClient } = await import("@supabase/supabase-js");
const sb = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

/* Vems bok. Tidigare stod här .limit(1).maybeSingle() utan user-filter. Databasen
   har inställningar för tre användare — två kvar från uppstarten i april — så
   skriptet läste en godtycklig rad. Den som kom först saknade vat_period_type,
   och svaret blev "redovisningsperioden är okänd" trots att din står på kvartal.
   Värre: --lamnad och --angra scopar på settings.user_id, så en markering hade
   hamnat på FEL användares moms. Samma mönster som scripts/bokfor.mjs: finns
   flera, gissa inte — fråga. */
const { data: allaSettings, error: e1 } = await sb.from("studio_settings").select("*");
if (e1) { console.error(`\n✗ Kunde inte läsa inställningarna: ${e1.message}\n`); process.exit(1); }
const iu = args.indexOf("--user");
let settings;
if (iu > -1) settings = (allaSettings || []).find((s) => s.user_id === args[iu + 1]);
else if ((allaSettings || []).length === 1) settings = allaSettings[0];
else {
  console.error(`\n✗ ${(allaSettings || []).length} användare har inställningar. Ange vem med --user <uuid>:`);
  for (const s of allaSettings || []) console.error(`    ${s.user_id}  ${s.business_name || "(namnlös)"}`);
  console.error();
  process.exit(1);
}
if (!settings) { console.error("\n✗ Hittade ingen sådan användare.\n"); process.exit(1); }

const opts = {
  euHandel: !!settings?.vat_eu_trade,
  storOmsattning: !!settings?.vat_large_turnover,
};

/* ── Skriva ──────────────────────────────────────────────────────────────── */
if (ANGRA) {
  const { error } = await sb.from("studio_moms_perioder").delete()
    .eq("period_key", ANGRA).eq("user_id", settings.user_id);
  if (error) { console.error(`\n✗ ${error.message}\n`); process.exit(1); }
  console.log(`\n✓ ${ANGRA} är inte längre markerad som lämnad.\n`);
}

if (LAMNAD) {
  const p = tolkaPeriod(LAMNAD);
  if (!p) { console.error(`\n✗ Ange perioden som 2026-Q2, 2026-04 eller 2026.\n`); process.exit(1); }
  if (DATUM != null && !/^\d{4}-\d{2}-\d{2}$/.test(DATUM)) {
    console.error(`\n✗ Ange datumet som YYYY-MM-DD, till exempel --datum 2026-08-21.\n`);
    process.exit(1);
  }
  const { error } = await sb.from("studio_moms_perioder").insert({
    user_id: settings.user_id,
    period_key: p.key,
    period_start: p.start,
    period_end: p.end,
    deadline: deadlineFor(p, opts),
    belopp: BELOPP == null ? null : Number(String(BELOPP).replace(",", ".")),
    ...(DATUM ? { lamnad_at: `${DATUM}T12:00:00Z` } : {}),
  }).select("period_key").maybeSingle();
  if (error) {
    console.error(`\n✗ ${error.message}`);
    if (String(error.message).includes("duplicate")) {
      console.error(`  ${p.key} är redan markerad som lämnad. Kör --angra ${p.key} först om det var fel.`);
    }
    console.error();
    process.exit(1);
  }
  console.log(`\n✓ ${p.key} markerad som lämnad${DATUM ? ` ${DATUM}` : ""}${BELOPP != null ? ` · ${kr(Number(String(BELOPP).replace(",", ".")))}` : ""}.\n`);
}

/* ── Läsa och visa ───────────────────────────────────────────────────────── */
const { data: lamnade, error: e2 } = await sb.from("studio_moms_perioder")
  .select("*").eq("user_id", settings.user_id).order("period_start");
if (e2) {
  console.error(`\n✗ Kunde inte läsa momsperioderna: ${e2.message}`);
  console.error(`  Har migration 015_moms_perioder.sql körts?\n`);
  process.exit(1);
}

const s = momsStatus({
  registreradFrom: settings?.vat_registered_from,
  avregistreradFrom: settings?.vat_dereg_from,
  periodTyp: settings?.vat_period_type,
  idag: new Date().toISOString().slice(0, 10),
  lamnade: lamnade || [],
  ...opts,
});

console.log(`\nMomsdeklarationer — ${settings?.business_name || "verksamheten"}\n`);

if (s.saknarRegistreringsdatum) {
  console.log("  ✗ Momsregistreringsdatum saknas. Kör migration 014.");
  console.log("    Utan det går det inte att veta vilken period som var den första.\n");
  process.exit(1);
}

/* Det viktigaste felmeddelandet i filen: hellre tyst än rödmålad gissning. */
if (s.saknarPeriodTyp || s.okandPeriodTyp) {
  console.log(`  Registrerad för moms från ${settings.vat_registered_from}.\n`);
  console.log("  ? Redovisningsperioden är okänd, så ingen deadline kan räknas ut.");
  console.log("    Den står på momsregistreringsbeviset under \"Redovisningsperiod\".");
  console.log("    Samma dag och samma data ger helt olika besked beroende på vilken");
  console.log("    det är, så appen gissar inte.\n");
  console.log("    Sätt den i Supabase SQL editor:\n");
  console.log("      update studio_settings set vat_period_type = 'helar';   -- eller 'kvartal' / 'manad'");
  console.log("      update studio_settings set vat_eu_trade = true;         -- bara om du lämnar periodisk sammanställning\n");
  process.exit(0);
}

console.log(`  Registrerad för moms från ${settings.vat_registered_from} · ${NAMN[s.periodTyp] || s.periodTyp}`);
if (s.periodTyp === "helar") console.log(`  EU-handel: ${opts.euHandel ? "ja — deklaration 26 februari" : "nej — deklaration 12 maj året efter"}`);
console.log();

for (const p of s.perioder) {
  const svans =
    p.status === "oregistrerad" ? `deadline passerad för ${p.dagar_forsenad} dagar sedan · ingen inlämning registrerad`
    : p.status === "brådskande" ? `${p.dagar_till_deadline} dagar kvar`
    : p.status === "lämnad" ? `${String(p.lamnad_at).slice(0, 10)}${p.belopp != null ? " · " + kr(p.belopp) : ""}`
    : "";
  console.log(
    ` ${MARK[p.status] || " "} ` +
    p.key.padEnd(9) +
    `${p.start} – ${p.end}`.padEnd(26) +
    `senast ${p.deadline}`.padEnd(19) +
    p.status.padEnd(14) +
    svans
  );
}

if (s.oregistrerade.length) {
  const avgift = s.oregistrerade.reduce((a, p) => a + p.avgift_om_oredovisad, 0);
  const flera = s.oregistrerade.length !== 1;
  console.log(`\n  ? ${s.oregistrerade.length} period${flera ? "er" : ""} har passerat sin deadline utan att någon`);
  console.log(`    inlämning är registrerad här. Vad som lämnats hos Skatteverket vet bara du.`);
  const summa = flera ? ` (sammanlagt ${avgift} kr)` : "";
  console.log(`    Har ${flera ? "de" : "den"} inte lämnats är avgiften ${FORSENINGSAVGIFT} kr per deklaration${summa},`);
  console.log(`    även om deklarationen visar noll eller ett belopp att få tillbaka.`);
  console.log(`    ${FORSENINGSAVGIFT_LAGRUM}.`);
  console.log(`\n    Är de redan lämnade, registrera det:`);
  console.log(`    (belopp: + att betala, - att få tillbaka; datum = dagen du lämnade den)`);
  for (const p of s.oregistrerade) {
    console.log(`      npm run momsstatus -- --user ${settings.user_id} --lamnad ${p.key} --belopp -0 --datum 2026-01-01`);
  }
  console.log(`    Byt ut beloppet och datumet mot de riktiga. En rad i taget.`);
} else if (s.nasta && s.nasta.status !== "pågående") {
  console.log(`\n  Nästa: ${s.nasta.key}, senast ${s.nasta.deadline} (${s.nasta.dagar_till_deadline} dagar kvar).`);
} else if (s.nasta) {
  console.log(`\n  ✓ Inga oregistrerade perioder. ${s.nasta.key} pågår, ska lämnas senast ${s.nasta.deadline}.`);
} else {
  console.log(`\n  ✓ Ingenting förfallet.`);
}
console.log();
