/* components/ui/Sparkline.jsx — Maybe-light 13 dec.
 *
 * En liten SVG-areakurva under en nyckelsiffra. Ingen chartlib: 30 punkter är
 * en polyline. Färgen ärvs via currentColor, så föräldern bestämmer tonen med
 * text-good / text-crit / text-ink-3 — kurvan kan aldrig säga något annat än
 * siffran ovanför den. Ritas inte alls för färre än 3 punkter: en kurva av två
 * punkter ser ut som data men är bara en linje. */

export default function Sparkline({ points = [], width = 132, height = 36, strokeWidth = 1.5, className = "", stretch = false }) {
  const ps = points.filter((v) => Number.isFinite(v));
  if (ps.length < 3) return null;
  const min = Math.min(...ps);
  const max = Math.max(...ps);
  const span = max - min || 1;
  const pad = strokeWidth;
  const x = (i) => pad + (i / (ps.length - 1)) * (width - pad * 2);
  const y = (v) => pad + (1 - (v - min) / span) * (height - pad * 2);
  const line = ps.map((v, i) => `${x(i).toFixed(2)},${y(v).toFixed(2)}`).join(" ");
  const area = `${pad},${height - pad} ${line} ${(width - pad).toFixed(2)},${height - pad}`;
  return (
    <svg
      width={stretch ? undefined : width} height={stretch ? undefined : height}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio={stretch ? "none" : "xMidYMid meet"}
      className={className} aria-hidden="true" focusable="false"
    >
      <polygon points={area} fill="currentColor" opacity="0.08" />
      <polyline points={line} fill="none" stroke="currentColor" strokeWidth={strokeWidth}
        strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
