/* lib/locale-server.js — läs språkvalet i Server Components.
 *
 * VARFÖR DEN HÄR FILEN FINNS
 * lib/i18n.js är "use client". Importeras LOCALE_COOKIE därifrån i en Server
 * Component blir exporten en client-referens, inte strängen "nordbok_locale" —
 * jar.get(<referens>) hittar aldrig kakan, och servern renderade därför alltid
 * svenska oavsett vad användaren valt. Kaknamnet måste därför finnas på ett
 * ställe servern kan läsa som värde. Håll det i synk med lib/i18n.js.
 */

import "server-only";
import { cookies } from "next/headers";

export const LOCALE_COOKIE = "nordbok_locale";
export const DEFAULT_LOCALE = "sv";

export async function getLocale() {
  const jar = await cookies();
  return jar.get(LOCALE_COOKIE)?.value === "en" ? "en" : "sv";
}
