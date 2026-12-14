"use client";

/* components/hem/HeroInstrument.jsx — hjältekortet som instrument.
 *
 * Styrelsens steg 3 (13 dec): "inget antyder nästa sekund". Det här kortet är
 * svaret: årets verkliga flöde som en mjuk kurva, ett hårkors som låter handen
 * fråga "hur låg jag i augusti?" och en siffra som svarar direkt. Siffran är
 * NumberFlow; när du släpper kurvan går den tillbaka till sanningen för i dag.
 *
 * Ärlighetsregler:
 *   · Kurvan är ackumulerat resultat (intäkter − kostnader) ur huvudunderlagen,
 *     månad för månad — aldrig en utjämning som hittar på punkter.
 *   · Vid skrubb byter ETIKETTEN tillsammans med siffran ("resultat t.o.m. aug"),
 *     så två olika mått aldrig bär samma rubrik.
 *   · Grön kurva bara när årets resultat faktiskt är positivt.
 *   · prefers-reduced-motion: ingen inritning, inga sifferanimationer.
 */

import { useMemo, useRef, useState, useEffect } from "react";
import Link from "next/link";
import NumberFlow from "@number-flow/react";
import DeltaChip from "@/components/ui/DeltaChip";

/* Catmull-Rom → kubisk Bézier: mjuk kurva som går GENOM varje verklig punkt. */
function smoothPath(pts) {
  if (pts.length < 2) return "";
  const d = [`M ${pts[0][0]} ${pts[0][1]}`];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d.push(`C ${c1[0]} ${c1[1]}, ${c2[0]} ${c2[1]}, ${p2[0]} ${p2[1]}`);
  }
  return d.join(" ");
}

export default function HeroInstrument({
  label, chip, chipCls, value, valueTone = "ink", caption, cta,
  delta, series = [], scrubPrefix = "", locale = "sv",
}) {
  const W = 640, H = 96, PAD = 6;
  const ref = useRef(null);
  const [idx, setIdx] = useState(null);
  const [drawn, setDrawn] = useState(false);
  const reduced = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  useEffect(() => {
    if (reduced) { setDrawn(true); return; }
    const t = setTimeout(() => setDrawn(true), 30);
    return () => clearTimeout(t);
  }, [reduced]);

  const chart = useMemo(() => {
    if (series.length < 2) return null;
    const vals = series.map((s) => s.cum);
    const lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
    const span = hi - lo || 1;
    const x = (i) => PAD + (i / (series.length - 1)) * (W - PAD * 2);
    const y = (v) => PAD + (1 - (v - lo) / span) * (H - PAD * 2);
    const pts = series.map((s, i) => [x(i), y(s.cum)]);
    const line = smoothPath(pts);
    const area = `${line} L ${pts[pts.length - 1][0]} ${H} L ${pts[0][0]} ${H} Z`;
    return { pts, line, area, zeroY: y(0), x, lastPositive: vals[vals.length - 1] >= 0 };
  }, [series]);

  const nf = { maximumFractionDigits: 0 };
  const loc = locale === "en" ? "en-GB" : "sv-SE";
  const scrubbing = idx != null && series[idx];
  const shown = scrubbing ? series[idx].cum : value;
  const shownLabel = scrubbing ? `${scrubPrefix} ${series[idx].label}` : label;
  const toneCls = scrubbing
    ? (series[idx].cum >= 0 ? "text-up" : "text-down")
    : valueTone === "good" ? "text-up" : valueTone === "crit" ? "text-down" : "text-ink";

  function onMove(e) {
    if (!chart || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    const fx = ((e.clientX ?? e.touches?.[0]?.clientX ?? 0) - r.left) / r.width * W;
    let best = 0, bd = Infinity;
    chart.pts.forEach(([px], i) => { const d = Math.abs(px - fx); if (d < bd) { bd = d; best = i; } });
    setIdx(best);
  }

  const curveColor = chart?.lastPositive ? "var(--up)" : "var(--down)";

  return (
    <section className="rounded-[var(--radius-card)] border border-border bg-surface p-5 sm:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <span className="micro-label transition-opacity" style={{ opacity: scrubbing ? 1 : undefined }}>{shownLabel}</span>
        {!scrubbing && chip && (
          <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11.5px] font-medium ${chipCls}`}>
            <span className="size-1.5 rounded-full bg-current" />
            {chip}
          </span>
        )}
      </div>

      <div className="mt-2.5 flex flex-wrap items-baseline gap-x-2.5">
        <span className={`tnum font-mono text-[38px] font-medium leading-none tracking-[-0.02em] sm:text-[44px] ${toneCls}`} lang={loc}>
          <NumberFlow value={Math.round(shown)} locales={loc} format={nf} animated={!reduced} />
        </span>
        <span className="text-[15px] font-medium text-ink-3">kr</span>
        {!scrubbing && delta && <DeltaChip {...delta} />}
      </div>

      {chart && (
        <div className="mt-5">
          <div ref={ref} className="relative touch-none select-none"
               onPointerMove={onMove} onPointerLeave={() => setIdx(null)}>
            <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block h-20 w-full sm:h-24" aria-hidden="true">
              <defs>
                <linearGradient id="hi-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={curveColor} stopOpacity="0.22" />
                  <stop offset="100%" stopColor={curveColor} stopOpacity="0" />
                </linearGradient>
              </defs>
              <line x1={PAD} x2={W - PAD} y1={chart.zeroY} y2={chart.zeroY} stroke="var(--border)" strokeWidth="1" strokeDasharray="3 4" />
              <path d={chart.area} fill="url(#hi-fill)" style={{ opacity: drawn ? 1 : 0, transition: reduced ? "none" : "opacity 400ms ease 250ms" }} />
              <path d={chart.line} fill="none" stroke={curveColor} strokeWidth="2" strokeLinecap="round"
                    pathLength="1" strokeDasharray="1" strokeDashoffset={drawn ? 0 : 1}
                    style={{ transition: reduced ? "none" : "stroke-dashoffset 400ms ease" }} />
              {scrubbing && (
                <g>
                  <line x1={chart.pts[idx][0]} x2={chart.pts[idx][0]} y1={PAD} y2={H - PAD} stroke="var(--border-firm)" strokeWidth="1" />
                  <circle cx={chart.pts[idx][0]} cy={chart.pts[idx][1]} r="4" fill={series[idx].cum >= 0 ? "var(--up)" : "var(--down)"} stroke="var(--surface)" strokeWidth="2" />
                </g>
              )}
            </svg>
          </div>
          <div className="mt-1.5 flex justify-between">
            {series.map((s, i) => (
              <span key={s.label + i}
                    className={`font-mono text-[10px] uppercase tracking-[0.06em] ${scrubbing && i === idx ? "text-ink" : "text-ink-3"}`}>
                {s.label}
              </span>
            ))}
          </div>
        </div>
      )}

      <p className="mt-3 max-w-[58ch] text-[13px] leading-relaxed text-ink-2">{caption}</p>
      {cta && (
        <Link href={cta.href}
          className="mt-3.5 inline-block rounded-[var(--radius-ctl)] bg-accent px-4 py-2.5 text-[13.5px] font-semibold text-accent-ink no-underline">
          {cta.label}
        </Link>
      )}
    </section>
  );
}
