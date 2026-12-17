/* ═════════════════════════════════════════════════════════════════════════════
   lib/dubblett.js — är det två underlag för samma köp, eller två köp?
   ─────────────────────────────────────────────────────────────────────────────
   Anthropic skickar en faktura OCH ett kvitto för varje dragning. Filerna är
   olika, så hash-kontrollen i 004 släpper igenom båda, och kön fick två rader
   för 180 EUR den 11 december. Bokförs båda dras kostnaden två gånger.

   Men samma leverantör, samma belopp och samma dag räcker INTE som bevis. Två
   likadana köp samma dag förekommer på riktigt: två taxiresor, två påfyllningar,
   samma pryl två gånger. Slår appen ihop dem försvinner en verklig kostnad, och
   det syns inte i någon summa — precis det fel den här filen finns för att undvika.

   Därför krävs något som BINDER de två underlagen till samma transaktion:

     1. Samma dokumentnummer. Samma dokument, två gånger.
     2. Det ena hänvisar till det andras nummer. Ett betalkvitto som anger vilken
        faktura det betalar.
     3. Samma tjänsteperiod. En prenumeration för 11 dec–11 jan kan inte köpas
        två gånger för samma period.
     4. Olika dokumentslag — en faktura och ett kvitto. En leverantör ställer inte
        ut en faktura för det ena köpet och ett kvitto för det andra, på samma
        belopp samma dag.

   Bankraden vore starkast av allt, men duger inte här: Anthropics dragning gick
   som 150,92 GBP ur GBP-fickan medan fakturan är i euro, så en beloppsjämförelse
   mot banken kräver valutaomräkning och felar tyst. Den vägen får vänta tills
   FX-matchningen är pålitlig.

   Räcker inget av punkterna står båda raderna kvar, flaggade. Hellre en rad för
   mycket som människan ser, än en kostnad som tyst försvinner.
   ═════════════════════════════════════════════════════════════════════════════ */

const text = (v) => String(v ?? "").toLowerCase().replace(/\s+/g, " ").replace(/[.,;:]+$/, "").trim();
const nr = (v) => String(v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Samma leverantör, belopp, valuta och datum — villkoret för att ens jämföra. */
export function arKandidat(a = {}, b = {}) {
  if (!a.vendor || !b.vendor || text(a.vendor) !== text(b.vendor)) return false;
  if (a.total == null || b.total == null || Number(a.total) !== Number(b.total)) return false;
  if (text(a.currency || "SEK") !== text(b.currency || "SEK")) return false;
  if (!a.receipt_date || a.receipt_date !== b.receipt_date) return false;
  return true;
}

/**
 * Avgör om två underlag hör till samma köp.
 * @returns {{samma: boolean, skal: string|null}}
 */
export function sammaKop(a = {}, b = {}) {
  if (!arKandidat(a, b)) return { samma: false, skal: null };

  const anr = nr(a.document_number), bnr = nr(b.document_number);
  if (anr && bnr && anr === bnr) {
    return { samma: true, skal: `samma dokumentnummer (${a.document_number})` };
  }

  const aref = nr(a.references_document), bref = nr(b.references_document);
  if ((aref && bnr && aref === bnr) || (bref && anr && bref === anr)) {
    return { samma: true, skal: "det ena underlaget hänvisar till det andras nummer" };
  }

  const ap = text(a.service_period), bp = text(b.service_period);
  if (ap && bp && ap === bp) {
    return { samma: true, skal: `samma tjänsteperiod (${a.service_period})` };
  }

  const ak = text(a.document_kind), bk = text(b.document_kind);
  const slag = new Set(["faktura", "kvitto"]);
  if (slag.has(ak) && slag.has(bk) && ak !== bk) {
    return { samma: true, skal: "en faktura och ett kvitto för samma belopp samma dag" };
  }

  return { samma: false, skal: null };
}

/**
 * Väljer vilket av två underlag som ska vara den bokförda raden.
 * Fakturan går före kvittot: den bär momsuppgifterna och hänvisningen till
 * omvänd betalningsskyldighet. Står det lika vinner den som kom först, så att
 * valet inte ändrar sig mellan körningar.
 */
export function valjOriginal(a = {}, b = {}) {
  const rank = (r) => (text(r.document_kind) === "faktura" ? 0 : text(r.document_kind) === "kvitto" ? 1 : 2);
  const ra = rank(a), rb = rank(b);
  if (ra !== rb) return ra < rb ? a : b;
  const ta = Date.parse(a.created_at || a.uploaded_at || 0) || 0;
  const tb = Date.parse(b.created_at || b.uploaded_at || 0) || 0;
  return ta <= tb ? a : b;
}
