/* lib/nav.js — the ONE map of where things live.
 *
 * Architecture (Grassfeld-style, 2026-09-24): four fixed destinations plus Mer.
 *   Hem · Pengar · Moms · Underlag — Transaktioner är ryggraden; kvitton och
 *   fakturor är bevis som hänger på den. Underlag samlar bevisen bakom en flik.
 *
 * v2 (2026-12-13): varje post bär sin engelska etikett (en / hintEn / titleEn-
 * fältet en på sektioner). navLabel/navHint/navTitle väljer efter språkvalet —
 * skattetermer som Moms förblir svenska i båda språken (se lib/i18n.js).
 *
 * BottomNav, Sidebar and SectionTabs all read from here. Add a page here or it
 * does not exist in the navigation.
 */

export const PRIMARY = [
  { href: "/hem", label: "Hem", en: "Home", icon: "home" },
  { href: "/bank", label: "Pengar", en: "Money", icon: "swap" },
  { href: "/moms", label: "Moms", en: "VAT (moms)", icon: "vat" },
  { href: "/receipts", label: "Underlag", en: "Records", icon: "folder", group: "underlag" },
];

/* The segmented control shown at the top of every Underlag page. */
export const UNDERLAG = [
  { href: "/receipts", label: "Kvitton", en: "Receipts", icon: "receipt" },
  { href: "/invoices", label: "Fakturor", en: "Invoices", icon: "invoice" },
  { href: "/documents", label: "Arkiv", en: "Archive", icon: "folder" },
];

export const MORE_SECTIONS = [
  {
    title: "Koll på läget",
    en: "Keeping track",
    items: [
      { href: "/brief", label: "Veckobrev", en: "Weekly brief", icon: "news", hint: "Veckans siffror och vad du ska göra", hintEn: "This week's numbers and what to do" },
      { href: "/dashboard", label: "Siffror", en: "Numbers", icon: "chart", hint: "Diagram, intäkter och kostnader per månad", hintEn: "Charts, income and costs by month" },
      { href: "/assistant", label: "Assistent", en: "Assistant", icon: "spark", hint: "Fråga om moms, avdrag och skatt", hintEn: "Ask about moms, deductions and tax" },
      { href: "/deadlines", label: "Deadlines", en: "Deadlines", icon: "clock", hint: "Moms, F-skatt och deklaration", hintEn: "Moms, F-skatt and the declaration" },
      { href: "/finansiering", label: "Finans", en: "Finance", icon: "chart", hint: "Resultat, skatt och kassaflöde", hintEn: "Result, tax and cash flow" },
    ],
  },
  {
    title: "Verksamheten",
    en: "The business",
    items: [
      { href: "/clients", label: "Kunder", en: "Clients", icon: "users", hint: "Fakturamottagare", hintEn: "Invoice recipients" },
      { href: "/mileage", label: "Körjournal", en: "Mileage log", icon: "car", hint: "Milersättning", hintEn: "Mileage allowance" },
      { href: "/resor", label: "Affärsresor", en: "Business trips", icon: "plane", hint: "Traktamente och resekostnader", hintEn: "Per diems and travel costs" },
    ],
  },
  {
    title: "Konto",
    en: "Account",
    items: [
      { href: "/settings", label: "Inställningar", en: "Settings", icon: "cog", hint: "Företag, moms-nr, notiser", hintEn: "Company, VAT number, notifications" },
      { href: "/help", label: "Hjälp", en: "Help", icon: "help", hint: "Så funkar appen", hintEn: "How the app works" },
    ],
  },
];

export const navLabel = (item, locale) => (locale === "en" && item.en) || item.label;
export const navHint = (item, locale) => (locale === "en" && item.hintEn) || item.hint;
export const navTitle = (sec, locale) => (locale === "en" && sec.en) || sec.title;

export const isOn = (pathname, href) => pathname === href || pathname?.startsWith(href + "/");
export const inUnderlag = (pathname) => UNDERLAG.some((u) => isOn(pathname, u.href));
