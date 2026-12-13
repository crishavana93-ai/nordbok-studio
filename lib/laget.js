/* lib/laget.js — the three sentences at the top of Hem.
 *
 * Deterministic, not a language model: the home screen must say the same
 * thing every time for the same books, load in milliseconds, and never invent
 * a figure. It reads what the other engines computed (resultat, skatt, moms,
 * brief) and puts it into plain Swedish — or, since 13 Dec, plain English:
 * styrelsens dom var att EN-läget inte får svara på två språk.
 */

import { money, daysPhrase } from "./format.js";

const kr = (n) => money(Math.round(Number(n) || 0), { decimals: 0 }).text;
const amt = (t) => `${new Intl.NumberFormat("sv-SE", { maximumFractionDigits: 0 }).format(Math.abs(Number(t.amount) || 0))} ${t.currency || "SEK"}`;
/* SUMUP *CIGARR and CLASQUIN T.I. INTERCARGO are not how a person says a name. */
const namn = (t) => {
  const raw = String(t.description || "").split(" · ")[0].trim();
  if (raw !== raw.toUpperCase()) return raw;
  return raw.toLowerCase().replace(/(^|[\s.\-])([a-zåäö])/g, (m, a, b) => a + b.toUpperCase()).replace(/\b([A-Z])\.([A-Z])\./g, "$1.$2.");
};

export { namn as vendorName };

const enDays = (d) => (!Number.isFinite(d) ? "deadline passed" : d < 0 ? `${-d} days late` : d === 0 ? "due today" : `${d} days left`);

export function laget({ resultat, skatt, kvar, moms, quarter, unmatchedOut = [], overdueInvoices = 0, year, locale = "sv" }) {
  const en = locale === "en";
  const s = [];

  /* Sentence 1: the money. */
  if (resultat.intakter > 0) {
    s.push(en
      ? `You've brought in ${kr(resultat.intakter)} this year and spent ${kr(resultat.kostnader)} on costs.`
      : `Du har fått in ${kr(resultat.intakter)} i år och lagt ${kr(resultat.kostnader)} på kostnader.`);
    if (resultat.overskott > 0) {
      s.push(en
        ? `Of what's left, roughly ${kr(skatt.total)} is tax, so count on ${kr(kvar)} as yours.`
        : `Av det som är kvar är cirka ${kr(skatt.total)} skatt, så räkna med ${kr(kvar)} som dina.`);
    } else {
      s.push(en
        ? `Costs are larger than income, so there is no surplus to tax yet.`
        : `Kostnaderna är större än intäkterna, så det finns inget överskott att skatta på ännu.`);
    }
  } else if (resultat.kostnader > 0) {
    s.push(en
      ? `No paid invoices are in the app for ${year} yet, but ${kr(resultat.kostnader)} in costs. If you've been paid via Revolut links they need to be entered as invoices — otherwise the year looks like a loss.`
      : `Inga betalda fakturor syns i appen för ${year} ännu, men ${kr(resultat.kostnader)} i kostnader. Har du fått betalt via Revolut-länkar behöver de läggas in som fakturor, annars ser året ut som en förlust.`);
  } else {
    s.push(en
      ? `The app has no figures for ${year} yet. Import a bank statement and it starts counting.`
      : `Appen har inga siffror för ${year} ännu. Lägg in ett kontoutdrag så börjar den räkna.`);
  }

  /* Sentence 2: moms. */
  const r49 = Number(moms?.rutor?.r49 || 0);
  const q = quarter;
  if (q) {
    const dagar = en ? enDays(q.daysLeft) : daysPhrase(q.daysLeft);
    s.push(r49 === 0
      ? (en ? `VAT (moms) for ${q.label} stands at zero right now and must still be filed by ${q.deadline}.`
            : `Momsen för ${q.label} står på noll just nu och ska lämnas senast ${q.deadline}.`)
      : r49 < 0
        ? (en ? `VAT for ${q.label} returns ${kr(-r49)} to you. File by ${q.deadline}, ${dagar}.`
              : `Momsen för ${q.label} ger ${kr(-r49)} tillbaka. Lämna den senast ${q.deadline}, ${dagar}.`)
        : (en ? `VAT for ${q.label} is ${kr(r49)} to pay, by ${q.deadline}, ${dagar}.`
              : `Momsen för ${q.label} är ${kr(r49)} att betala, senast ${q.deadline}, ${dagar}.`));
  }

  /* Sentence 3: the biggest hole. */
  if (unmatchedOut.length) {
    const big = unmatchedOut[0];
    const rest = unmatchedOut.length - 1;
    s.push(en
      ? `${unmatchedOut.length === 1 ? "One payment" : `${unmatchedOut.length} payments`} lack a receipt or invoice${rest > 0 ? `, the largest ${namn(big)} at ${amt(big)}` : `: ${namn(big)}, ${amt(big)}`}. No evidence, no deduction.`
      : `${unmatchedOut.length === 1 ? "En betalning" : `${unmatchedOut.length} betalningar`} saknar kvitto eller faktura${rest > 0 ? `, den största ${namn(big)} på ${amt(big)}` : `: ${namn(big)}, ${amt(big)}`}. Utan underlag inget avdrag.`);
  } else if (overdueInvoices > 0) {
    s.push(en
      ? `${overdueInvoices === 1 ? "One customer hasn't" : `${overdueInvoices} customers haven't`} paid on time.`
      : `${overdueInvoices === 1 ? "En kund" : `${overdueInvoices} kunder`} har inte betalat i tid.`);
  }

  return s;
}
