/* ═════════════════════════════════════════════════════════════════════════════
   lib/moms-notis.js — vad nedräkningen får säga, och när
   ─────────────────────────────────────────────────────────────────────────────
   Styrelsens dom 18 dec: telefonens uppgift är "inget glider förbi", och det
   enda i appen som ingen kalkyl gör är att höras innan Skatteverket hör av sig.
   Men vetot kom med samma dom: appen vet bara vad som är REGISTRERAT här, aldrig
   vad som lämnats hos Skatteverket. Den regeln gäller i en notis också — mer där
   än någon annanstans, för en notis läses på låsskärmen utan förbehåll bredvid.

   Därför två sorters besked, och aldrig ett tredje:

     före deadline   "Q4 ska deklareras senast 12 februari — om 14 dagar."
                     Ett faktum. Datumet står i lagen, dagarna är aritmetik.

     efter deadline  "Ingen inlämning registrerad för Q3."
                     Inte "försenad". Appen vet inte om den är det.

   Tystnad räknas som ett besked. En notis varje morgon tills deadlinen passerar
   är brus man sveper bort, och nästa gång det är allvar sveper man bort den med.
   Därför trösklar: nedräkningen hörs sex gånger på två månader, inte sextio.

   Rent räknande, inga databasanrop: allt går att testa.
   ═════════════════════════════════════════════════════════════════════════════ */

/** Dagar kvar då nedräkningen hörs. Glest långt ut, tätt vid slutet. */
export const TROSKLAR_FORE = [30, 14, 7, 3, 1, 0];

/** Dagar efter passerad deadline då en oregistrerad period påminner om sig. */
export const TROSKLAR_EFTER = [1, 30, 60, 90];

const sv = (d) => {
  const m = ["januari", "februari", "mars", "april", "maj", "juni",
             "juli", "augusti", "september", "oktober", "november", "december"];
  return `${+d.slice(8, 10)} ${m[+d.slice(5, 7) - 1]}`;
};

const dagar = (n) => (n === 1 ? "1 dag" : `${n} dagar`);

/** Tröskeln som ett antal dagar KVAR har passerat: lägsta tröskeln som ännu är
 *  >= dagarna. 29 dagar kvar träffar 30, inte ingenting. Ett exakt dagsvillkor
 *  hade gjort att ett cron-avbrott på ett dygn tyst åt upp hela notisen, och det
 *  är just det fallet funktionen finns för. */
function troskelFore(trosklar, dagarKvar) {
  const traffar = trosklar.filter((t) => t >= dagarKvar);
  return traffar.length ? Math.min(...traffar) : null;
}

/** Tröskeln som ett antal dagar EFTER deadline har passerat: högsta tröskeln som
 *  ännu är <= dagarna. 36 dagar efter träffar 30. */
function troskelEfter(trosklar, dagarEfter) {
  const traffar = trosklar.filter((t) => t <= dagarEfter);
  return traffar.length ? Math.max(...traffar) : null;
}

/**
 * Vilka notiser som ska gå ut idag.
 *
 * @param {object} arg
 * @param {object} arg.status        resultatet från momsStatus()
 * @param {number} arg.okategoriserade  bankrader utan kategori i perioden (0 = nämns inte)
 * @returns {Array<{nyckel:string, titel:string, text:string, url:string}>}
 */
export function momsNotiser({ status, okategoriserade = 0 } = {}) {
  if (!status || !Array.isArray(status.perioder)) return [];
  const ut = [];

  /* ── Nedräkningen mot nästa deadline ──────────────────────────────────── */
  const kommande = status.perioder.find(
    (p) => (p.status === "pågående" || p.status === "öppen" || p.status === "brådskande")
        && p.dagar_till_deadline >= 0
  );
  if (kommande) {
    const d = kommande.dagar_till_deadline;
    const n = troskelFore(TROSKLAR_FORE, d);
    if (n !== null) {
      const svans = okategoriserade > 0
        ? ` ${okategoriserade} bankrad${okategoriserade === 1 ? "" : "er"} saknar kategori.`
        : "";
      ut.push({
        nyckel: `moms:${kommande.key}:fore:${n}`,
        titel: d === 0
          ? `Momsdeklarationen för ${kommande.key} ska lämnas idag`
          : `${dagar(d)} kvar till momsdeklarationen`,
        text: d === 0
          ? `Sista dagen är idag, ${sv(kommande.deadline)}.${svans}`
          : `${kommande.key} ska deklareras senast ${sv(kommande.deadline)}.${svans}`,
        url: `/moms?period=${kommande.key}`,
      });
    }
  }

  /* ── Perioder utan registrerad inlämning ──────────────────────────────────
     Ordvalet är hela vetot. "Försenad" är en slutsats appen inte får dra; den
     vet bara att ingen inlämning är noterad här. Avgiften nämns som villkorad
     och aldrig som ett belopp man är skyldig. */
  for (const p of status.oregistrerade || []) {
    const n = troskelEfter(TROSKLAR_EFTER, p.dagar_forsenad);
    if (n === null) continue;
    ut.push({
      nyckel: `moms:${p.key}:oreg:${n}`,
      titel: `Ingen inlämning registrerad för ${p.key}`,
      text: `Deadlinen ${sv(p.deadline)} passerade för ${dagar(p.dagar_forsenad)} sedan och ingen inlämning är noterad `
          + `i appen. Har du lämnat den — registrera det. Har du inte det är avgiften `
          + `${p.avgift_om_oredovisad} kr.`,
      url: `/moms?period=${p.key}`,
    });
  }

  return ut;
}
