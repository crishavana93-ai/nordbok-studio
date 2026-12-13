/* app/privacy/page.jsx — integritetspolicy. Publik: länkas från bankens
   samtyckesskärm (Enable Banking) och måste gå att läsa utan inloggning. */

import { getLocale } from "@/lib/locale-server";

export const metadata = { title: "Integritet · Nordbok Studio" };

export default async function PrivacyPage() {
  const locale = await getLocale();
  const sv = locale !== "en";
  return (
    <div className="mx-auto w-full max-w-[640px] px-5 py-10">
      <h1 className="text-[22px] font-semibold tracking-[-0.01em]">{sv ? "Integritet" : "Privacy"}</h1>
      <div className="mt-4 flex flex-col gap-3 text-[14.5px] leading-relaxed text-ink-2">
        {sv ? (
          <>
            <p>Nordbok Studio är ett bokföringsverktyg som ägaren använder för sin egen enskilda firma. Appen har en enda användare: ägaren själv.</p>
            <p>Via bankkopplingen (Enable Banking, PSD2) läser appen kontotransaktioner från konton som ägaren själv har godkänt. Åtkomsten är läsning, aldrig betalningar, och kan återkallas när som helst hos banken eller genom att godkännandet löper ut (180 dagar).</p>
            <p>Uppgifterna används enbart till ägarens egen bokföring: verifikationer, momsdeklaration och deklarationsunderlag enligt bokföringslagen, som kräver att räkenskapsmaterial bevaras i sju år. Ingenting säljs, delas eller används till något annat.</p>
            <p>Frågor om personuppgifter: hello@turquinostudios.com.</p>
          </>
        ) : (
          <>
            <p>Nordbok Studio is a bookkeeping tool the owner uses for his own Swedish sole proprietorship. The app has a single user: the owner himself.</p>
            <p>Through the bank connection (Enable Banking, PSD2) the app reads account transactions from accounts the owner has approved. Access is read-only, never payments, and can be revoked at any time with the bank or by letting the consent expire (180 days).</p>
            <p>The data is used solely for the owner's own accounting: verifications, VAT returns and tax filings under the Swedish Bookkeeping Act, which requires records to be kept for seven years. Nothing is sold, shared or used for anything else.</p>
            <p>Data protection contact: hello@turquinostudios.com.</p>
          </>
        )}
      </div>
    </div>
  );
}
