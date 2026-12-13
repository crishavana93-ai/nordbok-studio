/* tests/bokforing.test.mjs — huvudboken mot momsmotorn
 *
 *   node tests/bokforing.test.mjs     (körs också av npm test)
 *
 * Huvudregeln: för samma underlag ska momsrutorna summerade ur verifikationerna
 * vara exakt desamma som lib/moms.js räknar fram direkt. När de skiljer sig är
 * det för att en av dem har fel — och då står skillnaden uttryckligen här.
 */
import { computeMoms } from "../lib/moms.js";
import { konteraFaktura, konteraKvitto, bokforUnderlag, rutorUrVerifikationer, obalans, svensktDatum, tillOre } from "../lib/bokforing.js";

let pass = 0, fail = 0;
const chk = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); console.log(ok ? "  PASS" : "  FAIL", n, ok ? "" : `\n      got ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`); ok ? pass++ : fail++; };
const konto = (ver, k) => ver.rader.filter((r) => r.konto === k).reduce((a, r) => a + r.ore, 0);

/* ── Ett kvartal med det mesta som kan hända ─────────────────────────────── */
const invoices = [
  { id: "i1", invoice_number: "2026-0001", paid_at: "2026-04-10T09:00:00Z", currency: "SEK", subtotal: 8000, vat_amount: 2000, total: 10000, buyer_country: "SE", client_name: "Kund AB" },
  { id: "i2", invoice_number: "2026-0002", paid_at: "2026-04-20T09:00:00Z", currency: "SEK", subtotal: 1500, vat_amount: 280, total: 1780,
    vat_breakdown: [{ rate: 25, net: 1000, vat: 250, gross: 1250 }, { rate: 6, net: 500, vat: 30, gross: 530 }], buyer_country: "SE" },
  { id: "i3", invoice_number: "2026-0003", paid_at: "2026-05-02T09:00:00Z", currency: "SEK", subtotal: 4000, vat_amount: 0, total: 4000, reverse_charge: true, buyer_country: "DE" },
  { id: "i4", invoice_number: "2026-0004", paid_at: "2026-05-03T09:00:00Z", currency: "SEK", subtotal: 3000, vat_amount: 0, total: 3000, reverse_charge: true, buyer_country: "US" },
  { id: "i5", invoice_number: "2026-0005", paid_at: "2026-05-04T09:00:00Z", currency: "EUR", subtotal: 1000, vat_amount: 250, total: 1250, total_sek: 14000, vat_sek: 2800, buyer_country: "SE" },
  { id: "i6", invoice_number: "2026-0006", document_type: "credit_note", paid_at: "2026-05-05T09:00:00Z", currency: "SEK", subtotal: -800, vat_amount: -200, total: -1000, buyer_country: "SE" },
  { id: "i7", invoice_number: "2026-0007", paid_at: null, status: "sent", currency: "SEK", subtotal: 999, vat_amount: 249.75, total: 1248.75 },
];
const receipts = [
  { id: "r1", vendor: "Telia", receipt_date: "2026-04-03", currency: "SEK", total: 499, vat_amount: 99.8, vat_treatment: "domestic", bas_account: "6212" },
  { id: "r2", vendor: "Clas Ohlson", receipt_date: "2026-04-05", currency: "SEK", total: 250, vat_amount: 50, vat_treatment: "domestic", business_share: 0.5 },
  { id: "r3", vendor: "Webflow", receipt_date: "2026-04-07", currency: "USD", total: 29, vat_amount: 0, total_sek: 303.17, vat_sek: 0, vat_treatment: "rc_non_eu", bas_account: "6540" },
  { id: "r4", vendor: "Anthropic Ireland", receipt_date: "2026-04-09", currency: "EUR", total: 18, vat_amount: 0, total_sek: 198.54, vat_sek: 0, vat_treatment: "rc_eu", bas_account: "6540" },
  { id: "r5", vendor: "Namecheap", receipt_date: "2026-04-11", currency: "SEK", total: 120, vat_amount: 24, vat_treatment: "oss_non_ded" },
  { id: "r6", vendor: "Försäkringskassan", receipt_date: "2026-04-12", currency: "SEK", total: 300, vat_amount: 0, vat_treatment: "exempt" },
  { id: "r7", vendor: "ICA", receipt_date: "2026-04-13", currency: "SEK", total: 80, vat_amount: 9.6, vat_treatment: "domestic", is_business: false },
  { id: "r8", vendor: "Tre", receipt_date: "2026-04-14", currency: "SEK", total: 8.54, vat_amount: 1.71, vat_treatment: "domestic", payment_method: "private" },
];

console.log("\n── varje verifikation balanserar, i hela ören ──");
const b = bokforUnderlag({ invoices, receipts });
chk("inga obalanserade", b.obalanserade, []);
chk("alla belopp är heltal öre", b.vers.every((v) => v.rader.every((r) => Number.isInteger(r.ore) && r.ore !== 0)), true);
chk("13 verifikationer, 2 utelämnade", [b.vers.length, b.utelamnade.length], [13, 2]);
chk("obetald faktura och privat kvitto är de utelämnade", b.utelamnade.map((u) => u.label), ["2026-0007", "ICA 2026-04-13"]);
chk("inget utelämnat är allvarligt", b.utelamnade.filter((u) => u.allvarlig).length, 0);

console.log("── huvudbokens rutor = lib/moms.js, ruta för ruta ──");
/* i5 har ingen uppdelning, så moms.js räknar den rätt — se separat test nedan. */
const huvudbok = rutorUrVerifikationer(b.vers, { from: "2026-04-01", to: "2026-06-30" });
const motor = computeMoms({ invoices, receipts }).rutor;
for (const k of Object.keys(huvudbok)) chk(`${k}`, huvudbok[k], motor[k]);

console.log("── kontona är de rätta ──");
const v = (id) => b.vers.find((x) => x.kalla_id === id);
chk("EU-tjänst såld → 3308, ruta 39 (inte 3231)", v("i3").rader.find((r) => r.konto === "3308")?.ruta, 39);
chk("tjänst utanför EU → 3305, ruta 40", v("i4").rader.find((r) => r.konto === "3305")?.ruta, 40);
chk("blandad faktura: 3001 och 3003", [konto(v("i2"), "3001"), konto(v("i2"), "3003")], [-100000, -50000]);
chk("ändringsfaktura vänder tecknen", [konto(v("i6"), "1930"), konto(v("i6"), "3001"), konto(v("i6"), "2611")], [-100000, 80000, 20000]);
chk("EUR-faktura bokförs i SEK", [konto(v("i5"), "1930"), konto(v("i5"), "3001"), konto(v("i5"), "2611")], [1400000, -1120000, -280000]);

console.log("── delvis privat köp: privata delen är ett uttag, inte en kostnad ──");
/* 250 kr varav 50 moms, hälften privat: 100 kostnad, 25 moms, 125 uttag. */
chk("kostnad 100 kr", konto(v("r2"), "6991"), 10000);
chk("ingående moms 25 kr", konto(v("r2"), "2641"), 2500);
chk("eget uttag 125 kr", konto(v("r2"), "2013"), 12500);

console.log("── köpt tjänst från utlandet: kostnaden räknas en gång ──");
chk("6540 bär kostnaden", konto(v("r4"), "6540"), 19854);
chk("4535 och 4598 tar ut varandra", konto(v("r4"), "4535") + konto(v("r4"), "4598"), 0);
chk("utgående och ingående moms tar ut varandra", konto(v("r4"), "2614") + konto(v("r4"), "2645"), 0);
chk("4535 bär ruta 21", v("r4").rader.find((r) => r.konto === "4535").ruta, 21);
chk("utanför EU: 4531, ruta 22", v("r3").rader.find((r) => r.konto === "4531").ruta, 22);

console.log("── uppdelning som inte stämmer med summorna ──");
const fel = konteraFaktura({ id: "q", invoice_number: "X", paid_at: "2026-04-01", currency: "SEK", subtotal: 1500, vat_amount: 310, total: 1810,
  vat_breakdown: [{ rate: 25, net: 1000, vat: 250 }, { rate: 6, net: 500, vat: 30 }] });
chk("balanserar ändå", obalans(fel.ver), 0);
chk("och säger till", fel.varningar.some((w) => w.includes("stämmer inte")), true);

console.log("── före momsregistreringen är momsen en kostnad ──");
/* Tres räkning 27 april 2026, momsregistrerad från 29 april. Det här kvittot var
   hela skillnaden mellan appens Q2 (249 kr tillbaka) och det som lämnades (214). */
const tre = { id: "t", vendor: "Tre", receipt_date: "2026-04-27", currency: "SEK", total: 178, vat_amount: 35.6, vat_treatment: "domestic", bas_account: "6212" };
const fore = konteraKvitto(tre, { momsregFran: "2026-04-29" });
chk("inget avdrag", konto(fore.ver, "2641"), 0);
chk("hela beloppet på 6212", konto(fore.ver, "6212"), 17800);
chk("ingen momsruta", fore.ver.rader.some((r) => r.ruta != null), false);
chk("och det sägs", fore.varningar.some((w) => w.includes("före momsregistreringen")), true);
const efter = konteraKvitto({ ...tre, receipt_date: "2026-04-29" }, { momsregFran: "2026-04-29" });
chk("på registreringsdagen: avdrag", konto(efter.ver, "2641"), 3560);

console.log("── betalt med egna pengar ──");
chk("krediteras 2018, inte 1930", [konto(v("r8"), "2018"), konto(v("r8"), "1930")], [-854, 0]);

console.log("── motsägelser bokförs inte ──");
let x = konteraKvitto({ id: "q", vendor: "Adobe", receipt_date: "2026-04-01", total: 1000, vat_amount: 243.38, vat_treatment: "rc_eu" });
chk("omvänd moms med moms på raden → utelämnad, allvarlig", [!!x.utelamnad, x.utelamnad?.allvarlig], [true, true]);
x = konteraFaktura({ id: "q", invoice_number: "X", paid_at: "2026-04-01", total: 1250, vat_amount: 250, subtotal: 1000, reverse_charge: true });
chk("faktura med omvänd moms och moms → utelämnad", !!x.utelamnad, true);
x = konteraFaktura({ id: "q", invoice_number: "X", paid_at: "2026-04-01", currency: "EUR", total: 100, vat_amount: 25, subtotal: 75 });
chk("EUR utan omräkning → utelämnad, allvarlig", x.utelamnad?.allvarlig, true);
x = konteraKvitto({ id: "q", vendor: "Okänd", receipt_date: null, total: 10 });
chk("kvitto utan datum → utelämnat, allvarligt", x.utelamnad?.allvarlig, true);

console.log("── bokföringsdagen är svensk ──");
chk("23.30 UTC 30 juni är 1 juli i Malmö", svensktDatum("2026-06-30T23:30:00Z"), "2026-07-01");
chk("ett rent datum lämnas orört", svensktDatum("2026-06-30"), "2026-06-30");

console.log("── öre ──");
chk("8,54 × 25 % avrundas uppåt", tillOre(2.135), 214);
chk("negativt belopp halva bort från noll", tillOre(-2.135), -214);

console.log("── fel som huvudboken rättar i lib/moms.js ──");
/* EUR-faktura MED fryst uppdelning: moms.js läser uppdelningen i euro rakt in i
   ruta 05 och 10. Huvudboken fördelar SEK-beloppen. När moms.js rättas ska de två
   stämma igen — byt då förväntningen på den sista raden. */
const eurBd = { id: "e", invoice_number: "2026-0099", paid_at: "2026-05-04T09:00:00Z", currency: "EUR", subtotal: 1000, vat_amount: 250, total: 1250,
  total_sek: 14000, vat_sek: 2800, vat_breakdown: [{ rate: 25, net: 1000, vat: 250, gross: 1250 }], buyer_country: "SE" };
const hb = rutorUrVerifikationer(bokforUnderlag({ invoices: [eurBd] }).vers);
chk("huvudboken: ruta 05 = 11 200 kr", hb.r05, 11200);
chk("huvudboken: ruta 10 = 2 800 kr", hb.r10, 2800);
chk("moms.js: ruta 05 = 1 000 (euro, fel)", computeMoms({ invoices: [eurBd] }).rutor.r05, 1000);

console.log(`\n${pass} passed, ${fail} failed\n`);
if (fail) process.exit(1);
