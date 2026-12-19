/* tests/notis.test.mjs — vad nedräkningen får säga, och när.
 *
 *   npm test
 *
 * Varje fall här är något som skulle ha nått låsskärmen och varit fel. En notis
 * läses utan förbehåll bredvid, så den har en hårdare sanningströskel än resten
 * av appen: inget "försenad", inga påhittade dagar, inget tyst bortfall.
 *
 * Lägg till ett fall här INNAN nästa bugg rättas.
 */
import { momsNotiser, TROSKLAR_FORE, TROSKLAR_EFTER } from "../lib/moms-notis.js";

let pass = 0, fail = 0;
const chk = (n, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log(ok ? "  PASS" : "  FAIL", n, ok ? "" : `\n      got ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`);
  ok ? pass++ : fail++;
};

const kommande = (dagar) => ({
  perioder: [{ key: "2026-Q4", status: "pågående", deadline: "2027-02-12",
               dagar_till_deadline: dagar, start: "2026-10-01", end: "2026-12-31" }],
  oregistrerade: [],
});
const oreg = (dagarForsenad) => ({
  perioder: [],
  oregistrerade: [{ key: "2026-Q3", deadline: "2026-11-12",
                    dagar_forsenad: dagarForsenad, avgift_om_oredovisad: 625 }],
});

console.log("\n── nedräkningen hörs på trösklarna, inte varje dag ──");
chk("55 dagar kvar: tyst", momsNotiser({ status: kommande(55) }).length, 0);
chk("30 dagar kvar: hörs", momsNotiser({ status: kommande(30) }).length, 1);
chk("20 dagar kvar: samma nyckel som 30",
    momsNotiser({ status: kommande(20) })[0].nyckel, "moms:2026-Q4:fore:30");
chk("14 dagar kvar: egen nyckel",
    momsNotiser({ status: kommande(14) })[0].nyckel, "moms:2026-Q4:fore:14");

/* Buggen: traffad() krävde exakt dagsträff, så ett cron-avbrott på ett dygn
   åt upp hela notisen. Just det funktionens kommentar lovade att förhindra. */
console.log("── en missad cron-dag får inte äta upp en tröskel ──");
chk("29 dagar kvar träffar 30:an",
    momsNotiser({ status: kommande(29) })[0].nyckel, "moms:2026-Q4:fore:30");
chk("6 dagar kvar träffar 7:an",
    momsNotiser({ status: kommande(6) })[0].nyckel, "moms:2026-Q4:fore:7");
chk("36 dagar oregistrerad träffar 30:an",
    momsNotiser({ status: oreg(36) })[0].nyckel, "moms:2026-Q3:oreg:30");

/* Tröskeln är bara nyckel. Säger texten "30 dagar kvar" en dag då det är 29
   har appen ljugit om en siffra den kunde räkna ut exakt. */
console.log("── texten räknar riktiga dagar, inte tröskeln ──");
chk("29 dagar kvar står som 29", momsNotiser({ status: kommande(29) })[0].titel,
    "29 dagar kvar till momsdeklarationen");
chk("1 dag böjs i singular", momsNotiser({ status: kommande(1) })[0].titel,
    "1 dag kvar till momsdeklarationen");
chk("sista dagen säger idag", momsNotiser({ status: kommande(0) })[0].titel,
    "Momsdeklarationen för 2026-Q4 ska lämnas idag");

console.log("── vetot: appen vet bara vad som är registrerat här ──");
const allt = [
  ...momsNotiser({ status: kommande(30), okategoriserade: 90 }),
  ...momsNotiser({ status: kommande(0) }),
  ...momsNotiser({ status: oreg(1) }),
  ...momsNotiser({ status: oreg(36) }),
  ...momsNotiser({ status: oreg(90) }),
].map((n) => `${n.titel} ${n.text}`).join(" ");
chk("ordet 'försenad' förekommer aldrig", /försenad/i.test(allt), false);
chk("ingen notis påstår att något ÄR obetalt", /du är skyldig|obetald|skuld/i.test(allt), false);
chk("oregistrerad period säger 'ingen inlämning'",
    /ingen inlämning är noterad/.test(momsNotiser({ status: oreg(36) })[0].text), true);
chk("avgiften är villkorad, inte ett belopp man är skyldig",
    /Har du inte det är avgiften 625 kr/.test(momsNotiser({ status: oreg(36) })[0].text), true);

console.log("── siffran i notisen räknas, den antas inte ──");
chk("90 okategoriserade nämns",
    /90 bankrader saknar kategori/.test(momsNotiser({ status: kommande(30), okategoriserade: 90 })[0].text), true);
chk("1 rad böjs i singular",
    /1 bankrad saknar kategori/.test(momsNotiser({ status: kommande(30), okategoriserade: 1 })[0].text), true);
chk("0 rader nämns inte alls",
    /saknar kategori/.test(momsNotiser({ status: kommande(30), okategoriserade: 0 })[0].text), false);

console.log("── tålighet ──");
chk("utan status: inget kastas", momsNotiser({}).length, 0);
chk("utan argument alls: inget kastas", momsNotiser().length, 0);
chk("lämnad period ger ingen notis",
    momsNotiser({ status: { perioder: [{ key: "2026-Q2", status: "lämnad", dagar_till_deadline: 3 }], oregistrerade: [] } }).length, 0);
chk("trösklarna är de dokumenterade", [TROSKLAR_FORE, TROSKLAR_EFTER], [[30,14,7,3,1,0],[1,30,60,90]]);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
