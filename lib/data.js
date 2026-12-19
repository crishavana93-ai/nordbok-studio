"use client";
import useSWR from "swr";
import { browserClient } from "@/lib/supabase";
import { readActiveOwnerId } from "@/lib/owner-client";

/* ─────────────────────────────────────────────────────────────────────────────
   Vems böcker, en gång per session i stället för en gång per sida.

   Arton sidor anropade sb.auth.getUser(), som är ett nätanrop till Supabase
   Auth — runt 100–200 ms innan sidans egna frågor ens hinner börja. getSession()
   läser samma session lokalt. Det är säkert att välja filter på: RLS avgör vad
   som faktiskt får läsas, och en lokalt läst session ger ingen extra åtkomst.
   ───────────────────────────────────────────────────────────────────────────── */
export function useAgare() {
  const sb = browserClient();
  const { data } = useSWR(
    "agare",
    async () => {
      const { data: { session } } = await sb.auth.getSession();
      if (!session?.user?.id) return null;
      return readActiveOwnerId(session.user.id) || session.user.id;
    },
    { revalidateOnFocus: false, dedupingInterval: 300_000 }
  );
  return data ?? null;
}

/** Litet skal runt useSWR som väntar på ägaren innan den frågar. */
export function useAgarData(namn, hamta, options) {
  const agare = useAgare();
  return useSWR(agare ? [namn, agare] : null, ([, id]) => hamta(id), options);
}
