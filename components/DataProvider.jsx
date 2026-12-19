"use client";
import { SWRConfig } from "swr";

/* ─────────────────────────────────────────────────────────────────────────────
   Delad datacache för klientsidorna.

   Problemet den löser: varje klientsida hämtade sitt eget data i useEffect när
   den monterades, och ingenting sparades mellan sidbyten. Att gå tillbaka till
   en sida man precis lämnat kostade alltså exakt lika mycket som första
   besöket — på telefon 1–2 sekunder tom skärm per tryck.

   keepPreviousData gör att en sida man redan sett målas direkt ur cachen och
   uppdateras i bakgrunden. revalidateOnFocus är av: på telefon växlar man app
   hela tiden, och varje växling hade annars kostat en ny omgång frågor.
   ───────────────────────────────────────────────────────────────────────────── */
export default function DataProvider({ children }) {
  return (
    <SWRConfig
      value={{
        revalidateOnFocus: false,
        revalidateOnReconnect: true,
        keepPreviousData: true,
        dedupingInterval: 30_000,
        errorRetryCount: 2,
      }}
    >
      {children}
    </SWRConfig>
  );
}
