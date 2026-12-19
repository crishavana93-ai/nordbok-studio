/* lib/i18n.js — Swedish and English, without restructuring the app.
 *
 * WHY NOT next-intl
 * The standard library wants a [locale] route segment, which would rewrite every URL
 * and every link in the app. For a single-user tool with two languages and no SEO
 * requirement, that's a large migration buying nothing. This is ~80 lines, stores the
 * choice in a cookie, and works identically in Server and Client Components.
 *
 * WHAT STAYS IN SWEDISH, ALWAYS
 * Tax terms have no honest English equivalent and translating them makes the app less
 * accurate, not more accessible: momsdeklaration, ruta 05, F-skatt, egenavgifter,
 * NE-bilaga, kontantmetoden, omvänd betalningsskyldighet, verifikation. English users
 * get a gloss on first use, never a substitute. A translated "VAT return box 5" is a
 * phrase you cannot type into Skatteverket's search.
 */

"use client";

import { createContext, useContext, useMemo } from "react";

export const LOCALES = ["sv", "en"];
export const DEFAULT_LOCALE = "sv";
export const LOCALE_COOKIE = "nordbok_locale";

const DICT = {
  sv: {
    "common.loading": "Laddar…",
    "common.cancel": "Avbryt",
    "common.save": "Spara",
    "common.confirm": "Bekräfta",
    "common.delete": "Ta bort",
    "common.edit": "Ändra",
    "common.close": "Stäng",
    "common.showTable": "Visa tabell",
    "common.hideTable": "Dölj tabell",
    "common.all": "Alla",

    "nav.dashboard": "Översikt",
    "nav.invoices": "Fakturor",
    "nav.receipts": "Kvitton",
    "nav.vat": "Moms",
    "nav.more": "Mer",
    "nav.finance": "Finans",
    "nav.clients": "Kunder",
    "nav.bank": "Bank",
    "nav.mileage": "Körjournal",
    "nav.travel": "Affärsresor",
    "nav.archive": "Arkiv",
    "nav.deadlines": "Deadlines",
    "nav.assistant": "Assistent",
    "nav.settings": "Inställningar",

    "dash.vatPeriod": "Moms",
    "dash.toPay": "att betala",
    "dash.toReclaim": "att få tillbaka",
    "dash.daysLeft": "{n} dagar kvar",
    "dash.period": "Period",
    "dash.due": "Senast",
    "dash.method": "Metod",
    "dash.cashMethod": "Kontantmetoden",
    "dash.revenue": "Intäkter {year}",
    "dash.costs": "Kostnader {year}",
    "dash.unpaid": "Obetalda fakturor",
    "dash.noInvoiceYet": "Ingen faktura utfärdad ännu",
    "dash.nothingOutstanding": "Inga utestående",
    "dash.allConverted": "Alla poster omräknade",
    "dash.needsConversion": "{n} poster väntar på omräkning",
    "dash.oneReturn": "En momsdeklaration för hela verksamheten",

    "receipts.title": "Kvitton",
    "receipts.add": "Nytt kvitto",
    "receipts.empty": "Inga kvitton ännu — lägg till ditt första.",
    "receipts.date": "Datum",
    "receipts.vendor": "Leverantör",
    "receipts.treatment": "Momsbehandling",
    "receipts.vat": "Moms",
    "receipts.total": "Total",
    "receipts.missing": "Saknas",
    "receipts.noRate": "kurs saknas",
    "receipts.hasFile": "Kvittobild sparad",
    "receipts.needsFx": "{n} poster i utländsk valuta saknar SEK-omräkning och räknas inte med i momsdeklarationen.",
    "receipts.untreated": "{n} kvitton saknar momsbehandling och hamnar inte i ruta 48.",
    "receipts.noun.one": "kvitto",
    "receipts.noun.many": "kvitton",
    "receipts.costsYear": "Kostnader {year}",
    "receipts.saved": "{n} kvitton sparade · bilden är verifikationen",
    "receipts.fixLabel": "Åtgärda",
    "receipts.fxTitle": "Saknar SEK-kurs",
    "receipts.fxBody": "{n} {noun} i utländsk valuta är inte omräknade. De räknas inte med i momsdeklarationen förrän de är det, så perioden blir för låg.",
    "receipts.reviewLabel": "Granska",
    "receipts.untreatedTitle": "Momsbehandling saknas",
    "receipts.untreatedBody": "{n} {noun} saknar behandling. Utan den vet vi inte om momsen får dras av i ruta 48.",
    "receipts.loadFailed": "Kunde inte hämta kvittona.",
    "receipts.businessShare": "Andel affär",
    "receipts.correct": "Rätta",
    "set.company.title": "Företagsuppgifter",
    "set.company.note": "Säljaren på fakturan. Måste vara ett namn som är registrerat hos Bolagsverket — annars ditt eget för- och efternamn.",
    "set.company.name": "Företagsnamn",
    "set.personnummer": "Personnummer",
    "set.personnummer.hint": "Din skatteidentitet som enskild näringsidkare. Står på fakturan så kunden kan betala rätt. 12 siffror.",
    "set.orgnr": "Organisationsnummer",
    "set.orgnr.hint": "Frivilligt för enskild firma. Ansök hos Bolagsverket om du hellre vill ha ett separat orgnr än personnummer på fakturorna.",
    "set.vatnr": "Momsregistreringsnummer",
    "set.vatnr.hint": "SE + personnummer + 01. Lämna tomt så byggs det när du sparar.",
    "set.fskatt": "Godkänd för F-skatt",
    "set.fskatt.hint": "Utan F-skatt måste din kund hålla inne 30 % i preliminärskatt. Ansök på skatteverket.se.",
    "set.address": "Adress",
    "set.postcode": "Postnummer",
    "set.city": "Ort",
    "set.pay.title": "Hur du får betalt",
    "set.pay.note": "Minst ett av dessa måste finnas, annars stoppas fakturan innan den skickas.",
    "set.bankgiro": "Bankgiro",
    "set.plusgiro": "Plusgiro",
    "set.iban": "IBAN",
    "set.iban.hint": "För kunder utanför Sverige.",
    "set.send.title": "Utskick",
    "set.send.note": "Fakturor går via e-postleverantörens servrar, inte via ditt mailprogram — därför syns de aldrig i mappen Skickat.",
    "set.sender": "Avsändaradress",
    "set.sender.hint": "Domänen måste vara verifierad hos leverantören, annars vägrar utskicket. En verksamhet kan ha en egen adress som går före den här.",
    "set.bcc": "Blindkopia till",
    "set.bcc.hint": "Lägger en riktig kopia av varje skickad faktura i din egen inkorg.",
    "set.replyto": "Svar på fakturor går till",
    "set.vat.title": "Moms och redovisning",
    "set.vat.note": "Uppgifterna står på momsregistreringsbeviset. Redovisningsperioden avgör när deklarationen ska lämnas, och kvartal eller helår skiljer flera månader — därför gissar appen den inte.",
    "set.vatFrom": "Momsregistrerad från",
    "set.vatFrom.hint": "Datumet Skatteverket registrerade verksamheten. Ingående moms på förvärv före detta datum är som huvudregel inte avdragsgill.",
    "set.period": "Redovisningsperiod",
    "set.period.hint": "Skatteverket bestämmer den vid registreringen. Lämnas den tom varnar appen inte för missade deklarationer.",
    "set.deregFrom": "Avregistrerad från",
    "set.deregFrom.hint": "Lämna tom så länge du är registrerad.",
    "set.ps": "Lämnar periodisk sammanställning",
    "set.ps.hint": "EU-handel. Påverkar bara helårsmoms: med den 26 februari, utan den 12 maj året efter.",
    "set.defaults.title": "Standardvärden på nya fakturor",
    "set.terms": "Betalningsvillkor",
    "set.vatRate": "Momssats",
    "set.currency": "Valuta",
    "set.currency.hint": "Fakturerar du en svensk kund ska det nästan alltid vara SEK — en faktura i annan valuta måste dessutom visa momsen i kronor.",
    "set.oss": "OSS-registrerad",
    "set.oss.hint": "Krävs vid B2C-försäljning inom EU över 99 680 kr per år.",
    "set.footer": "Text längst ner på fakturan",
    "set.footer.hint": "T.ex. webbplats eller säljvillkor. En verksamhet kan ha en egen som går före.",
    "set.notif.title": "Notiser",
    "set.notif.note": "Kryssen gäller e-post. Push gäller den enhet du slår på den från — en prenumeration per webbläsare, inte per konto.",
    "set.title": "Inställningar",
    "set.fskatt.yes": "Ja — visa på fakturor",
    "set.period.month": "Månadsvis",
    "set.period.year": "Helår",
    "set.unsaved": "Du har ändringar som inte är sparade.",
    "set.saving": "Sparar…",
    "set.save": "Spara ändringar",
    "set.saved": "Sparat",

    "inv.title": "Fakturor",
    "inv.new": "Ny faktura",
    "inv.number": "Fakturanummer",
    "inv.client": "Kund",
    "inv.issued": "Datum",
    "inv.due": "Förfaller",
    "inv.status": "Status",
    "inv.send": "Skicka faktura",
  },

  en: {
    "common.loading": "Loading…",
    "common.cancel": "Cancel",
    "common.save": "Save",
    "common.confirm": "Confirm",
    "common.delete": "Delete",
    "common.edit": "Edit",
    "common.close": "Close",
    "common.showTable": "Show table",
    "common.hideTable": "Hide table",
    "common.all": "All",

    "nav.dashboard": "Overview",
    "nav.invoices": "Invoices",
    "nav.receipts": "Receipts",
    "nav.vat": "VAT",
    "nav.more": "More",
    "nav.finance": "Finance",
    "nav.clients": "Clients",
    "nav.bank": "Bank",
    "nav.mileage": "Mileage",
    "nav.travel": "Travel",
    "nav.archive": "Archive",
    "nav.deadlines": "Deadlines",
    "nav.assistant": "Assistant",
    "nav.settings": "Settings",

    // "moms" is kept — it's the word on the form you file
    "dash.vatPeriod": "Moms (VAT)",
    "dash.toPay": "to pay",
    "dash.toReclaim": "to reclaim",
    "dash.daysLeft": "{n} days left",
    "dash.period": "Period",
    "dash.due": "Due",
    "dash.method": "Method",
    "dash.cashMethod": "Kontantmetoden (cash basis)",
    "dash.revenue": "Revenue {year}",
    "dash.costs": "Costs {year}",
    "dash.unpaid": "Unpaid invoices",
    "dash.noInvoiceYet": "No invoice issued yet",
    "dash.nothingOutstanding": "Nothing outstanding",
    "dash.allConverted": "All entries converted",
    "dash.needsConversion": "{n} entries awaiting conversion",
    "dash.oneReturn": "One momsdeklaration for the whole business",

    "receipts.title": "Receipts",
    "receipts.add": "New receipt",
    "receipts.empty": "No receipts yet — add your first.",
    "receipts.date": "Date",
    "receipts.vendor": "Supplier",
    "receipts.treatment": "VAT treatment",
    "receipts.vat": "VAT",
    "receipts.total": "Total",
    "receipts.missing": "Missing",
    "receipts.noRate": "no rate",
    "receipts.hasFile": "Receipt image stored",
    "receipts.needsFx": "{n} entries in foreign currency have no SEK conversion and are excluded from the VAT return.",
    "receipts.untreated": "{n} receipts have no VAT treatment and won't reach ruta 48.",
    "receipts.noun.one": "receipt",
    "receipts.noun.many": "receipts",
    "receipts.costsYear": "Costs {year}",
    "receipts.saved": "{n} receipts stored · the image is the verifikation",
    "receipts.fixLabel": "Fix",
    "receipts.fxTitle": "No SEK rate",
    "receipts.fxBody": "{n} {noun} in foreign currency have not been converted. They stay out of the momsdeklaration until they are, so the period comes out too low.",
    "receipts.reviewLabel": "Review",
    "receipts.untreatedTitle": "No momsbehandling set",
    "receipts.untreatedBody": "{n} {noun} have no treatment set. Without it we cannot tell whether the VAT may be deducted in ruta 48.",
    "receipts.loadFailed": "Could not load the receipts.",
    "receipts.businessShare": "Business share",
    "receipts.correct": "Correct",
    "set.company.title": "Company details",
    "set.company.note": "The seller on your invoices. Must be a name registered with Bolagsverket — otherwise your own first and last name.",
    "set.company.name": "Company name",
    "set.personnummer": "Personnummer",
    "set.personnummer.hint": "Your tax identity as an enskild näringsidkare. It goes on the invoice so the customer can pay the right person. 12 digits.",
    "set.orgnr": "Organisationsnummer",
    "set.orgnr.hint": "Optional for an enskild firma. Apply at Bolagsverket if you would rather have a separate orgnr than your personnummer on invoices.",
    "set.vatnr": "Momsregistreringsnummer",
    "set.vatnr.hint": "SE + personnummer + 01. Leave it empty and it is built when you save.",
    "set.fskatt": "Approved for F-skatt",
    "set.fskatt.hint": "Without F-skatt your customer must withhold 30 % in preliminary tax. Apply at skatteverket.se.",
    "set.address": "Address",
    "set.postcode": "Postcode",
    "set.city": "City",
    "set.pay.title": "How you get paid",
    "set.pay.note": "At least one of these must be filled in, or the invoice is stopped before it is sent.",
    "set.bankgiro": "Bankgiro",
    "set.plusgiro": "Plusgiro",
    "set.iban": "IBAN",
    "set.iban.hint": "For customers outside Sweden.",
    "set.send.title": "Sending",
    "set.send.note": "Invoices go through the email provider's servers, not your mail app — which is why they never show up in your Sent folder.",
    "set.sender": "Sender address",
    "set.sender.hint": "The domain must be verified with the provider or the send is refused. A verksamhet can have an address of its own that takes precedence.",
    "set.bcc": "Blind copy to",
    "set.bcc.hint": "Puts a real copy of every invoice you send in your own inbox.",
    "set.replyto": "Replies to invoices go to",
    "set.vat.title": "Moms and reporting",
    "set.vat.note": "These details are on your momsregistreringsbevis. The reporting period decides when the deklaration is due, and kvartal or helår differ by several months — so the app does not guess it.",
    "set.vatFrom": "Momsregistrerad from",
    "set.vatFrom.hint": "The date Skatteverket registered the business. Input VAT on purchases before that date is as a rule not deductible.",
    "set.period": "Reporting period",
    "set.period.hint": "Skatteverket sets it at registration. Left empty, the app cannot warn you about a deklaration you have missed.",
    "set.deregFrom": "Deregistered from",
    "set.deregFrom.hint": "Leave it empty for as long as you are registered.",
    "set.ps": "Files periodisk sammanställning",
    "set.ps.hint": "EU trade. Affects helår moms only: with it 26 February, without it 12 May the year after.",
    "set.defaults.title": "Defaults on new invoices",
    "set.terms": "Payment terms",
    "set.vatRate": "VAT rate",
    "set.currency": "Currency",
    "set.currency.hint": "Invoicing a Swedish customer it should almost always be SEK — an invoice in another currency must also show the VAT in kronor.",
    "set.oss": "OSS-registered",
    "set.oss.hint": "Required for B2C sales inside the EU above 99 680 kr a year.",
    "set.footer": "Text at the bottom of the invoice",
    "set.footer.hint": "E.g. website or terms of sale. A verksamhet can have one of its own that takes precedence.",
    "set.notif.title": "Notifications",
    "set.notif.note": "The checkboxes are for email. Push applies to the device you switch it on from — one subscription per browser, not per account.",
    "set.title": "Settings",
    "set.fskatt.yes": "Yes — show on invoices",
    "set.period.month": "Monthly",
    "set.period.year": "Helår (annual)",
    "set.unsaved": "You have unsaved changes.",
    "set.saving": "Saving…",
    "set.save": "Save changes",
    "set.saved": "Saved",

    "inv.title": "Invoices",
    "inv.new": "New invoice",
    "inv.number": "Invoice number",
    "inv.client": "Client",
    "inv.issued": "Issued",
    "inv.due": "Due",
    "inv.status": "Status",
    "inv.send": "Send invoice",
  },
};

const Ctx = createContext(DEFAULT_LOCALE);

export function LocaleProvider({ locale, children }) {
  const value = LOCALES.includes(locale) ? locale : DEFAULT_LOCALE;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Translate. Falls back to Swedish, then to the key itself — never to blank. */
export function translate(locale, key, vars) {
  const l = LOCALES.includes(locale) ? locale : DEFAULT_LOCALE;
  let s = DICT[l]?.[key] ?? DICT[DEFAULT_LOCALE]?.[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}

export function useT() {
  const locale = useContext(Ctx);
  return useMemo(
    () => ({
      locale,
      t: (key, vars) => translate(locale, key, vars),
      /** Money in the row's own currency, formatted for the reader's locale. */
      money: (amount, currency = "SEK", opts = {}) =>
        new Intl.NumberFormat(locale === "en" ? "en-GB" : "sv-SE", {
          style: "currency",
          currency,
          minimumFractionDigits: opts.decimals ?? 0,
          maximumFractionDigits: opts.decimals ?? 0,
        }).format(Number(amount) || 0),
      date: (d) =>
        d ? new Date(d).toLocaleDateString(locale === "en" ? "en-GB" : "sv-SE") : "—",
    }),
    [locale]
  );
}

/** Set the locale and reload. Cookie, not localStorage — the server needs to read it. */
export function setLocale(locale) {
  if (!LOCALES.includes(locale)) return;
  document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=31536000; samesite=lax`;
  window.location.reload();
}
