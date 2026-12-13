/* lib/huvudbok-moms.js — momsdeklarationen ur huvudboken.
 *
 * Från och med migration 019 är huvudboken (studio_verifikationer) sanningen:
 * deklarationen är en summa per ruta ur bokförda rader, inte en beräkning
 * direkt ur underlagen. lib/moms.js finns kvar som kontrollräkning — där de
 * två skiljer sig har en av dem fel, och det ska synas, inte döljas.
 *
 * Ren funktion över en Supabase-klient som skickas in. RLS avgör vems bok som
 * läses när klienten är användarens; service-nyckeln ser allt (skript/test).
 */

/* Kreditsidans rutor (försäljning, utgående moms): beloppet är bokfört som
   kredit (negativt) och redovisas som minus radsumman — samma konvention som
   moms_rutor() i migration 019. */
const KREDIT = new Set([5, 6, 7, 8, 10, 11, 12, 30, 31, 32, 35, 36, 37, 38, 39, 40, 41, 42, 60, 61, 62]);

const rKey = (n) => `r${String(n).padStart(2, "0")}`;
/* Momsrutor bär moms, övriga bär beskattningsunderlag — styr bara vilket fält
   evidensraden visar i UI:t (vat ?? net). */
const VAT_RUTOR = new Set([10, 11, 12, 30, 31, 32, 48]);

/**
 * @returns null när ägaren inte har någon huvudbok alls (då gäller
 * underlagsberäkningen), annars { rutor, lines, verCount, radCount }.
 * En period utan momsrader i en bok som finns är på riktigt noll — t.ex.
 * kvartal före momsregistreringen.
 */
export async function momsFromHuvudbok({ sb, ownerId, period }) {
  const { count: bookSize, error: e0 } = await sb
    .from("studio_verifikationer")
    .select("*", { count: "exact", head: true })
    .eq("user_id", ownerId);
  if (e0) { console.error("[huvudbok-moms] verifikationer:", e0.message); return null; }
  if (!bookSize) return null;

  const [radRes, verRes] = await Promise.all([
    sb.from("studio_verifikation_rader")
      .select("belopp_ore, ruta, studio_verifikationer!inner(serie, nummer, datum, text, motpart)")
      .eq("user_id", ownerId)
      .not("ruta", "is", null)
      .gte("studio_verifikationer.datum", period.start)
      .lte("studio_verifikationer.datum", period.end),
    sb.from("studio_verifikationer")
      .select("*", { count: "exact", head: true })
      .eq("user_id", ownerId)
      .gte("datum", period.start)
      .lte("datum", period.end),
  ]);
  if (radRes.error) { console.error("[huvudbok-moms] rader:", radRes.error.message); return null; }

  const ore = {};
  const lines = { sales: [], purchases: [], input: [] };

  const sorted = [...(radRes.data || [])].sort((a, b) =>
    (a.studio_verifikationer.datum || "").localeCompare(b.studio_verifikationer.datum || "")
  );
  for (const rad of sorted) {
    const n = Number(rad.ruta);
    const signed = KREDIT.has(n) ? -rad.belopp_ore : rad.belopp_ore;
    ore[n] = (ore[n] || 0) + signed;

    const v = rad.studio_verifikationer;
    const line = {
      ref: `${v.serie}${v.nummer} · ${v.motpart || v.text}`,
      date: v.datum,
      ruta: rKey(n).slice(1),
      [VAT_RUTOR.has(n) ? "vat" : "net"]: signed / 100,
    };
    if (n === 48) lines.input.push(line);
    else if (n <= 12) lines.sales.push(line);
    else lines.purchases.push(line);
  }

  const rutor = {};
  for (const [n, sum] of Object.entries(ore)) rutor[rKey(n)] = sum / 100;
  const at = (n) => ore[n] || 0;
  const outgoing = (at(10) + at(11) + at(12) + at(30) + at(31) + at(32)) / 100;
  rutor.r49 = (at(10) + at(11) + at(12) + at(30) + at(31) + at(32) - at(48)) / 100;

  return { rutor, outgoing, lines, verCount: verRes.count || 0, radCount: sorted.length };
}
