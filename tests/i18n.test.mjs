/* tests/i18n.test.mjs — ordlistan får inte gå sönder tyst.
 *
 *   npm test
 *
 * translate() faller tillbaka på nyckeln när den inte hittar en översättning.
 * Det betyder att en felstavad eller bortglömd nyckel inte kastar något: den
 * renderar "set.title" mitt på skärmen och ser ut som ett designfel. De här
 * kontrollerna fångar det innan det hamnar i en build.
 *
 * Filen läses som text, inte som modul: lib/i18n.js är "use client" och
 * innehåller JSX, så den går inte att importera i rent Node.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

let pass = 0, fail = 0;
const chk = (n, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log(ok ? "  PASS" : "  FAIL", n, ok ? "" : `\n      got ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`);
  ok ? pass++ : fail++;
};

const txt = readFileSync("lib/i18n.js", "utf8");
const svDel = txt.slice(txt.indexOf("  sv: {"), txt.indexOf("  en: {"));
const enDel = txt.slice(txt.indexOf("  en: {"));
const nycklar = (del) => (del.match(/^ {4}"[^"]+":/gm) || []).map((r) => r.trim().slice(1, -2));
const sv = nycklar(svDel), en = nycklar(enDel);

console.log("\n── ordlistan ──");
chk("inga dubblerade nycklar i sv", sv.filter((k, i) => sv.indexOf(k) !== i), []);
chk("inga dubblerade nycklar i en", en.filter((k, i) => en.indexOf(k) !== i), []);
chk("varje svensk nyckel finns på engelska", sv.filter((k) => !en.includes(k)), []);
chk("varje engelsk nyckel finns på svenska", en.filter((k) => !sv.includes(k)), []);

/* En tom sträng renderar som ingenting alls — värre än otolkad svenska. */
const tomma = (txt.match(/^ {4}"[^"]+": "",$/gm) || []);
chk("ingen nyckel är tom", tomma, []);

console.log("── varje t() i appen har en nyckel ──");
const filer = [];
(function gå(dir) {
  for (const namn of readdirSync(dir)) {
    if (namn === "node_modules" || namn === ".next") continue;
    const sökväg = join(dir, namn);
    if (statSync(sökväg).isDirectory()) gå(sökväg);
    else if (/\.jsx?$/.test(namn)) filer.push(sökväg);
  }
})("app");
(function gå(dir) {
  for (const namn of readdirSync(dir)) {
    const sökväg = join(dir, namn);
    if (statSync(sökväg).isDirectory()) gå(sökväg);
    else if (/\.jsx?$/.test(namn)) filer.push(sökväg);
  }
})("components");

const använda = new Set();
for (const f of filer) {
  for (const m of readFileSync(f, "utf8").matchAll(/\bt\(\s*"([a-z][A-Za-z0-9._]*)"/g)) använda.add(m[1]);
}
chk("inga anrop till nycklar som saknas", [...använda].filter((k) => !sv.includes(k)).sort(), []);

console.log(`\n${pass} passed, ${fail} failed  ·  ${sv.length} nycklar × 2 språk, ${använda.size} används`);
process.exit(fail ? 1 : 0);
