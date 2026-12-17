/* ═════════════════════════════════════════════════════════════════════════════
   lib/bokforing.js — från underlag till verifikation, på ett enda ställe
   ─────────────────────────────────────────────────────────────────────────────
   VARFÖR DEN HÄR FILEN FINNS

   Fram till nu fanns bokföringen på två ställen som inte visste om varandra:

     lib/moms.js      räknade momsrutorna direkt ur kvitton och fakturor
     scripts/sie.mjs  räknade fram verifikationer ur samma rader, i minnet,
                      varje gång filen skrevs — och kastade dem sedan

   Två motorer över samma data glider isär. Det hade de redan gjort:
     · sie.mjs bokförde EU-tjänsteförsäljning på 3231, som är omvänd moms inom
       byggsektorn (ruta 41). Rätt är 3308 → ruta 39, och 3305 → ruta 40 utanför EU.
     · sie.mjs skilde inte EU från resten av världen alls; moms.js gjorde det.
     · Ingen av dem bokförde den privata delen av ett delvis privat köp. Hela
       beloppet minus momsen blev kostnad, även när business_share var 0,5.

   Här finns EN funktion per underlagstyp. Den returnerar en verifikation med
   belopp i hela ören och en momsruta på varje rad som berör deklarationen.
   Huvudboken (migration 019) lagrar den. Momsdeklarationen blir en summa per
   ruta. SIE-filen blir en utskrift av huvudboken. Ingenting räknas två gånger.

   KONTANTMETODEN
   Fakturor bokförs den dag pengarna kom (paid_at, i svensk tid), kvitton på
   kvittodatum — samma regel som lib/moms.js och de deklarationer som redan
   lämnats. Vid årsskiftet ska obetalda kund- och leverantörsfakturor ändå
   bokföras (BFL 5 kap. 2 §); det är bokslutets jobb, inte den här filens.

   INGET HÄR GISSAR
   Ett underlag som inte går att bokföra utan att hitta på ett belopp blir inte
   en verifikation. Det blir en rad i `utelamnade` med ett skäl som säger vad
   som behöver göras. Allvarliga skäl (ska med men kan inte) är markerade.

   Ren funktion: ingen databas, ingen klocka utom vid paid_at → svenskt datum.
   Importeras med .js-ändelse så att `npm test` kör den under ren Node.
   ═════════════════════════════════════════════════════════════════════════════ */

/* ── Konton (BAS 2026, den del en enskild firma på kontantmetoden rör) ────── */
export const KONTON = {
  "1930": "Företagskonto / affärskonto",
  "2013": "Övriga egna uttag",
  "2018": "Övriga egna insättningar",
  "2611": "Utgående moms på försäljning inom Sverige, 25 %",
  "2621": "Utgående moms på försäljning inom Sverige, 12 %",
  "2631": "Utgående moms på försäljning inom Sverige, 6 %",
  "2614": "Utgående moms omvänd betalningsskyldighet, 25 %",
  "2641": "Debiterad ingående moms",
  "2645": "Beräknad ingående moms på förvärv från utlandet",
  "3001": "Försäljning inom Sverige, 25 % moms",
  "3002": "Försäljning inom Sverige, 12 % moms",
  "3003": "Försäljning inom Sverige, 6 % moms",
  "3004": "Försäljning inom Sverige, momsfri",
  "3305": "Försäljning tjänster till land utanför EU",
  "3308": "Försäljning tjänster till annat EU-land",
  "4531": "Inköp av tjänster från land utanför EU, 25 % moms",
  "4535": "Inköp av tjänster från annat EU-land, 25 %",
  "4598": "Justering, omvänd moms",
  "5410": "Förbrukningsinventarier",
  "5611": "Drivmedel personbil",
  "5800": "Resekostnader",
  "5830": "Logi vid tjänsteresa",
  "5900": "Reklam och PR",
  "6071": "Representation, avdragsgill",
  "6110": "Kontorsmateriel",
  "6212": "Mobiltelefon",
  "6230": "Datakommunikation",
  "6250": "Porto",
  "6310": "Företagsförsäkringar",
  "6530": "Redovisningstjänster",
  "6540": "IT-tjänster",
  "6550": "Konsultarvoden",
  "6570": "Bankkostnader",
  "6991": "Övriga externa kostnader, avdragsgilla",
  "6992": "Övriga externa kostnader, ej avdragsgilla",
  "7611": "Fortbildning",
};

const FORSALJNING = { 25: "3001", 12: "3002", 6: "3003" };
const UTG_MOMS    = { 25: "2611", 12: "2621", 6: "2631" };
const UTG_RUTA    = { 25: 10, 12: 11, 6: 12 };

/* Rutor vars belopp står på kreditsidan (försäljning, utgående moms). Deras
   värde i deklarationen är minus radsumman; övriga rutor är radsumman. */
export const KREDITRUTOR = new Set([5, 6, 7, 8, 10, 11, 12, 30, 31, 32, 35, 36, 37, 38, 39, 40, 41, 42, 60, 61, 62]);
export const RUTOR = new Set([...KREDITRUTOR, 20, 21, 22, 23, 24, 48, 50]);

const EU = new Set(["AT","BE","BG","HR","CY","CZ","DK","EE","FI","FR","DE","GR","HU","IE","IT","LV","LT","LU","MT","NL","PL","PT","RO","SK","SI","ES","SE"]);

/* ── Öre ─────────────────────────────────────────────────────────────────────
   Samma avrundning som lib/kronor.js (decimal snap, sedan halva bort från noll)
   men till ett HELTAL öre. Huvudboken lagrar bigint; flyttal når den aldrig. */
export function tillOre(n) {
  if (n == null || n === "") return null;
  const v = Number(n);
  if (!Number.isFinite(v)) return null;
  const s = Number((v * 100).toFixed(6));
  return s < 0 ? -Math.round(-s) : Math.round(s);
}

/** Heltal öre gånger en faktor, avrundat halva bort från noll. */
function del(ore, faktor) {
  const s = Number((ore * faktor).toFixed(6));
  return s < 0 ? -Math.round(-s) : Math.round(s);
}

/** paid_at är en timestamptz. Bokföringsdagen är den svenska kalenderdagen. */
export function svensktDatum(v) {
  if (v == null) return null;
  const s = String(v);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/* SEK-belopp i öre. Samma källor och samma ordning som sek() i lib/moms.js:
   lagrad omräkning först, fx_rate som reserv, annars null — aldrig dagens kurs. */
function sekBelopp(row) {
  const cur = String(row.currency || "SEK").toUpperCase();
  if (cur === "SEK") {
    return { brutto: tillOre(row.total), moms: tillOre(row.vat_amount) };
  }
  let b = row.total_sek, m = row.vat_sek;
  if (b == null && row.fx_rate && row.total != null) b = Number(row.total) * Number(row.fx_rate);
  if (m == null && row.fx_rate && row.vat_amount != null) m = Number(row.vat_amount) * Number(row.fx_rate);
  return { brutto: tillOre(b), moms: tillOre(m) };
}

/* Ändringsdetektor, inte säkerhet: säger om ett underlag bokförts med ett annat
   innehåll än det har i dag (kvittot har rättats sedan dess). FNV-1a, 32 bit. */
export function fingeravtryck(ver) {
  const s = JSON.stringify([ver.datum, ver.rader.map((r) => [r.konto, r.ore, r.ruta ?? null])]);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}

function rensa(rader) {
  return rader.filter((r) => r.ore !== 0);
}

function verifikation(bas, datum, text, motpart, rader) {
  const v = { ...bas, datum, text: text.slice(0, 200), motpart: motpart || null, rader: rensa(rader) };
  v.fingeravtryck = fingeravtryck(v);
  return v;
}

/** Summan av en verifikations rader. Noll, annars är den ingen verifikation. */
export function obalans(ver) {
  return ver.rader.reduce((a, r) => a + r.ore, 0);
}

/* ═════════════════════════════════════════════════════════════════════════════
   FAKTURA
   ═════════════════════════════════════════════════════════════════════════════ */

/**
 * @param {object} inv  rad ur studio_invoices; buyer_country och client_name
 *                      läggs på av anroparen (från studio_clients)
 * @returns {{ ver?, utelamnad?, varningar: string[] }}
 */
export function konteraFaktura(inv) {
  const ref = inv.invoice_number || String(inv.id || "").slice(0, 8) || "utan nummer";
  const varningar = [];
  const ute = (skal, allvarlig = false) => ({ utelamnad: { kind: "Faktura", label: ref, skal, allvarlig }, varningar });

  if (!inv.paid_at) {
    return ute(inv.status === "cancelled"
      ? "makulerad — aldrig betald, ingen intäkt under kontantmetoden"
      : `obetald (${inv.status || "okänd status"}) — bokförs den dag betalningen kommer`);
  }
  const datum = svensktDatum(inv.paid_at);
  const sek = sekBelopp(inv);
  if (sek.brutto == null || sek.moms == null) {
    return ute(`${inv.currency} utan SEK-omräkning — kör npm run fx`, true);
  }
  const { brutto, moms } = sek;
  const netto = brutto - moms;
  const motpart = inv.client_name || inv.studio_clients?.name || null;
  const bas = { kalla: "faktura", kalla_id: inv.id ?? null, idempotens: `faktura:${inv.id ?? ref}` };
  const text = `${inv.document_type === "credit_note" ? "Ändringsfaktura" : "Faktura"} ${ref}${motpart ? " " + motpart : ""}`;
  const rader = [{ konto: "1930", ore: brutto }];

  /* Omvänd betalningsskyldighet och momsfri försäljning har ingen moms. Står det
     ändå moms på fakturan säger raden två saker som inte kan vara sanna samtidigt;
     den bokförs inte förrän någon bestämt vilken av dem som gäller. */
  if (inv.reverse_charge || inv.vat_exempt_note) {
    if (moms !== 0) {
      return ute(`${inv.reverse_charge ? "omvänd betalningsskyldighet" : "momsfri"} men ${(moms / 100).toFixed(2)} kr moms på fakturan — de kan inte båda stämma`, true);
    }
    if (inv.reverse_charge) {
      const land = String(inv.buyer_country || "SE").toUpperCase();
      const eu = land !== "SE" && EU.has(land);
      if (land === "SE") varningar.push(`Faktura ${ref}: omvänd betalningsskyldighet till en svensk köpare — bokförd som export (ruta 40). Gäller det byggtjänster hör den till ruta 41.`);
      rader.push({ konto: eu ? "3308" : "3305", ore: -netto, ruta: eu ? 39 : 40 });
    } else {
      rader.push({ konto: "3004", ore: -netto, ruta: 42 });
    }
    return { ver: verifikation(bas, datum, text, motpart, rader), varningar };
  }

  /* Inhemsk försäljning, delad per momssats. Den frysta uppdelningen står i
     fakturans valuta; i SEK fördelas de omräknade beloppen i samma proportion,
     och sista satsen tar avrundningsöret så att summan alltid går jämnt upp.
     (lib/moms.js läser uppdelningen rakt av — i euro — se testet för det.) */
  const isSek = String(inv.currency || "SEK").toUpperCase() === "SEK";
  const bd = Array.isArray(inv.vat_breakdown) && inv.vat_breakdown.length ? inv.vat_breakdown : null;
  let delar;
  if (bd) {
    const rows = bd.map((b) => ({ rate: Number(b.rate), net: Number(b.net || 0), vat: Number(b.vat || 0) }));
    const sumNet = rows.reduce((a, r) => a + r.net, 0);
    const sumVat = rows.reduce((a, r) => a + r.vat, 0);
    delar = rows.map((r) => ({
      rate: r.rate,
      netto: isSek ? tillOre(r.net) : (sumNet ? del(netto, r.net / sumNet) : 0),
      moms: isSek ? tillOre(r.vat) : (sumVat ? del(moms, r.vat / sumVat) : 0),
    }));
    const restN = netto - delar.reduce((a, d) => a + d.netto, 0);
    const restM = moms - delar.reduce((a, d) => a + d.moms, 0);
    if (Math.abs(restN) > delar.length || Math.abs(restM) > delar.length) {
      varningar.push(`Faktura ${ref}: momsuppdelningen (${((netto - restN) / 100).toFixed(2)} + ${((moms - restM) / 100).toFixed(2)}) stämmer inte med fakturans summor (${(netto / 100).toFixed(2)} + ${(moms / 100).toFixed(2)}). Summorna har bokförts.`);
    }
    const sista = delar[delar.length - 1];
    sista.netto += restN;
    sista.moms += restM;
  } else {
    const rate = netto ? Math.round((moms / netto) * 100) : 0;
    if (moms) varningar.push(`Faktura ${ref} saknar sparad momsuppdelning — satsen härleddes till ${rate} %.`);
    delar = [{ rate: moms ? rate : 0, netto, moms }];
  }

  for (const d of delar) {
    if (d.rate === 0) {
      if (d.moms) return ute(`rad med 0 % moms bär ${(d.moms / 100).toFixed(2)} kr moms`, true);
      /* En 0 %-rad på en svensk faktura utan angiven grund är inte momsfri
         försäljning förrän någon sagt varför. lib/moms.js lägger den i ruta 05. */
      if (!inv.vat_exempt_note && d.netto) varningar.push(`Faktura ${ref}: rad med 0 % moms utan angiven grund för undantag — bokförd som momsfri (ruta 42).`);
      rader.push({ konto: "3004", ore: -d.netto, ruta: 42 });
      continue;
    }
    if (!FORSALJNING[d.rate]) return ute(`momssats ${d.rate} % finns inte i Sverige (25, 12, 6 eller 0)`, true);
    rader.push({ konto: FORSALJNING[d.rate], ore: -d.netto, ruta: 5 });
    rader.push({ konto: UTG_MOMS[d.rate], ore: -d.moms, ruta: UTG_RUTA[d.rate] });
  }
  return { ver: verifikation(bas, datum, text, motpart, rader), varningar };
}

/* ═════════════════════════════════════════════════════════════════════════════
   KVITTO
   ═════════════════════════════════════════════════════════════════════════════ */

/**
 * @param {object} rc         rad ur studio_receipts
 * @param {object} [opts]
 * @param {string} [opts.momsregFran]  vat_registered_from ur inställningarna
 * @returns {{ ver?, utelamnad?, varningar: string[] }}
 */
export function konteraKvitto(rc, { momsregFran } = {}) {
  const label = `${rc.vendor || "Kvitto"} ${rc.receipt_date || ""}`.trim();
  const varningar = [];
  const ute = (skal, allvarlig = false) => ({ utelamnad: { kind: "Kvitto", label, skal, allvarlig }, varningar });

  if (rc.status === "rejected") return ute("avvisat i granskningen");
  if (rc.duplicate_of) return ute("ett annat underlag för samma köp — kostnaden ligger på originalet");
  if (rc.is_business === false) return ute("markerat som privat");
  if (!rc.receipt_date) return ute("saknar datum — kan inte bokföras", true);

  const sek = sekBelopp(rc);
  if (sek.brutto == null) return ute(`${rc.currency} utan SEK-omräkning — kör npm run fx`, true);
  const brutto = sek.brutto;
  const moms = sek.moms ?? 0;
  const datum = rc.receipt_date;

  const andel = rc.business_share == null || rc.business_share === "" ? 1 : Number(rc.business_share);
  if (!(andel >= 0 && andel <= 1)) return ute(`andel affär ${rc.business_share} ligger inte mellan 0 och 1`, true);
  const avdragsgill = rc.is_deductible !== false;
  const kostKonto = String(rc.bas_account || (avdragsgill ? "6991" : "6992"));
  /* Betalt med egna pengar är en insättning i firman, inte ett uttag ur kontot. */
  const betalKonto = rc.payment_method === "private" ? "2018" : "1930";

  const bas = { kalla: "kvitto", kalla_id: rc.id ?? null, idempotens: `kvitto:${rc.id ?? label}` };
  const text = `${rc.vendor || "Kvitto"}${rc.category ? " – " + rc.category : ""}`;
  const rader = [];

  switch (rc.vat_treatment) {
    case "rc_eu":
    case "rc_non_eu": {
      if (moms > 0) {
        return ute(`omvänd betalningsskyldighet men ${(moms / 100).toFixed(2)} kr moms — de kan inte båda stämma. ` +
          `Debiterade leverantören moms är behandlingen "oss_non_ded"; annars ska momsbeloppet vara 0`, true);
      }
      /* Bokio/BAS-mönstret: kostnaden står på sitt riktiga konto (6540 för en
         SaaS-tjänst), 4535/4531 bär beskattningsunderlaget till ruta 21/22 och
         4598 tar ut det igen, så resultatet påverkas bara en gång. Utgående och
         ingående moms tar ut varandra. */
      const eu = rc.vat_treatment === "rc_eu";
      const ut = del(brutto, 0.25);
      const kost = del(brutto, andel);
      rader.push({ konto: kostKonto, ore: kost });
      rader.push({ konto: "2013", ore: brutto - kost });
      rader.push({ konto: eu ? "4535" : "4531", ore: brutto, ruta: eu ? 21 : 22 });
      rader.push({ konto: "4598", ore: -brutto });
      rader.push({ konto: "2614", ore: -ut, ruta: 30 });
      if (avdragsgill) rader.push({ konto: "2645", ore: ut, ruta: 48 });
      else rader.push({ konto: kostKonto, ore: ut });
      rader.push({ konto: betalKonto, ore: -brutto });
      if (andel < 1) varningar.push(`${label}: delvis privat förvärv med omvänd moms — momsen är beräknad på hela beloppet, som i lib/moms.js. Kontrollera med Sina.`);
      break;
    }
    case "domestic": {
      /* Före momsregistreringen finns ingen avdragsrätt för löpande kostnader —
         verksamheten var momsbefriad under omsättningsgränsen. Momsen är då en del
         av kostnaden. Det var så Q2 2026 lämnades för hand (214 kr), och det är
         exakt de 35,60 kr för Tres räkning 27 april som skilde appens 249 kr från
         det beloppet. Undantaget är förvärv inför starten av den momspliktiga
         verksamheten; det kan inte avgöras ur kvittot och avgörs därför inte här. */
      const foreReg = !!(momsregFran && datum < momsregFran);
      const avdrag = avdragsgill && moms && !foreReg ? del(moms, andel) : 0;
      const affar = del(brutto, andel);
      rader.push({ konto: kostKonto, ore: affar - avdrag });
      if (avdrag) rader.push({ konto: "2641", ore: avdrag, ruta: 48 });
      rader.push({ konto: "2013", ore: brutto - affar });
      rader.push({ konto: betalKonto, ore: -brutto });
      if (foreReg && avdragsgill && moms) {
        varningar.push(`${label}: före momsregistreringen ${momsregFran} — momsen ${(del(moms, andel) / 100).toFixed(2)} kr är bokförd som kostnad, inte som avdrag. Var det ett förvärv inför starten kan den dras av.`);
      }
      break;
    }
    case "oss_non_ded":
    case "exempt":
    default: {
      if (!rc.vat_treatment && moms) varningar.push(`${label}: ingen momsbehandling satt — bokförd som kostnad utan momsavdrag.`);
      if (rc.vat_treatment === "oss_non_ded" && moms) varningar.push(`${label}: ${(moms / 100).toFixed(2)} kr utländsk moms kan inte dras av. Ge leverantören ditt momsnummer.`);
      const affar = del(brutto, andel);
      rader.push({ konto: kostKonto, ore: affar });
      rader.push({ konto: "2013", ore: brutto - affar });
      rader.push({ konto: betalKonto, ore: -brutto });
    }
  }

  if (brutto === 0) return ute("nollbelopp — inget att bokföra");
  return { ver: verifikation(bas, datum, text, rc.vendor, rader), varningar };
}

/* ═════════════════════════════════════════════════════════════════════════════
   ALLT PÅ EN GÅNG
   ═════════════════════════════════════════════════════════════════════════════ */

/**
 * Bokför en uppsättning underlag. Varje rad blir antingen en verifikation eller
 * en post i `utelamnade` — ingenting försvinner tyst.
 */
export function bokforUnderlag({ invoices = [], receipts = [], settings = null } = {}) {
  const vers = [], utelamnade = [], varningar = [], obalanserade = [];
  const momsregFran = settings?.vat_registered_from ? String(settings.vat_registered_from).slice(0, 10) : null;

  for (const inv of invoices) {
    const r = konteraFaktura(inv);
    varningar.push(...r.varningar);
    if (r.utelamnad) utelamnade.push(r.utelamnad); else vers.push(r.ver);
  }
  for (const rc of receipts) {
    const r = konteraKvitto(rc, { momsregFran });
    varningar.push(...r.varningar);
    if (r.utelamnad) utelamnade.push(r.utelamnad); else vers.push(r.ver);
  }
  for (const v of vers) {
    const d = obalans(v);
    if (d !== 0) obalanserade.push({ text: v.text, datum: v.datum, diff: d });
  }
  vers.sort((a, b) => a.datum.localeCompare(b.datum) || a.kalla.localeCompare(b.kalla) || a.idempotens.localeCompare(b.idempotens));
  return { vers, utelamnade, varningar, obalanserade };
}

/**
 * Momsdeklarationens rutor ur verifikationer — summan per ruta, inget annat.
 * Samma form som computeMoms().rutor i lib/moms.js (kronor med ören), så att
 * de två kan jämföras ruta för ruta.
 */
export function rutorUrVerifikationer(vers, { from, to } = {}) {
  const ore = {};
  for (const v of vers) {
    if (from && v.datum < from) continue;
    if (to && v.datum > to) continue;
    for (const r of v.rader) {
      if (r.ruta == null) continue;
      ore[r.ruta] = (ore[r.ruta] || 0) + (KREDITRUTOR.has(r.ruta) ? -r.ore : r.ore);
    }
  }
  const rutor = {};
  for (const n of [5, 6, 7, 8, 10, 11, 12, 20, 21, 22, 23, 24, 30, 31, 32, 35, 36, 37, 38, 39, 40, 41, 42, 48]) {
    rutor[`r${String(n).padStart(2, "0")}`] = (ore[n] || 0) / 100;
  }
  const utg = [10, 11, 12, 30, 31, 32, 60, 61, 62].reduce((a, n) => a + (ore[n] || 0), 0);
  rutor.r49 = (utg - (ore[48] || 0)) / 100;
  return rutor;
}
