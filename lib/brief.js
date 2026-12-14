/* lib/brief.js — "what should I do this week", as rules, not vibes.
 *
 * Pure: no IO, no dates read from the clock except `today`, which is passed in.
 * Used by the weekly email (lib/digest.js) and the in-app /brief page, so both say
 * exactly the same thing. Bilingual since 13 Dec (styrelsens dom: ett språk per läge);
 * digest.js skickar inget locale och får därmed svenska, som förr.
 *
 * Two severities, as everywhere in the app (Law 05):
 *   atgarda — something is wrong or a deadline is close; blocks a clean return
 *   granska — worth a look; nothing breaks if it waits a week
 *
 * Every item says what to do in the imperative and links to where it is done.
 * Currency rule (styrelsens dom 13 dec): amounts in different currencies are
 * never added into one figure — they are listed per currency.
 */

import { quartersOf } from "./moms.js";
import { isForwarder, progress } from "./frakt.js";

const DAY = 86400000;
const iso = (d) => d.toISOString().slice(0, 10);
const kr = (n) => new Intl.NumberFormat("sv-SE", { maximumFractionDigits: 0 }).format(Math.round(Number(n) || 0));

export function buildAdvice({ today = new Date(), bankTx = [], receipts = [], invoices = [], tasks = [], settings = null, locale = "sv" } = {}) {
  const en = locale === "en";
  /* Affärsfickor: när settings pekar ut företagskonton räknas bara de — privata
     fickor ska inte kräva kvitton. Rader utan account_uid (CSV/PDF) är företag. */
  const bizUids = Array.isArray(settings?.business_account_uids) ? settings.business_account_uids : [];
  if (bizUids.length) bankTx = bankTx.filter((t) => !t?.account_uid || bizUids.includes(t.account_uid));
  const out = [];
  const t0 = today.getTime();
  const days = (isoDate) => Math.ceil((new Date(isoDate + "T00:00:00Z").getTime() - t0) / DAY);

  /* 1. Moms: every quarter whose deadline is still ahead and within 45 days. */
  const y = today.getUTCFullYear();
  for (const q of [...quartersOf(y - 1), ...quartersOf(y)]) {
    const d = days(q.deadline);
    if (d < 0 || d > 45 || q.end >= iso(today)) continue;
    out.push({
      sev: d <= 14 ? "atgarda" : "granska",
      title: en ? `File the momsdeklaration for ${q.label} by ${q.deadline}` : `Lämna momsdeklarationen för ${q.label} senast ${q.deadline}`,
      detail: en
        ? `${d} days left. A late return costs 625 kr in penalty even when money is coming back to you. Applies unless you have already filed it.`
        : `${d} dagar kvar. Sen deklaration kostar 625 kr i förseningsavgift även om du ska få pengar tillbaka. Gäller om du inte redan lämnat den.`,
      href: `/moms?period=${q.key}`,
    });
  }

  /* 2. Money out with no evidence behind it. */
  const unmatched = bankTx.filter((t) => Number(t.amount) < 0 && !t.matched_receipt && !t.matched_invoice);
  if (unmatched.length) {
    const big = [...unmatched].sort((a, b) => Number(a.amount) - Number(b.amount)).slice(0, 5);
    const byCur = {};
    for (const t of unmatched) byCur[t.currency || "SEK"] = (byCur[t.currency || "SEK"] || 0) + Math.abs(Number(t.amount));
    const sums = Object.entries(byCur).map(([c, v]) => `${kr(v)} ${c}`).join(" + ");
    const biggest = big.map((t) => `${t.tx_date} ${String(t.description || "").slice(0, 32)} ${kr(t.amount)} ${t.currency || "SEK"}`).join("; ");
    out.push({
      sev: unmatched.length > 5 || big.some((t) => Math.abs(t.amount) >= 10000) ? "atgarda" : "granska",
      title: en ? `${unmatched.length} outgoing payments lack a receipt or invoice` : `${unmatched.length} utbetalningar saknar kvitto eller faktura`,
      detail: en
        ? `In total ${sums}. No evidence means no deduction and no input VAT. Largest: ${biggest}.`
        : `Totalt ${sums}. Utan underlag inget avdrag och ingen ingående moms. Största: ${biggest}.`,
      href: "/bank",
    });
  }

  /* 2b. Freight/forwarder payments with an incomplete document checklist. */
  const frakt = bankTx.filter((t) => Number(t.amount) < 0 && (isForwarder(t.description) || String(t.category || "").startsWith("frakt:")))
    .map((t) => ({ t, p: progress(t) })).filter(({ p }) => p.saknas.length);
  if (frakt.length) {
    const rows = frakt.slice(0, 3).map(({ t, p }) => `${t.tx_date} ${String(t.description || "").slice(0, 28)}: ${en ? "missing" : "saknar"} ${p.saknas.slice(0, 2).join(", ").toLowerCase()}${p.saknas.length > 2 ? (en ? " and more" : " m.fl.") : ""}`).join("; ").replace(/\.$/, "") + ".";
    out.push({
      sev: "atgarda",
      title: en
        ? (frakt.length === 1 ? "One freight-forwarder payment lacks documents" : `${frakt.length} freight-forwarder payments lack documents`)
        : (frakt.length === 1 ? "En betalning till speditör saknar underlag" : `${frakt.length} betalningar till speditör saknar underlag`),
      detail: rows,
      href: "/bank",
    });
  }

  /* 3. Foreign-currency payments: the reverse-charge trap. */
  const foreign = unmatched.filter((t) => (t.currency || "SEK") !== "SEK");
  if (foreign.length) {
    out.push({
      sev: "granska",
      title: en ? `${foreign.length} payments in foreign currency — check the VAT` : `${foreign.length} betalningar i utländsk valuta — kontrollera momsen`,
      detail: en
        ? "Services bought from an EU country mean reverse charge (boxes 21, 30 and 48); outside the EU box 22. The supplier must have your VAT number on the invoice, or you get foreign VAT that cannot be deducted in Sweden."
        : "Köper du tjänster från ett EU-land blir det omvänd moms (ruta 21, 30 och 48); utanför EU ruta 22. Leverantören ska ha ditt momsnummer på fakturan, annars får du utländsk moms som inte kan dras av i Sverige.",
      href: "/bank",
    });
  }

  /* 4. No statement imported lately — the rest of this list is then blind. */
  const lastImport = bankTx.reduce((m, t) => (t.imported_at && t.imported_at > m ? t.imported_at : m), "");
  if (!lastImport || t0 - new Date(lastImport).getTime() > 14 * DAY) {
    out.push({
      sev: "granska",
      title: en ? "Import your latest bank statement" : "Lägg in senaste kontoutdraget",
      detail: lastImport
        ? (en ? `The last import was ${lastImport.slice(0, 10)}. Revolut: Account → Statement → PDF, for both the personal and the Pro account if you pay business costs from both.`
              : `Senaste importen var ${lastImport.slice(0, 10)}. Revolut: Konto → Kontoutdrag → PDF, för både privat- och Pro-kontot om du betalar företagskostnader från båda.`)
        : (en ? "No bank statement imported yet. Without it the app cannot see which payments lack evidence."
              : "Inget kontoutdrag importerat ännu. Utan det kan appen inte se vilka betalningar som saknar underlag."),
      href: "/bank",
    });
  }

  /* 5. Receipts waiting for a human. */
  const review = receipts.filter((r) => r.status === "review");
  if (review.length) {
    out.push({
      sev: "granska",
      title: en ? `${review.length} receipts await your review` : `${review.length} kvitton väntar på granskning`,
      detail: en ? "A receipt becomes a verifikation only once you have confirmed the amounts." : "Ett kvitto blir en verifikation först när du bekräftat beloppen.",
      href: "/receipts",
    });
  }

  /* 6. Customers who owe you. Per-currency sums — mixed currencies are never
        added into one figure that pretends to be kronor. */
  const overdue = invoices.filter((i) => ["sent", "overdue"].includes(i.status) && i.due_date && days(i.due_date) < 0);
  if (overdue.length) {
    const byCur = {};
    for (const i of overdue) byCur[(i.currency || "SEK").toUpperCase()] = (byCur[(i.currency || "SEK").toUpperCase()] || 0) + Number(i.total || 0);
    const sums = Object.entries(byCur).map(([c, v]) => `${kr(v)} ${c}`).join(" + ");
    out.push({
      sev: "atgarda",
      title: en ? `${overdue.length} invoices are overdue` : `${overdue.length} fakturor är förfallna`,
      detail: en
        ? `In total ${sums}. Send a reminder — late-payment interest is the reference rate + 8 percentage points.`
        : `Totalt ${sums}. Skicka en påminnelse — dröjsmålsränta är referensränta + 8 procentenheter.`,
      href: "/invoices",
    });
  }

  /* 7. Settings that make other things silently wrong. */
  if (settings && !settings.vat_number) {
    out.push({
      sev: "atgarda",
      title: en ? "The VAT number is missing in Settings" : "Momsnumret saknas i Inställningar",
      detail: en ? "Without it, VAT and invoices are computed wrong." : "Utan det räknas moms och fakturor fel.",
      href: "/settings",
    });
  }

  /* 8. Calendar-driven reminders. */
  const m = today.getUTCMonth();   // 0 = jan
  const dom = today.getUTCDate();
  const fDay = m === 0 || m === 7 ? 17 : 12;
  if (fDay - dom >= 0 && fDay - dom <= 7) {
    out.push({
      sev: "granska",
      title: en ? `F-tax is withdrawn on the ${fDay}th` : `F-skatten dras den ${fDay}:e`,
      detail: en ? "Make sure the tax account covers this month's preliminary tax." : "Se till att skattekontot täcker månadens preliminärskatt.",
      href: "/deadlines",
    });
  }
  if (m === 9 || m === 10) {
    out.push({
      sev: "granska",
      title: en ? "Reconcile your preliminary tax before year-end" : "Stäm av preliminärskatten inför årsskiftet",
      detail: en
        ? "Is the year going much better or worse than you estimated? File a new preliminär inkomstdeklaration and avoid interest or an unnecessarily large payment."
        : "Går året mycket bättre eller sämre än du uppskattade? Lämna en ny preliminär inkomstdeklaration så slipper du kostnadsränta eller onödigt stor inbetalning.",
      href: "/finansiering",
    });
  }
  if (m === 11) {
    out.push({
      sev: "granska",
      title: en ? "Prepare the year-end close" : "Förbered bokslutet",
      detail: en
        ? "At year-end, unpaid customer and supplier invoices are booked on the right year, and stock is counted. Gather the year's documents now."
        : "Vid årsskiftet ska obetalda kund- och leverantörsfakturor bokas på rätt år, och lager inventeras. Samla alla underlag för året nu.",
      href: "/documents",
    });
  }
  if (m >= 2 && m <= 4) {
    out.push({
      sev: m === 4 ? "atgarda" : "granska",
      title: en ? "Income tax return with NE attachment in May" : "Inkomstdeklaration med NE-bilaga i maj",
      detail: en
        ? "Last year's return is due in early May. The result in the app is the basis for the NE attachment."
        : "Deklarationen för förra året ska in i början av maj. Resultatet i appen är underlaget till NE-bilagan.",
      href: "/finansiering",
    });
  }

  /* 9. Open deadlines the user entered themselves, due within 14 days. */
  for (const t of tasks.filter((x) => x.status === "open" && x.due_at && new Date(x.due_at).getTime() - t0 <= 14 * DAY).slice(0, 5)) {
    out.push({
      sev: t.priority === "high" ? "atgarda" : "granska",
      title: t.title,
      detail: en ? `Due ${String(t.due_at).slice(0, 10)}.` : `Senast ${String(t.due_at).slice(0, 10)}.`,
      href: "/deadlines",
    });
  }

  return out.sort((a, b) => (a.sev === b.sev ? 0 : a.sev === "atgarda" ? -1 : 1));
}
