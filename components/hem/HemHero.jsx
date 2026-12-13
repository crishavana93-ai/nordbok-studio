"use client";

/* components/hem/HemHero.jsx — Hem's ONE hero.
 *
 * Deadline-aware: när ett deklarationsfönster är öppet äger momsen skärmen;
 * annars årets kvar efter skatt. Saknas intäkter helt vägrar hjälten visa en
 * låtsasförlust: den visar bokförda kostnader och fixen som knapp.
 * NumberFlow enligt interface-briefen: siffran rullar, den byts aldrig bara ut. */

import Link from "next/link";
import NumberFlow from "@number-flow/react";
import { money } from "@/lib/format";
import Sparkline from "@/components/ui/Sparkline";
import DeltaChip from "@/components/ui/DeltaChip";

export default function HemHero({ label, value, caption, chip, chipTone = "good", cta, tone = "ink", spark, delta }) {
  const v = Math.round(Math.abs(Number(value) || 0));
  const m = money(v, { decimals: 0 });
  const color = tone === "good" ? "text-up" : tone === "crit" ? "text-down" : "text-ink";
  const chipCls =
    chipTone === "crit" ? "bg-crit-bg text-crit" : chipTone === "warn" ? "bg-warn-bg text-warn" : "bg-good-bg text-good";

  return (
    <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5 sm:p-7">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="micro-label">{label}</span>
        {chip && (
          <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-medium ${chipCls}`}>
            <span className="size-1.5 rounded-full bg-current" />
            {chip}
          </span>
        )}
      </div>

      <div className={`flex flex-wrap items-baseline gap-x-2 ${color}`}>
        <span className="hero-figure tnum" lang="sv-SE" aria-hidden="true">
          <NumberFlow value={v} locales="sv-SE" format={{ maximumFractionDigits: 0 }} />
        </span>
        <span className="hero-unit">kr</span>
        <span className="sr-only">{m.spoken}</span>
        {delta && <DeltaChip {...delta} className="ml-2" />}
      </div>

      {spark && spark.length >= 3 && (
        <div className={`mt-3 ${color === "text-ink" ? "text-ink-3" : color}`}>
          <Sparkline points={spark} width={168} height={40} />
        </div>
      )}

      {caption && <p className="mt-2 max-w-[48ch] text-[14.5px] leading-relaxed text-ink-2">{caption}</p>}

      {cta && (
        <Link
          href={cta.href}
          className="mt-4 inline-block rounded-[var(--radius-ctl)] bg-brand px-4 py-2.5 text-[13.5px] font-semibold text-brand-ink no-underline"
        >
          {cta.label}
        </Link>
      )}
    </section>
  );
}
