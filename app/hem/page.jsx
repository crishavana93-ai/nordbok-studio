/* app/hem/page.jsx — the home screen. ONE hero, then the app talks.
 *
 * v2 (2026-12-13): the hero comes first and is chosen by what matters today —
 *   · a filing window is open and the period isn't filed → moms owns the screen
 *   · no income recorded this year → booked costs + the fix (never a fake loss)
 *   · otherwise → kvar efter skatt, with its honesty caveat
 * Under it: the assistant's opening line as quiet prose, three tiles that never
 * repeat the hero, ONE thing to do today, and a place to ask. The full numbers
 * still live at /dashboard ("Siffror"), the rest of the advice in /brief.
 *
 * Server component: one read through getDashboard plus the bank lines and
 * the brief rules. Nothing fetched on the client, so it is complete or absent.
 */

import Link from "next/link";
import { getDashboard } from "@/lib/dashboard-data";
import { requireUser } from "@/lib/supabase-server";
import { getActiveOwnerId } from "@/lib/access";
import { buildAdvice } from "@/lib/brief";
import { laget, vendorName } from "@/lib/laget";
import { quartersOf, computeMoms } from "@/lib/moms";
import { withinPeriod } from "@/lib/tid.js";
import { money, dateProse } from "@/lib/format";
import { getLocale } from "@/lib/locale-server";
import HemHero from "@/components/hem/HemHero";
import AskBox from "./AskBox";

export const dynamic = "force-dynamic";
export const metadata = { title: "Hem" };

/* Hems egna strängar. Skattetermer förblir svenska i båda språken — se lib/i18n.js. */
const STR = {
  sv: {
    costs: (y) => `Kostnader ${y}`,
    left: (y) => `Kvar efter skatt ${y}`,
    fileIn: (n) => (n === 1 ? "sista dagen i morgon" : `deklarera om ${n} dagar`),
    momsBack: (d) => `att få tillbaka — lämna deklarationen senast ${d}`,
    momsZero: (d) => `ingen moms i perioden — nolldeklarationen ska ändå lämnas senast ${d}`,
    momsPay: (d) => `att betala — pengarna ska finnas hos Skatteverket senast ${d}`,
    openReturn: "Öppna deklarationen",
    noIncome: "bokförda i år — men inga intäkter är registrerade ännu, så året ser ut som en förlust fast det inte är det. Lägg in det du fått betalt, så blir varje siffra i appen sann.",
    addIncome: "Lägg in dina intäkter",
    leftCaveat: "överskott hittills i år minus beräknad skatt — före jobbskatteavdrag, så verklig skatt blir lägre",
    yours: "Dina", afterTax: "kr efter skatt",
    back: "tillbaka", pay: "att betala",
    tax: "Skatt", setAside: "kr att sätta av",
    unpaid: "Obetalt",
    unpaidNote: (n) => (n > 0 ? `kr ute · ${n} förfallna` : "kr i utestående fakturor"),
    money: "Pengarna", doToday: "Gör i dag", askMe: "Fråga mig",
    moreBrief: "Mer i veckobrevet", nMoreBrief: (n) => `${n} till i veckobrevet`,
    unconverted: (n) => `${n} poster i utländsk valuta är inte omräknade och saknas i siffrorna ovan.`,
    q1: (v) => (v ? `Kan jag dra av ${v}?` : "Vad kan jag dra av?"),
    q2: "Hur mycket skatt blir det i år?",
    q3: "Vad gör jag med momsen?",
  },
  en: {
    costs: (y) => `Costs ${y}`,
    left: (y) => `Left after tax ${y}`,
    fileIn: (n) => (n === 1 ? "last day tomorrow" : `file in ${n} days`),
    momsBack: (d) => `coming back to you — file the momsdeklaration by ${d}`,
    momsZero: (d) => `no VAT this period — the zero return must still be filed by ${d}`,
    momsPay: (d) => `to pay — the money must reach Skatteverket by ${d}`,
    openReturn: "Open the return",
    noIncome: "booked this year — but no income is recorded yet, so the year looks like a loss when it isn't. Add what you've been paid and every number in the app becomes true.",
    addIncome: "Add your income",
    leftCaveat: "this year's surplus minus estimated tax — before jobbskatteavdrag, so the real tax will be lower",
    yours: "Yours", afterTax: "kr after tax",
    back: "back", pay: "to pay",
    tax: "Tax", setAside: "kr to set aside",
    unpaid: "Unpaid",
    unpaidNote: (n) => (n > 0 ? `kr out · ${n} overdue` : "kr in outstanding invoices"),
    money: "Money", doToday: "Do today", askMe: "Ask me",
    moreBrief: "More in the weekly brief", nMoreBrief: (n) => `${n} more in the weekly brief`,
    unconverted: (n) => `${n} foreign-currency items are not converted and are missing from the figures above.`,
    q1: (v) => (v ? `Can I deduct ${v}?` : "What can I deduct?"),
    q2: "How much tax will I owe this year?",
    q3: "What do I do about the VAT?",
  },
};

export default async function HemPage() {
  const locale = await getLocale();
  const S = STR[locale];
  const data = await getDashboard();
  const { sb } = await requireUser();
  const ownerId = await getActiveOwnerId();
  const today = new Date();
  const yearStart = `${data.year}-01-01`;

  const [{ data: bankTx }, { data: tasks }, { data: invoices }] = await Promise.all([
    sb.from("studio_bank_tx").select("tx_date,description,amount,currency,matched_receipt,matched_invoice,imported_at,category")
      .eq("user_id", ownerId).gte("tx_date", yearStart),
    sb.from("studio_tasks").select("title,due_at,status,priority").eq("user_id", ownerId).eq("status", "open"),
    sb.from("studio_invoices").select("status,total,due_date").eq("user_id", ownerId),
  ]);

  const unmatchedOut = (bankTx || [])
    .filter((t) => Number(t.amount) < 0 && !t.matched_receipt && !t.matched_invoice)
    .sort((a, b) => Number(a.amount) - Number(b.amount));

  const advice = buildAdvice({ today, bankTx: bankTx || [], receipts: data.receipts, invoices: invoices || [], tasks: tasks || [], settings: data.settings });
  const first = advice[0] || null;

  /* The quarter that is actually DUE, not the one we are standing in. From
     1 October to 12 November the answer is Q3, and getDashboard's quarter is Q4. */
  const iso = today.toISOString().slice(0, 10);
  const due = [...quartersOf(data.year - 1), ...quartersOf(data.year)]
    .filter((q) => q.end < iso && q.deadline >= iso).pop();
  let quarter = data.quarter, moms = data.moms;
  let dueFiled = false;
  if (due) {
    const [{ data: inv }, { data: rec }, { data: lamnad }] = await Promise.all([
      sb.from("studio_invoices")
        .select("invoice_number, status, subtotal, vat_amount, total, total_sek, vat_sek, currency, fx_rate, paid_at, reverse_charge, vat_exempt_note, vat_breakdown, venture, studio_clients(name, country_code)")
        .eq("user_id", ownerId).not("paid_at", "is", null),
      sb.from("studio_receipts")
        .select("vendor, receipt_date, vat_amount, total, total_sek, vat_sek, currency, fx_rate, category, venture, vat_treatment, is_business, is_deductible, business_share")
        .eq("user_id", ownerId).gte("receipt_date", due.start).lte("receipt_date", due.end),
      sb.from("studio_moms_perioder").select("period_key").eq("user_id", ownerId).eq("period_key", due.key).maybeSingle(),
    ]);
    const periodInv = (inv || []).filter((i) => withinPeriod(i.paid_at, due.start, due.end))
      .map((i) => ({ ...i, buyer_country: i.studio_clients?.country_code || "SE" }));
    moms = computeMoms({ invoices: periodInv, receipts: rec || [], period: due });
    quarter = { ...due, daysLeft: Math.ceil((new Date(due.deadline + "T00:00:00Z") - today) / 86400000) };
    dueFiled = !!lamnad;
  }
  const r49 = Number(moms.rutor.r49 || 0);

  const sentences = laget({
    resultat: data.resultat, skatt: data.skatt, kvar: data.kvar, moms, quarter,
    unmatchedOut, overdueInvoices: data.tiles.overdue, year: data.year,
  });

  /* ── The ONE hero, chosen by what matters today ───────────────────────── */
  const momsOwns = !!due && !dueFiled;
  const noIncome = Number(data.resultat.intakter || 0) === 0;
  let hero;
  if (momsOwns) {
    hero = {
      label: `Moms · ${quarter.label}`,
      value: Math.abs(r49),
      tone: r49 < 0 ? "good" : "ink",
      chip: S.fileIn(quarter.daysLeft),
      chipTone: quarter.daysLeft <= 3 ? "crit" : quarter.daysLeft <= 14 ? "warn" : "good",
      caption:
        r49 < 0 ? S.momsBack(quarter.deadline)
        : r49 === 0 ? S.momsZero(quarter.deadline)
        : S.momsPay(quarter.deadline),
      cta: { href: `/moms?period=${quarter.key}`, label: S.openReturn },
    };
  } else if (noIncome) {
    hero = {
      label: S.costs(data.year),
      value: data.resultat.kostnader,
      tone: "ink",
      caption: S.noIncome,
      cta: { href: "/bank", label: S.addIncome },
    };
  } else {
    hero = {
      label: S.left(data.year),
      value: data.kvar,
      tone: data.kvar < 0 ? "crit" : "ink",
      caption: S.leftCaveat,
    };
  }

  /* Tiles never repeat the hero. */
  const tiles = [
    momsOwns
      ? { href: "/dashboard", label: S.yours, value: data.kvar, tone: data.kvar < 0 ? "crit" : "brand", note: S.afterTax }
      : { href: "/moms", label: "Moms", value: Math.abs(r49), tone: r49 < 0 ? "good" : undefined, note: `kr ${r49 < 0 ? S.back : S.pay} · ${quarter.label}` },
    { href: "/finansiering", label: S.tax, value: data.skatt.total, note: S.setAside },
    { href: "/invoices", label: S.unpaid, value: data.tiles.unpaid, note: S.unpaidNote(data.tiles.overdue) },
  ];

  const name = data.settings?.business_name || "din verksamhet";
  const questions = [
    S.q1(unmatchedOut[0] ? vendorName(unmatchedOut[0]).slice(0, 28) : null),
    S.q2,
    S.q3,
  ];

  return (
    <div className="mx-auto flex w-full max-w-[720px] flex-col gap-4">
      <div className="flex items-baseline justify-between">
        <span className="micro-label">{dateProse(today)} · {name}</span>
        <Link href="/dashboard" className="text-[12.5px] text-ink-3 underline underline-offset-2">Siffror</Link>
      </div>

      {/* ── Hjälten ── */}
      <HemHero {...hero} />

      {/* Läget — the assistant's opening line, quiet, right under the number. */}
      <p className="px-1 text-[14px] leading-relaxed text-ink-2">
        {sentences[0]}{sentences[1] ? ` ${sentences[1]}` : ""}{" "}
        <Link href="/brief" className="whitespace-nowrap text-ink-3 underline underline-offset-2">{S.moreBrief}</Link>
      </p>
      {data.resultat.oraknade > 0 && (
        <p className="px-1 text-[12.5px] text-warn">{S.unconverted(data.resultat.oraknade)}</p>
      )}

      {/* Pengarna */}
      <section className="flex flex-col gap-1.5">
        <span className="micro-label">{S.money}</span>
        <div className="grid grid-cols-3 gap-2 max-[440px]:grid-cols-1">
          {tiles.map((t) => <Tile key={t.label} {...t} />)}
        </div>
      </section>

      {/* Gör i dag */}
      {first && (
        <section className="flex flex-col gap-1.5">
          <span className="micro-label">{S.doToday}</span>
          <Link href={first.href}
            className="flex items-center gap-3 rounded-[var(--radius-card)] border border-border bg-surface px-4 py-3.5 no-underline hover:border-border-firm">
            <span className={`grid size-9 shrink-0 place-items-center rounded-[9px] text-[15px] font-semibold ${first.sev === "atgarda" ? "bg-brand text-brand-ink" : "bg-raised text-ink-2"}`}>1</span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-[14.5px] font-medium text-ink">{first.title}</span>
              <span className="line-clamp-2 text-[12.5px] leading-snug text-ink-3">{first.detail}</span>
            </span>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" className="shrink-0 text-ink-3" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
          </Link>
          {advice.length > 1 && (
            <Link href="/brief" className="px-1 text-[12.5px] text-ink-3 underline underline-offset-2">
              {S.nMoreBrief(advice.length - 1)}
            </Link>
          )}
        </section>
      )}

      {/* Fråga mig */}
      <section className="flex flex-col gap-2">
        <span className="micro-label">{S.askMe}</span>
        <div className="flex flex-wrap gap-2">
          {questions.map((q) => (
            <Link key={q} href={`/assistant?q=${encodeURIComponent(q)}`}
              className="rounded-full border border-border-firm bg-surface px-3.5 py-2 text-[13px] text-ink no-underline hover:bg-raised">
              {q}
            </Link>
          ))}
        </div>
        <AskBox />
      </section>
    </div>
  );
}

function Tile({ href, label, value, note, tone }) {
  const m = money(Math.round(value), { decimals: 0 });
  const color = tone === "good" ? "text-good" : tone === "crit" ? "text-crit" : tone === "brand" ? "text-brand" : "text-ink";
  return (
    <Link href={href} className="flex min-w-0 flex-col gap-1 rounded-[var(--radius-card)] border border-border bg-surface p-3 no-underline hover:border-border-firm">
      <span className="micro-label">{label}</span>
      <span className={`tnum text-[18px] font-medium leading-none ${color}`} lang="sv-SE" aria-label={m.spoken}>
        {m.text.replace(/\s?kr$/, "")}
      </span>
      <span className="text-[11px] leading-snug text-ink-3">{note}</span>
    </Link>
  );
}
