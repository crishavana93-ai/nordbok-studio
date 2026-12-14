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
import Sparkline from "@/components/ui/Sparkline";
import DeltaChip from "@/components/ui/DeltaChip";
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
    noIncome: (v) => `${v} bokförda i år, inget intjänat ännu — lägg in det du fått betalt, så blir varje siffra i appen sann.`,
    addIncome: "Lägg in dina intäkter",
    leftCaveat: "överskott hittills i år minus beräknad skatt — före jobbskatteavdrag, så verklig skatt blir lägre",
    yours: "Dina", afterTax: "kr efter skatt",
    back: "tillbaka", pay: "att betala",
    tax: "Skatt", setAside: "kr att sätta av",
    unpaid: "Obetalt",
    unpaidNote: (n, approx) => (n > 0 ? `kr ute${approx ? ", omräknat" : ""} · ${n} förfallna` : "kr i utestående fakturor"),
    numbers: "Siffror",
    money: "Pengarna", doToday: "Gör i dag", askMe: "Fråga mig",
    moreBrief: "Mer i veckobrevet", nMoreBrief: (n) => `${n} till i veckobrevet`,
    unconverted: (n) => `${n} poster i utländsk valuta är inte omräknade och saknas i siffrorna ovan.`,
    vsPrevMonth: "mot förra månaden",
    last6: "senaste 6 månaderna",
    incomeTile: "Intäkter", costsTile: "Kostnader", krThisYear: "kr i år",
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
    noIncome: (v) => `${v} booked this year, nothing earned yet — add what you've been paid and every number in the app becomes true.`,
    addIncome: "Add your income",
    leftCaveat: "this year's surplus minus estimated tax — before jobbskatteavdrag, so the real tax will be lower",
    yours: "Yours", afterTax: "kr after tax",
    back: "back", pay: "to pay",
    tax: "Tax", setAside: "kr to set aside",
    unpaid: "Unpaid",
    unpaidNote: (n, approx) => (n > 0 ? `kr out${approx ? ", converted" : ""} · ${n} overdue` : "kr in outstanding invoices"),
    numbers: "Numbers",
    money: "Money", doToday: "Do today", askMe: "Ask me",
    moreBrief: "More in the weekly brief", nMoreBrief: (n) => `${n} more in the weekly brief`,
    unconverted: (n) => `${n} foreign-currency items are not converted and are missing from the figures above.`,
    vsPrevMonth: "vs last month",
    last6: "last 6 months",
    incomeTile: "Income", costsTile: "Costs", krThisYear: "kr this year",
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
    sb.from("studio_bank_tx").select("tx_date,description,amount,currency,matched_receipt,matched_invoice,imported_at,category,account_uid")
      .eq("user_id", ownerId).gte("tx_date", yearStart),
    sb.from("studio_tasks").select("title,due_at,status,priority").eq("user_id", ownerId).eq("status", "open"),
    sb.from("studio_invoices").select("status,total,due_date,currency").eq("user_id", ownerId),
  ]);

  const bizTx = (await import("@/lib/pockets.js")).filterBusiness(bankTx, data.settings);
  const unmatchedOut = bizTx
    .filter((t) => Number(t.amount) < 0 && !t.matched_receipt && !t.matched_invoice)
    .sort((a, b) => Number(a.amount) - Number(b.amount));

  const advice = buildAdvice({ today, bankTx: bankTx || [], receipts: data.receipts, invoices: invoices || [], tasks: tasks || [], settings: data.settings, locale });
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
    locale,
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
      caption: S.noIncome(`${new Intl.NumberFormat("sv-SE", { maximumFractionDigits: 0 }).format(Math.round(Number(data.resultat.kostnader || 0)))} kr`),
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
    { href: "/invoices", label: S.unpaid, value: data.tiles.unpaid, note: S.unpaidNote(data.tiles.overdue, data.tiles.unpaidApprox) },
    noIncome
      ? { href: "/invoices", label: S.incomeTile, value: data.resultat.intakter, note: S.krThisYear }
      : { href: "/receipts", label: S.costsTile, value: data.resultat.kostnader, note: S.krThisYear },
  ];

  const name = data.settings?.business_name || "din verksamhet";
  const questions = [
    S.q1(unmatchedOut[0] ? vendorName(unmatchedOut[0]).slice(0, 28) : null),
    S.q2,
    S.q3,
  ];

  /* ── Maybe-gridens kurva: sex månaders kostnader, verkliga siffror eller
     ingen kurva alls. Oomräknade utlandsposter hålls utanför — hellre en
     kurva som är sann än en som är komplett. ── */
  const months = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - i, 1));
    months.push({ y: d.getUTCFullYear(), m: d.getUTCMonth(),
      label: d.toLocaleDateString(locale === "en" ? "en-GB" : "sv-SE", { month: "short", timeZone: "UTC" }) });
  }
  const costSeries = months.map(() => 0);
  for (const r of data.receipts || []) {
    if (r.is_business === false) continue;
    const d = new Date(r.receipt_date);
    const idx = months.findIndex((mm) => mm.y === d.getUTCFullYear() && mm.m === d.getUTCMonth());
    if (idx < 0) continue;
    costSeries[idx] += Number(r.total_sek ?? ((r.currency || "SEK") === "SEK" ? r.total : 0)) || 0;
  }
  const costNow = costSeries[5], costPrev = costSeries[4];
  const showCurve = !momsOwns && costSeries.some((v) => v > 0);

  const heroColor = hero.tone === "good" ? "text-up" : hero.tone === "crit" ? "text-down" : "text-ink";
  const chipCls = hero.chipTone === "crit" ? "bg-crit-bg text-crit" : hero.chipTone === "warn" ? "bg-warn-bg text-warn" : "bg-good-bg text-good";
  const lm = money(Math.round(Math.abs(Number(hero.value) || 0)), { decimals: 0 });

  return (
    <div className="mx-auto flex w-full max-w-[960px] flex-col gap-4">
      <div className="flex items-baseline justify-between">
        <span className="micro-label">{dateProse(today)} · {name}</span>
        <Link href="/dashboard" className="text-[12.5px] text-ink-3 underline underline-offset-2">{S.numbers}</Link>
      </div>

      {/* ── Lead-kortet — Maybe-stil: etikett, siffra, delta, kurva ── */}
      <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-2">
          <span className="micro-label">{hero.label}</span>
          {hero.chip && (
            <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11.5px] font-medium ${chipCls}`}>
              <span className="size-1.5 rounded-full bg-current" />
              {hero.chip}
            </span>
          )}
        </div>

        <div className="mt-2.5 flex flex-wrap items-baseline gap-x-2.5">
          <span className={`tnum font-mono text-[38px] font-medium leading-none tracking-[-0.02em] sm:text-[44px] ${heroColor}`}
                lang="sv-SE" aria-label={lm.spoken}>
            {lm.text.replace(/\s?kr$/, "")}
          </span>
          <span className="text-[15px] font-medium text-ink-3">kr</span>
          {!momsOwns && <DeltaChip now={costNow} prev={costPrev} invert label={S.vsPrevMonth} />}
        </div>

        {showCurve && (
          <div className="mt-5">
            <Sparkline points={costSeries} width={640} height={88} strokeWidth={2} stretch className="block h-20 w-full text-down sm:h-24" />
            <div className="mt-1.5 flex justify-between">
              {months.map((mm) => (
                <span key={`${mm.y}-${mm.m}`} className="font-mono text-[10px] uppercase tracking-[0.06em] text-ink-3">{mm.label}</span>
              ))}
            </div>
          </div>
        )}

        <p className="mt-3 max-w-[58ch] text-[13px] leading-relaxed text-ink-2">{hero.caption}</p>
        {hero.cta && (
          <Link href={hero.cta.href}
            className="mt-3.5 inline-block rounded-[var(--radius-ctl)] bg-accent px-4 py-2.5 text-[13.5px] font-semibold text-accent-ink no-underline">
            {hero.cta.label}
          </Link>
        )}
      </section>

      {/* ── Mätarkorten ── */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {tiles.map((t) => <Tile key={t.label} {...t} />)}
      </div>

      <p className="px-1 text-[15px] italic leading-relaxed text-ink-2 [font-family:var(--font-serif-display)]">
        {sentences[0]}{" "}
        <Link href="/brief" className="whitespace-nowrap underline underline-offset-2">{S.moreBrief}</Link>
      </p>
      {data.resultat.oraknade > 0 && (
        <p className="px-1 text-[12.5px] text-warn">{S.unconverted(data.resultat.oraknade)}</p>
      )}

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
  const color = tone === "good" ? "text-up" : tone === "crit" ? "text-down" : tone === "brand" ? "text-ink" : "text-ink";
  return (
    <Link href={href} className="flex min-w-0 flex-col gap-1 rounded-[var(--radius-card)] border border-border bg-surface p-3 no-underline hover:border-border-firm">
      <span className="micro-label">{label}</span>
      <span className={`tnum font-mono text-[20px] font-medium leading-none ${color}`} lang="sv-SE" aria-label={m.spoken}>
        {m.text.replace(/\s?kr$/, "")}
      </span>
      <span className="text-[11px] leading-snug text-ink-3">{note}</span>
    </Link>
  );
}
