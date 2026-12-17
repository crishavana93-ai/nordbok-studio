/* ═════════════════════════════════════════════════════════════════════════════
   lib/momsbehandling.js — härleder momsbehandling ur vad som står på kvittot
   ─────────────────────────────────────────────────────────────────────────────
   Bakgrunden: tre kvitton kom in via kvittoinkorgen 17 dec. Två var från
   Anthropic Ireland, som inte debiterar moms eftersom köparen är momsregistrerad
   i Sverige. Tolkningen satte momssats 0 och lämnade vat_treatment tom. En tom
   behandling faller i lib/bokforing.js ned i default-grenen: kostnaden bokförs,
   och ruta 21 blir aldrig ifylld. Momsen blir noll att betala i båda fallen, så
   ingen summa ser fel ut — felet syns bara som en ruta i deklarationen som står
   tom fast den skulle burit ett belopp.

   Det tredje kvittot visade varför regeln inte får utgå från leverantörens land.
   Apple Distribution International Ltd. är ett IRLÄNDSKT bolag, men fakturerar
   under SVENSKT momsnummer (SE 502070882101) och debiterar 25 % svensk moms i
   kronor. En landsbaserad regel hade kallat det "oss_non_ded" och kastat bort
   199,80 kr i fullt lagligt avdrag — och dessutom uppmanat till att lämna ett
   momsnummer som redan står på fakturan.

   Det som avgör är alltså vilket momsnummer SÄLJAREN FAKTURERAR UNDER, inte var
   bolaget hör hemma. Ett svenskt momsnummer betyder svensk omsättning och vanligt
   ingående momsavdrag, oavsett bolagets hemvist. Landet används bara som
   reservuppgift när momsnummer saknas på underlaget.

   Regeln står här och inte i webhooken, eftersom samma fråga ställs igen varje
   gång ett kvitto kommer in på ett annat sätt — uppladdning, foto, import. Två
   vägar in i samma tabell med var sin regel glider isär (se kvitto-regler.js).

   Och när underlaget inte räcker härleds ingenting: ett tomt fält med skälet
   utskrivet är ärligt, en gissning är det inte.
   ═════════════════════════════════════════════════════════════════════════════ */

/* EU:s momsområde. EL är den kod momsnummer använder för Grekland, GR är
   landskoden; båda förekommer på fakturor. GB står medvetet inte med. */
export const EU_LANDER = new Set([
  "AT", "BE", "BG", "CY", "CZ", "DE", "DK", "EE", "ES", "FI", "FR", "GR", "EL",
  "HR", "HU", "IE", "IT", "LT", "LU", "LV", "MT", "NL", "PL", "PT", "RO", "SE",
  "SI", "SK",
]);

const prefix = (s) => {
  const m = typeof s === "string" ? s.trim().toUpperCase().match(/^([A-Z]{2})/) : null;
  return m ? m[1] : null;
};

/**
 * Härleder momsbehandling för ett inköp.
 *
 * Returnerar ALDRIG en behandling den inte kan belägga. Ett null betyder
 * "människan får avgöra", och `skal` säger varför — texten är skriven för att
 * läsas i granskningskön, inte i en logg.
 *
 * @param {object} fakta
 * @param {string|null} fakta.saljarMomsnummer  säljarens momsnummer så som det står
 * @param {string|null} fakta.land              ISO-2 ur säljarens adress (reserv)
 * @param {number|null} fakta.momsbelopp        debiterad moms
 * @param {number|null} fakta.momssats          0, 6, 12, 25 …
 * @param {"tjanst"|"vara"|null} fakta.slag     tjänst eller vara
 * @param {boolean} fakta.omvandNotis           står "reverse charge" på underlaget
 * @returns {{behandling: string|null, skal: string, varning: string|null}}
 */
export function harledBehandling({ saljarMomsnummer, land, momsbelopp, momssats, slag, omvandNotis } = {}) {
  /* Momsnumret går före landet: det är under det numret omsättningen sker. */
  const franNummer = prefix(saljarMomsnummer);
  const franLand = prefix(land);
  const kod = franNummer || franLand;

  /* Moms som inte går att läsa är inte detsamma som moms som är noll. Saknat
     belopp tillsammans med uttalad nollsats eller en omvänd-notis är noll;
     saknas allt vet vi ingenting, och då härleds ingenting. */
  const moms = momsbelopp != null && !Number.isNaN(Number(momsbelopp)) ? Number(momsbelopp)
    : momssats === 0 || omvandNotis === true ? 0
    : null;

  if (!kod) {
    return { behandling: null, skal: "varken momsnummer eller land går att läsa ur underlaget", varning: null };
  }
  if (moms === null) {
    return { behandling: null, skal: "det går inte att läsa om leverantören debiterat moms", varning: null };
  }

  /* Svenskt momsnummer = svensk omsättning. Att bolaget ligger i Irland spelar
     ingen roll; momsen är svensk och dras av som vanligt. (Apple-fallet.) */
  if (kod === "SE") {
    return {
      behandling: "domestic",
      skal: franNummer
        ? "säljaren fakturerar under svenskt momsnummer — svensk moms, vanligt avdrag"
        : "svensk leverantör",
      varning: null,
    };
  }

  const inomEU = EU_LANDER.has(kod);

  /* Utländskt momsnummer OCH debiterad moms: utländsk moms eller moms via OSS.
     Den kan aldrig dras av i den svenska deklarationen — bara begäras tillbaka
     av leverantören. */
  if (moms > 0) {
    return {
      behandling: "oss_non_ded",
      skal: `${kod}-momsnummer med debiterad moms — den kan inte dras av i svensk deklaration`,
      varning: `Leverantören (${kod}) har debiterat moms. Lägg in ditt momsnummer hos dem, så blir kommande köp omvänd betalningsskyldighet.`,
    };
  }

  /* Noll moms + utländskt momsnummer = omvänd betalningsskyldighet. Men bara
     för TJÄNSTER. Varor från EU hör till ruta 20, och varor utifrån EU är import
     (ruta 50 plus tull). Ingen av dem kan uttryckas av lib/bokforing.js idag,
     som bara skriver ruta 21 och 22. Att sätta rc_eu på en vara vore att lägga
     den i fel ruta utan att något säger ifrån. */
  if (slag === "vara") {
    return {
      behandling: null,
      skal: `vara från ${kod} — behandlingen måste sättas för hand`,
      varning: inomEU
        ? `Varuinköp från ${kod} hör till ruta 20, som appen ännu inte bokför. Lägg in det för hand.`
        : `Varuimport från ${kod} hör till ruta 50 med tull och importmoms, som appen ännu inte bokför. Lägg in det för hand.`,
    };
  }

  const okandSlag = slag !== "tjanst";
  const ruta = inomEU ? 21 : 22;
  return {
    behandling: inomEU ? "rc_eu" : "rc_non_eu",
    skal: `tjänst från ${kod}${inomEU ? "" : " utanför EU"} utan debiterad moms — omvänd betalningsskyldighet, ruta ${ruta}`
      + (okandSlag ? " (underlaget säger inte uttryckligen tjänst)" : ""),
    varning: okandSlag
      ? `Underlaget säger inte om ${kod}-köpet är en tjänst eller en vara. Är det en vara hör det ${inomEU ? "till ruta 20, inte 21" : "till import, inte ruta 22"}.`
      : null,
  };
}
