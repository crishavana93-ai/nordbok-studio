/* app/terms/page.jsx — användarvillkor. Publik av samma skäl som /privacy. */

import { getLocale } from "@/lib/locale-server";

export const metadata = { title: "Villkor · Nordbok Studio" };

export default async function TermsPage() {
  const locale = await getLocale();
  const sv = locale !== "en";
  return (
    <div className="mx-auto w-full max-w-[640px] px-5 py-10">
      <h1 className="text-[22px] font-semibold tracking-[-0.01em]">{sv ? "Villkor" : "Terms"}</h1>
      <div className="mt-4 flex flex-col gap-3 text-[14.5px] leading-relaxed text-ink-2">
        {sv ? (
          <>
            <p>Nordbok Studio är ett privat verktyg för ägarens egen bokföring. Det erbjuds inte till andra användare och utgör ingen tjänst mot allmänheten.</p>
            <p>Appen ger inte skatterådgivning. Siffror och underlag kontrolleras av ägaren innan något lämnas till Skatteverket.</p>
            <p>Bankdata hämtas med ägarens eget godkännande via Enable Banking och hanteras enligt integritetspolicyn på /privacy.</p>
          </>
        ) : (
          <>
            <p>Nordbok Studio is a private tool for the owner's own accounting. It is not offered to other users and is not a service to the public.</p>
            <p>The app does not provide tax advice. Figures are checked by the owner before anything is filed with Skatteverket.</p>
            <p>Bank data is fetched with the owner's own consent via Enable Banking and handled per the privacy policy at /privacy.</p>
          </>
        )}
      </div>
    </div>
  );
}
