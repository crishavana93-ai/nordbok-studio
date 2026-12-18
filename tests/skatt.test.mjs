/* tests/skatt.test.mjs — the first tests in this project.
 *
 *   npm test
 *
 * Plain Node, no framework, no build step: these must still run in five years when
 * the toolchain has moved on. Every case here is a bug that reached production and
 * cost something — a wrong momsdeklaration, or kronor that never came back.
 *
 * Add a case here BEFORE fixing the next one.
 */
import { computeMoms } from "../lib/moms.js";
import { computeInvoice, ROTRUT_2026 } from "../lib/swedish-tax.js";
import { validateInvoice, vatBreakdown } from "../lib/invoice-compliance.js";
import { ore, krona, momsOf } from "../lib/kronor.js";
import { dayStartUTC, periodBoundsUTC, withinPeriod } from "../lib/tid.js";
import { authorizeCron, MIN_SECRET_LENGTH } from "../lib/cron-auth.js";
import { pathPolicy } from "../lib/path-policy.js";
import { beraknaSkatt, grundavdrag2026, SKATT_2026 } from "../lib/skatt-2026.js";
import { beraknaResultat } from "../lib/resultat.js";
import { paskdagen, arBankdag, nastaBankdag } from "../lib/helgdagar.js";
import { momsStatus, deadlineForKvartal, deadlineFor, kvartal, manad, helar, nastaPeriod } from "../lib/moms-status.js";
import { buildTaxYearDeadlines } from "../lib/seed-deadlines.js";
import { matchaTransaktioner } from "../lib/avstamning.js";
import { byggFlode } from "../lib/handelser.js";
import { bedomAvdrag, REPRESENTATION } from "../lib/avdrag.js";
import { granskaKvitto, sekMotvarde, RATTNINGSBARA } from "../lib/kvitto-regler.js";
let pass=0, fail=0;
const chk=(n,got,want)=>{const ok=JSON.stringify(got)===JSON.stringify(want);console.log(ok?'  PASS':'  FAIL',n,ok?'':`\n      got ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`);ok?pass++:fail++;};

console.log('\n── moms: EUR invoice, net €1000 / moms €250, rate 11.20 ──');
const eur={paid_at:'2026-05-02',invoice_number:'2026-0009',currency:'EUR',subtotal:1000,vat_amount:250,total:1250,total_sek:14000,vat_sek:2800};
let m=computeMoms({invoices:[eur],receipts:[]});
chk('ruta 05 = net in SEK', m.rutor.r05, 11200);
chk('ruta 10 = moms in SEK', m.rutor.r10, 2800);
chk('ruta 49 = to pay',      m.rutor.r49, 2800);
chk('not flagged unconverted', m.unconverted.length, 0);

console.log('── same invoice in SEK, must be identical ──');
const sek={paid_at:'2026-05-02',invoice_number:'2026-0010',currency:'SEK',subtotal:11200,vat_amount:2800,total:14000};
let m2=computeMoms({invoices:[sek],receipts:[]});
chk('ruta 05 matches EUR path', m2.rutor.r05, m.rutor.r05);
chk('ruta 10 matches EUR path', m2.rutor.r10, m.rutor.r10);

console.log('── unconverted EUR invoice must BLOCK, not silently zero ──');
const bad={paid_at:'2026-05-02',invoice_number:'2026-0011',currency:'EUR',subtotal:1000,vat_amount:250,total:1250};
let m3=computeMoms({invoices:[bad],receipts:[]});
chk('lands in unconverted', m3.unconverted.length, 1);
chk('fileReady false',      m3.fileReady, false);
chk('nothing invented in 05', m3.rutor.r05, 0);

console.log('── null amounts must not become 0 kr silently ──');
const nul={paid_at:'2026-05-02',invoice_number:'2026-0012',currency:'SEK',subtotal:null,vat_amount:null,total:12500};
chk('flagged, not zeroed', computeMoms({invoices:[nul],receipts:[]}).unconverted.length, 1);

console.log('── ROT/RUT rates ──');
chk('ROT_RATE', ROTRUT_2026.ROT_RATE, 0.30);
chk('RUT_RATE', ROTRUT_2026.RUT_RATE, 0.50);
const line=(price,hours)=>({description:'Arbete',quantity:1,unit_price:price,vat_rate:25,rot_rut_hours:hours});
const rot=computeInvoice([line(80000,100)],{rot_rut_type:'ROT'});
chk('ROT on 100 000 inkl moms = 30 000', rot.rot_amount, 30000);
const rut=computeInvoice([line(80000,100)],{rot_rut_type:'RUT'});
chk('RUT on 100 000 inkl moms = 50 000', rut.rut_amount, 50000);

console.log('── the annual ceiling is per customer per year, not per invoice ──');
const big=computeInvoice([line(400000,300)],{rot_rut_type:'ROT'});
chk('rot capped at 50 000', big.rot_amount, 50000);
chk('shortfall reported', big.rot_rut_capped?.shortfall, 100000);
const used=computeInvoice([line(80000,100)],{rot_rut_type:'ROT',rotRutUsedThisYear:{rot:40000,rut:0}});
chk('only 10 000 left of the rot ceiling', used.rot_amount, 10000);
const shared=computeInvoice([line(80000,100)],{rot_rut_type:'RUT',rotRutUsedThisYear:{rot:50000,rut:20000}});
chk('combined 75k ceiling binds rut', shared.rut_amount, 5000);
chk('reason names the combined cap', shared.rot_rut_capped?.reason, 'combined_75k');

console.log("\n── one engine: the draft and the send route must agree ──");
/* Each of these produced a permanent 422 before the engines were merged. */
const seller = { business_name:"Turquino Studios", address_street:"Bredåkersvägen 7", address_city:"Malmö",
                 personnummer:"199309199090", vat_number:"SE930919909001", bankgiro:"123-4567" };
const buyer  = { name:"Scandic Ventures", address_street:"Ystadsgatan 6", address_city:"Malmö", country_code:"SE" };

function agrees(label, items, opts = {}) {
  const drafted = computeInvoice(items, opts);
  const sent    = vatBreakdown(items, { reverse_charge: opts.reverse_charge });
  chk(`${label} · subtotal`, drafted.subtotal, sent.subtotal);
  chk(`${label} · moms`,     drafted.vat_amount, sent.vatTotal);
  const v = validateInvoice({
    invoice: { ...drafted, invoice_number:"2026-0100", issue_date:"2026-08-24", due_date:"2026-09-23",
               currency:"SEK", reverse_charge: opts.reverse_charge || false },
    client: buyer, settings: seller, items,
  });
  const totalsErr = v.errors.filter((e) => e.includes("stämmer inte med raderna"));
  chk(`${label} · gate lets it through`, totalsErr, []);
}

agrees("40 konsulttimmar à 1 187,50",
  Array.from({length:40},(_,i)=>({description:`Timme ${i+1}`,quantity:1,unit_price:1187.50,vat_rate:25})));

agrees("10 annonsplatser à 1 249,90 @ 6 %",
  Array.from({length:10},(_,i)=>({description:`Annons ${i+1}`,quantity:1,unit_price:1249.90,vat_rate:6})));

agrees("byggmoms, omvänd betalningsskyldighet",
  [{description:"Byggarbete",quantity:120,unit:"tim",unit_price:750,vat_rate:25}], { reverse_charge:true });

agrees("blandad moms: tidning 6 % + tillbehör 25 %",
  [{description:"Tidning",quantity:200,unit_price:49.90,vat_rate:6},
   {description:"Tillbehör",quantity:12,unit_price:349.50,vat_rate:25}]);

console.log("\n── reverse charge really is zero, not 25 % ──");
chk("moms = 0", computeInvoice([{description:"x",quantity:120,unit_price:750,vat_rate:25}],{reverse_charge:true}).vat_amount, 0);
chk("total = net", computeInvoice([{description:"x",quantity:120,unit_price:750,vat_rate:25}],{reverse_charge:true}).total, 90000);

console.log("\n── öre rounding (four broken copies replaced) ──");
chk("8,54 @ 25 % = 2,14",  momsOf(8.54, 25), 2.14);
chk("50,66 × 0,75 = 38,00", ore(50.66 * 0.75), 38);
chk("negatives symmetric",  ore(-2.135), -2.14);
chk("whole kronor for ruta", krona(213.74), 214);

console.log("\n── quarter boundaries in Stockholm time ──");
/* Every one of these payments used to fall out of BOTH quarters, or into the wrong one. */
chk("1 Jan starts at 31 Dec 23:00Z (CET)",  dayStartUTC("2026-01-01"), "2025-12-31T23:00:00.000Z");
chk("1 Jul starts at 30 Jun 22:00Z (CEST)", dayStartUTC("2026-07-01"), "2026-06-30T22:00:00.000Z");

const Q1 = ["2026-01-01", "2026-03-31"], Q2 = ["2026-04-01", "2026-06-30"];
chk("31 mar 14:32 Sthlm is Q1", withinPeriod("2026-03-31T12:32:00.000Z", ...Q1), true);
chk("31 mar 14:32 Sthlm is not Q2", withinPeriod("2026-03-31T12:32:00.000Z", ...Q2), false);
chk("31 mar 23:59 Sthlm is still Q1", withinPeriod("2026-03-31T21:59:00.000Z", ...Q1), true);
chk("1 apr 00:30 Sthlm is Q2, not Q1", withinPeriod("2026-03-31T22:30:00.000Z", ...Q1), false);
chk("1 apr 00:30 Sthlm is Q2", withinPeriod("2026-03-31T22:30:00.000Z", ...Q2), true);

/* No gaps, no overlaps, across the whole Swedish year. */
const QS = [Q1, Q2, ["2026-07-01","2026-09-30"], ["2026-10-01","2026-12-31"]];
let gaps = 0, overlaps = 0;
for (let t = new Date(dayStartUTC("2026-01-01")).getTime();
         t < new Date(dayStartUTC("2027-01-01")).getTime(); t += 37 * 60 * 1000) {
  const hits = QS.filter((q) => withinPeriod(new Date(t).toISOString(), ...q)).length;
  if (hits === 0) gaps++;
  if (hits > 1) overlaps++;
}
chk("no instant falls between quarters", gaps, 0);
chk("no instant falls in two quarters", overlaps, 0);


/* ── cron-vakten ────────────────────────────────────────────────────────────
   Den gamla vakten lät requesten passera när CRON_SECRET saknades. Rutten kör
   som service_role över samtliga användare, så en bortglömd miljövariabel gjorde
   ett internt jobb till en anonym endpoint. Testet finns för att ingen ska
   återinföra det mönstret. */
console.log("\n── cron-vakten: felar stängt ──");
const REQ = (h) => ({ headers: { get: (n) => (n.toLowerCase() === "authorization" ? h : null) } });
const HEM = "x".repeat(43);
chk("utan CRON_SECRET: nekas",           authorizeCron(REQ(`Bearer ${HEM}`), undefined).ok, false);
chk("utan CRON_SECRET: 503, inte 401",   authorizeCron(REQ(`Bearer ${HEM}`), undefined).status, 503);
chk("tom CRON_SECRET: nekas",            authorizeCron(REQ("Bearer "), "").ok, false);
chk("för kort CRON_SECRET: 503",         authorizeCron(REQ("Bearer kort"), "kort").status, 503);
chk(`${MIN_SECRET_LENGTH} tecken duger`, authorizeCron(REQ("Bearer " + "c".repeat(MIN_SECRET_LENGTH)), "c".repeat(MIN_SECRET_LENGTH)).ok, true);
chk("ett tecken kortare nekas",          authorizeCron(REQ("Bearer " + "c".repeat(MIN_SECRET_LENGTH - 1)), "c".repeat(MIN_SECRET_LENGTH - 1)).status, 503);
chk("rätt header släpps igenom",         authorizeCron(REQ(`Bearer ${HEM}`), HEM).ok, true);
chk("fel header: 401",                   authorizeCron(REQ("Bearer " + "y".repeat(43)), HEM).status, 401);
chk("ingen header: 401",                 authorizeCron(REQ(null), HEM).status, 401);
chk("prefix av hemligheten: 401",        authorizeCron(REQ("Bearer " + "x".repeat(42)), HEM).status, 401);
chk("saknat ord Bearer: 401",            authorizeCron(REQ(HEM), HEM).status, 401);
chk("trasig request kraschar inte",      authorizeCron(undefined, HEM).status, 401);


/* ── middleware: vilka vägar får omdirigeras ────────────────────────────────
   Middlewaren omdirigerade varje /api-anrop utan sessionskaka till /login.
   Vercels cron har ingen sessionskaka, så jobben studsade på dörren med 307
   och kördes aldrig. Samma omdirigering gav fetch() en HTML-sida i stället för
   JSON — det är där \"Unexpected token <\" kom ifrån. */
console.log("\n── middleware: /api omdirigeras aldrig ──");
chk("cron/digest sköter sig själv",   pathPolicy("/api/cron/digest"), "self-guarded");
chk("cron/push-due sköter sig själv", pathPolicy("/api/cron/push-due"), "self-guarded");
chk("invoices/send sköter sig själv", pathPolicy("/api/invoices/send"), "self-guarded");
chk("api/auth är öppen",              pathPolicy("/api/auth/callback"), "public");
chk("/api/authz är INTE api/auth",    pathPolicy("/api/authz/secret"), "self-guarded");
chk("startsidan är öppen",            pathPolicy("/"), "public");
chk("/login är öppen",                pathPolicy("/login"), "public");
chk("/loginsomething är skyddad",     pathPolicy("/loginsomething"), "protected");
chk("/dashboard är skyddad",          pathPolicy("/dashboard"), "protected");
chk("/settings är skyddad",           pathPolicy("/settings"), "protected");
chk("tom väg är skyddad",             pathPolicy(""), "protected");


/* ── grundavdrag 2026 mot Skatteverkets publicerade punkter ───────────────── */
console.log("\n── grundavdrag 2026 ──");
for (const [ink, vantat] of [[25100,25100],[83500,30100],[133500,40100],[161000,45600],
                             [184900,45600],[234000,40600],[340000,30000],[440000,20000],
                             [466000,17400],[900000,17400]]) {
  chk(`${ink} kr ger ${vantat} kr`, grundavdrag2026(ink), vantat);
}
chk("aldrig under golvet 17 400", grundavdrag2026(5e6) >= 17400, true);

/* ── egenavgifter: rätt bas, rätt underlag, nedsättning ───────────────────── */
console.log("\n── skatt 2026: överskott 300 000 kr ──");
const sk = beraknaSkatt(300000, { kommunalskatt: 0.3242 });
chk("schablonavdrag = 25 % AV ÖVERSKOTTET", sk.schablonavdrag, 75000);
chk("avgiftsunderlag = överskott - schablon", sk.avgiftsunderlag, 225000);
chk("nedsättning 7,5 % takad vid 15 000", sk.nedsattning, 15000);
chk("egenavgifter", sk.egenavgifter, Math.round(225000 * 0.2897 - 15000));
chk("grundavdrag vid 225 000", sk.grundavdrag, 41500);
chk("ingen statlig skatt vid 300 000", sk.statligskatt, 0);
chk("totalen understiger gamla 156 900", sk.total_skatt < 156900, true);
chk("jobbskatteavdraget flaggas som ej medräknat", sk.jobbskatteavdrag_ej_medraknat, true);
chk("reducerad avgift: schablon 10 %", beraknaSkatt(300000,{reduceradAvgift:true}).schablonavdrag, 30000);
chk("reducerad avgift: ingen nedsättning", beraknaSkatt(300000,{reduceradAvgift:true}).nedsattning, 0);
chk("litet överskott: ingen nedsättning", beraknaSkatt(20000).nedsattning, 0);
chk("noll in, noll ut", beraknaSkatt(0).total_skatt, 0);
chk("negativt in, noll ut", beraknaSkatt(-5000).total_skatt, 0);

/* Nedsättningen har en verklig tröskel vid 40 000 kr underlag: precis över den
   faller avgiften med 3 000 kr. Det är lagens trappsteg, inte ett räknefel —
   testet finns för att ingen ska "jämna ut" det. */
chk("trappsteget vid underlag 40 000 finns",
    beraknaSkatt(53400).total_skatt < beraknaSkatt(53300).total_skatt, true);
let ejMonoton = 0, forra = -1;
for (let v = 54000; v <= 1200000; v += 500) { const t = beraknaSkatt(v).total_skatt; if (t < forra) ejMonoton++; forra = t; }
chk("ovanför trappsteget är skatten monoton", ejMonoton, 0);

/* ── överskottet: kontantmetoden, netto, rätt år ──────────────────────────── */
console.log("\n── resultat: bara betalt är intäkt ──");
const RES = beraknaResultat({
  invoices: [
    { invoice_number: "2026-0002", status: "sent", paid_at: null, currency: "SEK", subtotal: 10000 },
    { invoice_number: "2026-0009", status: "cancelled", paid_at: "2026-06-01", currency: "SEK", subtotal: 9999 },
    { invoice_number: "2025-0001", status: "paid", paid_at: "2025-06-01", currency: "SEK", subtotal: 7777 },
    { invoice_number: "2026-0004", status: "paid", paid_at: "2026-06-01", currency: "SEK", subtotal: 5000 },
  ],
  receipts: [
    { vendor: "Telia", receipt_date: "2026-03-01", currency: "SEK", total: 1250, vat_amount: 250, vat_treatment: "domestic" },
    { vendor: "Gammalt", receipt_date: "2025-11-01", currency: "SEK", total: 600, vat_amount: 120, vat_treatment: "domestic" },
    { vendor: "Privat", receipt_date: "2026-03-02", currency: "SEK", total: 900, vat_amount: 180, is_business: false },
  ],
  trips: [{ trip_date: "2026-02-01", deduction: 250 }, { trip_date: "2025-02-01", deduction: 999 }],
  year: 2026,
});
chk("obetald faktura är inte intäkt", RES.intakter, 5000);
chk("makulerad räknas inte", RES.intakter < 9999, true);
chk("förra årets faktura räknas inte", RES.intakter < 7777, true);
chk("kostnad netto efter avdragen moms", RES.kostnader, 1000);
chk("förra årets kvitto räknas inte", RES.kostnader, 1000);
chk("privat kvitto räknas inte", RES.kostnader, 1000);
chk("milersättning bara i år", RES.milersattning, 250);
chk("överskott", RES.overskott, 3750);
chk("tre obetalda fakturor ger noll överskott",
    beraknaResultat({ invoices: [{ status: "sent", paid_at: null, currency: "SEK", subtotal: 99999 }], year: 2026 }).overskott, 0);
chk("ej momsregistrerad: momsen är en kostnad",
    beraknaResultat({ receipts: [{ receipt_date: "2026-03-01", currency: "SEK", total: 1250, vat_amount: 250, vat_treatment: "domestic" }], year: 2026, momsregistrerad: false }).kostnader, 1250);


/* ── bankdagar: en deadline på en helgdag flyttas fram ─────────────────────── */
console.log("\n── helgdagar och bankdagar ──");
chk("påskdagen 2025", paskdagen(2025), "2025-04-20");
chk("påskdagen 2026", paskdagen(2026), "2026-04-05");
chk("påskdagen 2027", paskdagen(2027), "2027-03-28");
chk("17 aug 2026 är bankdag", arBankdag("2026-08-17"), true);
chk("1 maj är det inte", arBankdag("2026-05-01"), false);
chk("Kristi himmelsfärd 2026 är det inte", arBankdag("2026-05-14"), false);
chk("midsommarafton 2026 är det inte", arBankdag("2026-06-19"), false);
chk("lördag flyttas till måndag", nastaBankdag("2026-08-15"), "2026-08-17");
chk("juldagen flyttas till 28 dec", nastaBankdag("2026-12-25"), "2026-12-28");

/* ── momsdeklarationens deadlines ──────────────────────────────────────────── */
console.log("\n── momsdeklaration: deadlines ──");
chk("Q1 2026 senast 12 maj", deadlineForKvartal(2026, 1), "2026-05-12");
chk("Q2 2026 senast 17 augusti", deadlineForKvartal(2026, 2), "2026-08-17");
chk("Q3 2026 senast 12 november", deadlineForKvartal(2026, 3), "2026-11-12");
chk("Q4 2026 senast 12 februari 2027", deadlineForKvartal(2026, 4), "2027-02-12");
chk("Q4 2027: 12 feb är lördag, flyttas", deadlineForKvartal(2027, 4), "2028-02-14");
chk("Q2 slutar 30 juni", kvartal(2026, 2).end, "2026-06-30");

/* Den missade deklarationen som föranledde hela filen: registrerad 2026-04-29,
   Q2 skulle ha lämnats senast 17 augusti, och den 24:e var ingenting lämnat. */
console.log("\n── momsdeklaration: status ──");
const MS = momsStatus({ registreradFrom: "2026-04-29", idag: "2026-08-24", periodTyp: "kvartal", lamnade: [] });
chk("första perioden är Q2 2026", MS.perioder[0].key, "2026-Q2");
chk("Q2 saknar registrerad inlämning", MS.perioder[0].status, "oregistrerad");
chk("sju dagar sen", MS.perioder[0].dagar_forsenad, 7);
chk("avgift om oredovisad: 625 kr", MS.perioder[0].avgift_om_oredovisad, 625);
chk("Q3 pågår fortfarande", MS.perioder[1].status, "pågående");
chk("en oregistrerad period", MS.oregistrerade.length, 1);
chk("registrerad inlämning gör perioden tyst",
    momsStatus({ registreradFrom: "2026-04-29", idag: "2026-08-24", periodTyp: "kvartal",
                 lamnade: [{ period_key: "2026-Q2", lamnad_at: "2026-08-14T10:00:00Z" }] }).oregistrerade.length, 0);
/* Det fel som gjorde om hela statusen 18 dec: en lämnad period får aldrig bära
   en avgift, och en oregistrerad period får aldrig PÅSTÅ att något är försenat. */
chk("lämnad period bär ingen avgift",
    momsStatus({ registreradFrom: "2026-04-29", idag: "2026-08-24", periodTyp: "kvartal",
                 lamnade: [{ period_key: "2026-Q2", lamnad_at: "2026-08-14T10:00:00Z", belopp: 214 }] })
      .perioder[0].avgift_om_oredovisad, 0);
chk("ingen status heter längre försenad",
    MS.perioder.filter((p) => p.status === "försenad").length, 0);
chk("på deadlinedagen är man i tid", momsStatus({ registreradFrom: "2026-04-29", idag: "2026-08-17", periodTyp: "kvartal" }).oregistrerade.length, 0);
chk("dagen efter deadline är perioden oregistrerad", momsStatus({ registreradFrom: "2026-04-29", idag: "2026-08-18", periodTyp: "kvartal" }).oregistrerade.length, 1);
chk("utan registreringsdatum: ingen gissning", momsStatus({ registreradFrom: null, idag: "2026-08-24", periodTyp: "kvartal" }).saknarRegistreringsdatum, true);
chk("avregistrering avslutar serien",
    momsStatus({ registreradFrom: "2026-01-01", avregistreradFrom: "2026-04-01", idag: "2026-12-01", periodTyp: "kvartal" }).perioder.length, 2);


/* ── redovisningsperioden avgör allt ───────────────────────────────────────
   Samma verksamhet, samma dag, samma data — tre olika besked beroende på
   vilken period Skatteverket satt. Därför gissas den aldrig. */
console.log("\n── redovisningsperiod: månad, kvartal, helår ──");
chk("månad jan 2026 → 12 mars", deadlineFor(manad(2026, 1)), "2026-03-12");
chk("månad jun 2026 → 17 augusti", deadlineFor(manad(2026, 6)), "2026-08-17");
chk("månad nov 2026 → 18 jan 2027 (17:e söndag)", deadlineFor(manad(2026, 11)), "2027-01-18");
chk("månad ≥40 Mkr: jan → 26 februari", deadlineFor(manad(2026, 1), { storOmsattning: true }), "2026-02-26");
chk("månad ≥40 Mkr: mars → 27 april (26:e söndag)", deadlineFor(manad(2026, 3), { storOmsattning: true }), "2026-04-27");
chk("helår utan EU-handel → 12 maj året efter", deadlineFor(helar(2026)), "2027-05-12");
chk("helår med EU-handel → 26 februari", deadlineFor(helar(2026), { euHandel: true }), "2027-02-26");
chk("februari skottår", manad(2028, 2).end, "2028-02-29");
chk("nästa efter december", nastaPeriod(manad(2026, 12)).key, "2027-01");
chk("nästa efter Q4", nastaPeriod(kvartal(2026, 4)).key, "2027-Q1");

const BAS = { registreradFrom: "2026-04-29", idag: "2026-08-24", lamnade: [] };
chk("kvartal: en oregistrerad", momsStatus({ ...BAS, periodTyp: "kvartal" }).oregistrerade.length, 1);
chk("helår: ingen oregistrerad", momsStatus({ ...BAS, periodTyp: "helar" }).oregistrerade.length, 0);
chk("månad: tre oregistrerade", momsStatus({ ...BAS, periodTyp: "manad" }).oregistrerade.map((p) => p.key), ["2026-04", "2026-05", "2026-06"]);
chk("utan periodtyp: ingen varning", momsStatus({ ...BAS }).saknarPeriodTyp, true);
chk("utan periodtyp: noll perioder", momsStatus({ ...BAS }).perioder.length, 0);
chk("okänd periodtyp fångas", momsStatus({ ...BAS, periodTyp: "vecka" }).okandPeriodTyp, "vecka");


/* ── uppgiftslistan får inte säga något annat än bannern ───────────────────
   Fyra kvartalsvisa momsdatum lades in oavsett redovisningsperiod. Två källor
   som säger olika om samma deadline är värre än en enda ungefärlig. */
console.log("\n── skattedatum härleds ur redovisningsperioden ──");
const DAG = (t) => t.due_at.slice(0, 10);
const moms = (rader) => rader.filter((t) => /Momsdeklaration/.test(t.title));

const D_KV = buildTaxYearDeadlines(2026, "u", { vat_registered_from: "2026-01-01", vat_period_type: "kvartal" });
chk("kvartal ger fyra deklarationer", moms(D_KV).length, 4);
chk("Q2 hamnar på 17 augusti", DAG(moms(D_KV)[1]), "2026-08-17");

const D_HL = buildTaxYearDeadlines(2026, "u", { vat_registered_from: "2026-04-29", vat_period_type: "helar" });
chk("helår ger EN deklaration, inte fyra", moms(D_HL).length, 1);
chk("helår: 12 maj 2027", DAG(moms(D_HL)[0]), "2027-05-12");
chk("helår med EU-handel: 26 februari",
    DAG(moms(buildTaxYearDeadlines(2026, "u", { vat_registered_from: "2026-01-01", vat_period_type: "helar", vat_eu_trade: true }))[0]), "2027-02-26");

const D_MN = buildTaxYearDeadlines(2026, "u", { vat_registered_from: "2026-01-01", vat_period_type: "manad" });
chk("månad ger tolv deklarationer", moms(D_MN).length, 12);
chk("november: 17 jan är söndag, flyttas till 18", DAG(moms(D_MN)[10]), "2027-01-18");

chk("okänd period: inga momsdatum alls",
    moms(buildTaxYearDeadlines(2026, "u", { vat_registered_from: "2026-04-29" })).length, 0);
chk("okänd period: i stället en uppgift om att ta reda på den",
    buildTaxYearDeadlines(2026, "u", { vat_registered_from: "2026-04-29" }).filter((t) => /redovisningsperiod/i.test(t.title)).length, 1);
chk("ej momsregistrerad: inga momsdatum", moms(buildTaxYearDeadlines(2026, "u", {})).length, 0);

/* Helgförskjutning och skattekontots januari/augusti-undantag. */
chk("2 maj 2026 är lördag → 4 maj", DAG(D_KV.find((t) => /Inkomstdeklaration/.test(t.title))), "2026-05-04");
chk("2 maj 2027 är söndag → 3 maj", DAG(buildTaxYearDeadlines(2027, "u", {}).find((t) => /Inkomstdeklaration/.test(t.title))), "2027-05-03");
const FSK = D_KV.filter((t) => /F-skatt/.test(t.title));
chk("F-skatt: tolv rader", FSK.length, 12);
chk("F-skatt januari: 17:e, ej 12:e (och 17 jan 2026 är lördag)", DAG(FSK[0]), "2026-01-19");
chk("F-skatt augusti: 17:e", DAG(FSK[7]), "2026-08-17");
chk("F-skatt februari: 12:e", DAG(FSK[1]), "2026-02-12");
chk("varje rad har påminnelse före förfallodag", D_KV.every((t) => t.remind_at < t.due_at), true);


/* ── bankavstämning ────────────────────────────────────────────────────────
   matched_receipt och matched_invoice har funnits sedan första migrationen utan
   att någonsin sättas. Det som saknar underlag är ett hål i bokföringen, och
   hålet syns bara när de två listorna ligger bredvid varandra. */
console.log("\n── bankavstämning ──");
const KV = [
  { id: "k1", vendor: "Tre (Hi3G Access AB)", receipt_date: "2026-05-26", currency: "SEK", total: 178 },
  { id: "k2", vendor: "Webflow, Inc.", receipt_date: "2026-05-27", currency: "USD", total: 29, total_sek: 318.5 },
  { id: "k3", vendor: "Privatköp", receipt_date: "2026-05-26", currency: "SEK", total: 178, is_business: false },
];
const FK = [
  { id: "f1", invoice_number: "2026-0004", client_name: "ScandiVentures AB", status: "paid", paid_at: "2026-06-01", currency: "SEK", total: 6250 },
  { id: "f2", invoice_number: "2026-0009", client_name: "Utkast AB", status: "draft", currency: "SEK", total: 6250 },
];
const TX = [
  { id: "t1", tx_date: "2026-05-26", description: "KORTKOP TRE SVERIGE", amount: -178, currency: "SEK" },
  { id: "t2", tx_date: "2026-05-28", description: "WEBFLOW INC", amount: -318.5, currency: "SEK" },
  { id: "t3", tx_date: "2026-06-01", description: "INBETALNING SCANDIVENTURES", amount: 6250, currency: "SEK" },
  { id: "t4", tx_date: "2026-06-04", description: "SWISH TILL OKAND", amount: -2400, currency: "SEK" },
];
const AV = matchaTransaktioner({ transaktioner: TX, kvitton: KV, fakturor: FK });
const rad = (id) => AV.rader.find((r) => r.tx.id === id);
chk("utgift matchar rätt kvitto", rad("t1").forslag[0].id, "k1");
chk("och räknas som säker", rad("t1").forslag[0].sakerhet, "säker");
chk("privatköp föreslås aldrig", rad("t1").forslag.some((x) => x.id === "k3"), false);
chk("utländskt kvitto matchas via SEK-beloppet", rad("t2").forslag[0].id, "k2");
chk("inbetalning matchar faktura", rad("t3").forslag[0].id, "f1");
chk("utkast föreslås aldrig", AV.rader.every((r) => !r.forslag.some((x) => x.id === "f2")), true);
chk("utgift matchas aldrig mot faktura", rad("t1").forslag.every((x) => x.typ === "kvitto"), true);
chk("transaktion utan underlag hittas", rad("t4").forslag.length, 0);
chk("och säger varför", rad("t4").varfor, "inget kvitto med det beloppet");
chk("beloppet utan underlag summeras", AV.beloppUtanUnderlag, 2400);

/* Beloppet är ankaret: rätt namn och rätt datum räcker inte. */
chk("fel belopp ger ingen match trots rätt namn och datum",
    matchaTransaktioner({ transaktioner: [{ id: "x", tx_date: "2026-05-26", description: "TRE SVERIGE", amount: -9999, currency: "SEK" }], kvitton: KV, fakturor: FK }).rader[0].forslag.length, 0);
chk("ett kvitto kan inte kopplas till två transaktioner",
    matchaTransaktioner({ transaktioner: [{ id: "a", tx_date: "2026-05-26", description: "TRE", amount: -178, currency: "SEK", matched_receipt: "k1" }, { id: "b", tx_date: "2026-05-26", description: "TRE IGEN", amount: -178, currency: "SEK" }], kvitton: KV, fakturor: FK }).rader[0].forslag.length, 0);
chk("annan valuta på transaktionen gissas inte",
    matchaTransaktioner({ transaktioner: [{ id: "e", tx_date: "2026-05-26", description: "EURO", amount: -100, currency: "EUR" }], kvitton: KV, fakturor: FK }).rader[0].varfor, "transaktionen är i annan valuta än kronor");


/* ── händelseflödet ────────────────────────────────────────────────────────
   Hemskärmen svarade på hur det står till men aldrig på vad som hänt. Flödet
   grupperas per månad, för bokföring räknas i perioder — en ström som rinner
   förbi periodgränserna döljer det enda som ska summeras. */
console.log("\n── händelseflöde ──");
const FL = byggFlode({
  fakturor: [
    { id: "a", invoice_number: "2026-0004", status: "paid", issue_date: "2026-05-20", paid_at: "2026-06-01", currency: "SEK", total: 6250, client_name: "ScandiVentures" },
    { id: "b", invoice_number: "2026-0005", status: "sent", issue_date: "2026-06-02", due_date: "2026-07-02", currency: "USD", total: 1000, total_sek: 10500, client_name: "Pierce Youngbar" },
  ],
  kvitton: [
    { vendor: "Tre", receipt_date: "2026-06-01", currency: "SEK", total: 178, category: "Telefoni" },
    { vendor: "Privat", receipt_date: "2026-05-30", currency: "SEK", total: 99, is_business: false },
  ],
  resor: [{ trip_date: "2026-06-04", purpose: "Kundmöte", deduction: 75 }],
  momsPerioder: [{ period_key: "2026-Q1", lamnad_at: "2026-05-12T09:00:00Z", belopp: -430 }],
  idag: "2026-06-10",
});
chk("grupperas per månad", FL.grupper.map((g) => g.etikett), ["juni 2026", "maj 2026"]);
chk("betalning före kvitto samma dag", FL.grupper[0].poster.filter((p) => p.datum === "2026-06-01")[0].typ, "betalning");
chk("utländsk faktura visas i kronor", FL.grupper[0].poster.find((p) => /0005/.test(p.rubrik)).belopp, 10500);
chk("obetald faktura markeras", FL.grupper[0].poster.find((p) => /0005/.test(p.rubrik)).obetald, true);
chk("privat kvitto flaggas", FL.grupper[1].poster.find((p) => p.rubrik === "Privat").privat, true);
chk("månadens in", FL.grupper[0].in, 6250);
chk("månadens ut", FL.grupper[0].ut, 178);
chk("resa räknas varken in eller ut", FL.grupper[0].poster.find((p) => p.typ === "resa").riktning, "avdrag");
/* En momsåterbetalning har negativt belopp men är pengar IN. Räknas tecknet med
   blir månadens inkommande negativt, vilket ingen läser rätt. */
chk("återbetalning räknas som positivt inflöde", FL.grupper[1].in, 430);
chk("en obetald faktura", FL.obetalda, 1);
chk("tomt underlag ger inga grupper", byggFlode({ idag: "2026-06-10" }).grupper.length, 0);
chk("taket respekteras",
    byggFlode({ kvitton: Array.from({ length: 50 }, (_, i) => ({ vendor: "K" + i, receipt_date: "2026-06-01", currency: "SEK", total: 1 })), idag: "2026-06-10", max: 10 }).grupper[0].poster.length, 10);


/* ── avdragsbedömningen ────────────────────────────────────────────────────
   Det dyraste felet ett kvitto kan bära är tyst: en utländsk leverantör som
   saknar ditt momsnummer debiterar sin egen moms, och den går inte att få
   tillbaka i Sverige. Kvittot ser komplett ut hela tiden. */
console.log("\n── avdrag ──");
const MOMSNR = "SE930919909001";
const utan = bedomAvdrag({ vendor: "Anthropic, PBC", vendor_country: "US", total: 242, vat_amount: 42 }, { egetMomsnummer: MOMSNR });
chk("utländsk moms utan momsnummer: ej avdragsgill", utan.moms_avdrag, 0);
chk("hela beloppet blir kostnad", utan.kostnad_avdrag, 242);
chk("varnas med hög allvarlighet", utan.varningar[0].allvar, "hog");
chk("beloppet på spel namnges", utan.pa_spel, 42);
chk("åtgärden nämner det egna momsnumret", /SE930919909001/.test(utan.varningar[0].atgard), true);

const med = bedomAvdrag({ vendor: "Anthropic, PBC", vendor_country: "US", total: 200, vat_amount: 0, buyer_vat_number: MOMSNR }, { egetMomsnummer: MOMSNR });
chk("med momsnummer: omvänd skattskyldighet", med.behandling, "rc_non_eu");
chk("och inga varningar", med.varningar.length, 0);
chk("EU utan moms blir rc_eu", bedomAvdrag({ vendor_country: "NL", total: 125, vat_amount: 0 }).behandling, "rc_eu");

const sv = bedomAvdrag({ vendor: "Tre", vendor_country: "SE", total: 178, vat_amount: 35.6 });
chk("svensk moms är avdragsgill", sv.moms_avdrag, 35.6);
chk("kostnaden är nettot", sv.kostnad_avdrag, 142.4);
chk("halv privat andel halverar momsen",
    bedomAvdrag({ vendor_country: "SE", total: 178, vat_amount: 35.6, business_share: 0.5 }).moms_avdrag, 17.8);
chk("böter är aldrig avdragsgilla",
    bedomAvdrag({ vendor_country: "SE", total: 800, description: "Parkeringsanmärkning" }).avdragsgill, "nej");
chk("ej momsregistrerad drar ingen moms",
    bedomAvdrag({ vendor_country: "SE", total: 178, vat_amount: 35.6 }, { momsregistrerad: false }).moms_avdrag, 0);

/* Representation: antalet personer går inte att läsa ur ett kvitto, så
   siffran räknas inte fram — den efterfrågas. */
const rep = bedomAvdrag({ vendor: "Restaurang", vendor_country: "SE", total: 1200, vat_amount: 72, category: "Restaurang" });
chk("representation: momsavdraget lämnas okänt", rep.moms_avdrag, null);
chk("och kostnaden med det", rep.kostnad_avdrag, null);
chk("livsmedelsmoms 6 % ger 18 kr per person", REPRESENTATION.MOMS_MAT_PER_PERSON, 18);
chk("schablon med alkohol 33 kr", REPRESENTATION.SCHABLON_MED_ALKOHOL, 33);
chk("leasad personbil: halv moms",
    bedomAvdrag({ vendor_country: "SE", total: 5000, vat_amount: 1000, category: "Leasing" }).moms_avdrag, 500);
chk("tomt kvitto kraschar inte", typeof bedomAvdrag({}).avdragsgill, "string");


/* ── kvitto-regler: motsägelserna som annars upptäcks i SIE-exporten ──────── */
console.log('\n── kvitto-regler ──');
const bas = { vendor: "Anthropic", receipt_date: "2026-08-21", total: 1244.53, currency: "SEK" };

/* Den här raden låg fyra månader i databasen och fälldes först av SIE-exporten,
   med ett "diff" som inte sa vad som var fel. Nu ska den aldrig komma in. */
chk("rc_eu med moms avvisas",
    granskaKvitto({ ...bas, vat_treatment: "rc_eu", vat_amount: 243.38 }).fel.length > 0, true);
chk("rc_non_eu med moms avvisas",
    granskaKvitto({ ...bas, vat_treatment: "rc_non_eu", vat_amount: 243.38 }).fel.length > 0, true);
chk("rc_eu utan moms går igenom",
    granskaKvitto({ ...bas, vat_treatment: "rc_eu", vat_amount: 0 }).fel.length, 0);
chk("oss_non_ded utan moms avvisas",
    granskaKvitto({ ...bas, vat_treatment: "oss_non_ded", vat_amount: 0 }).fel.length > 0, true);
chk("oss_non_ded med moms går igenom",
    granskaKvitto({ ...bas, vat_treatment: "oss_non_ded", vat_amount: 243.38 }).fel.length, 0);

chk("moms större än totalen avvisas",
    granskaKvitto({ ...bas, vat_treatment: "domestic", vat_amount: 2000 }).fel.length > 0, true);
chk("negativ moms avvisas",
    granskaKvitto({ ...bas, vat_treatment: "domestic", vat_amount: -5 }).fel.length > 0, true);
chk("okänd behandling avvisas",
    granskaKvitto({ ...bas, vat_treatment: "hittepå", vat_amount: 0 }).fel.length > 0, true);
chk("datum måste vara YYYY-MM-DD",
    granskaKvitto({ ...bas, receipt_date: "21/8 2026", vat_treatment: "exempt" }).fel.length > 0, true);
chk("andel utanför 0–1 avvisas",
    granskaKvitto({ ...bas, vat_treatment: "exempt", business_share: 1.5 }).fel.length > 0, true);

/* is_deductible sattes tidigare på två ställen och hann gå isär. Den härleds nu. */
chk("oss_non_ded är inte avdragsgill",
    granskaKvitto({ ...bas, vat_treatment: "oss_non_ded", vat_amount: 243.38 }).rad.is_deductible, false);
chk("domestic är avdragsgill",
    granskaKvitto({ ...bas, vat_treatment: "domestic", vat_amount: 249 }).rad.is_deductible, true);

/* En rad i främmande valuta får medvetet null, så att lib/moms.js rapporterar
   den som oomräknad i stället för att tyst räkna med ett gammalt SEK-belopp. */
chk("SEK räknas om till sig själv",
    sekMotvarde({ currency: "SEK", total: 178, vat_amount: 35.6 }), { total_sek: 178, vat_sek: 35.6 });
chk("EUR lämnas oomräknad",
    sekMotvarde({ currency: "EUR", total: 112.5, vat_amount: 0 }), { total_sek: null, vat_sek: null });

/* Underlaget får aldrig gå att byta ut i efterhand — då bevisar hashen ingenting. */
chk("file_hash är inte rättningsbar", RATTNINGSBARA.includes("file_hash"), false);
chk("storage_path är inte rättningsbar", RATTNINGSBARA.includes("storage_path"), false);
chk("is_deductible sätts inte för hand", RATTNINGSBARA.includes("is_deductible"), false);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail?1:0);
