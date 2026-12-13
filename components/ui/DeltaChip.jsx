/* components/ui/DeltaChip.jsx — Maybe-light 13 dec.
 *
 * "+2,8 % mot förra perioden" bredvid en nyckelsiffra. Riktningens färg följer
 * lag 02: grönt är bara bra. För en kostnad är UPP dåligt — då skickar
 * föräldern invert. Ingen förra-period-data (prev 0 eller saknas) → chipet
 * ritas inte: ett delta mot ingenting är en gissning. */

export default function DeltaChip({ now, prev, invert = false, label = "", className = "" }) {
  const a = Number(now), b = Number(prev);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b === 0) return null;
  const pct = ((a - b) / Math.abs(b)) * 100;
  if (!Number.isFinite(pct)) return null;
  const up = pct >= 0;
  const goodDirection = invert ? !up : up;
  const tone = Math.abs(pct) < 0.05 ? "text-ink-3" : goodDirection ? "text-up" : "text-down";
  const shown = `${up ? "+" : "−"}${Math.abs(pct).toLocaleString("sv-SE", { maximumFractionDigits: 1 })} %`;
  return (
    <span className={`inline-flex items-baseline gap-1 font-mono text-[12px] font-medium ${tone} ${className}`}>
      <span className="tnum">{shown}</span>
      {label && <span className="font-sans text-[11.5px] font-normal text-ink-3">{label}</span>}
    </span>
  );
}
