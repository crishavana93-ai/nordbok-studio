"use client";

/* components/BankKoppling.jsx — the card at the top of Pengar that connects
   Revolut (or any bank Enable Banking covers) and shows sync status.

   Why the consent nags every 180 days: PSD2 says so. The app cannot extend it;
   the user re-approves in Revolut. The card counts down and says it plainly. */

import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { browserClient } from "@/lib/supabase";
import { readActiveOwnerId } from "@/lib/owner-client";
import { time, dateISO } from "@/lib/format";
import { useT } from "@/lib/i18n";

export default function BankKoppling({ onSynced }) {
  const { locale } = useT();
  const B = BK[locale] || BK.sv;
  const params = useSearchParams();
  const [conns, setConns] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    const sb = browserClient();
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return;
    const { data } = await sb.from("studio_bank_connections").select("*")
      .eq("user_id", readActiveOwnerId(user.id)).not("session_id", "is", null).order("created_at", { ascending: false });
    setConns(data || []);
  }, []);
  useEffect(() => { load(); }, [load]);

  /* The callback lands on /bank?koppling=… */
  useEffect(() => {
    const k = params?.get("koppling");
    if (!k) return;
    if (k === "klar") setMsg(B.done(params.get("nya") || 0));
    else if (k === "fel") setErr(B.failed(params.get("msg") || B.unknown));
    else if (k === "avbruten") setErr(B.aborted);
    else if (k === "okand") setErr(B.nomatch);
    if (k === "klar") onSynced?.();
  }, [params, onSynced]);

  async function connect(aspsp_name, psu_type = "personal") {
    setBusy(true); setErr(""); setMsg("");
    const r = await fetch("/api/bank/connect", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ aspsp_name, aspsp_country: "SE", psu_type }) });
    const j = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok || !j.url) { setErr(j.error || B.startFail); return; }
    window.location.href = j.url;
  }

  async function sync() {
    setBusy(true); setErr(""); setMsg("");
    const r = await fetch("/api/bank/sync", { method: "POST" });
    const j = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) { setErr(j.error || B.syncFail); return; }
    setMsg(j.inserted ? B.newTx(j.inserted) : B.nothingNew);
    if (j.errors?.length) setErr(j.errors.join(" · "));
    await load(); onSynced?.();
  }

  const live = conns || [];
  const soon = live.find((c) => c.valid_until && (new Date(c.valid_until) - Date.now()) < 14 * 86400000);

  return (
    <section className="rounded-[var(--radius-card)] border border-border bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[15.5px] font-medium tracking-[-0.01em]">{B.h}</h2>
          {conns === null ? (
            <p className="mt-1 text-[12.5px] text-ink-3">{B.loading}</p>
          ) : live.length === 0 ? (
            <p className="mt-1 max-w-[52ch] text-[12.5px] leading-relaxed text-ink-3">
              {B.pitch}
            </p>
          ) : (
            <ul className="mt-1 flex flex-col gap-1 text-[12.5px] text-ink-2">
              {live.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-x-2">
                  <span className="size-1.5 rounded-full bg-good" />
                  <span className="font-medium text-ink">{c.aspsp_name}{c.psu_type === "business" ? " Business" : ""}</span>
                  <span>· {B.accounts((c.accounts || []).length)}</span>
                  {c.last_sync_at && <span>· {B.synced} {dateISO(c.last_sync_at)} {time(c.last_sync_at)}</span>}
                  {c.valid_until && <span className="text-ink-3">· {B.validTo} {dateISO(c.valid_until)}</span>}
                  {c.last_error && <span className="text-crit">· {c.last_error}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="flex shrink-0 gap-2">
          {live.length > 0 && (
            <button onClick={sync} disabled={busy}
              className="rounded-[var(--radius-ctl)] border border-border-firm px-3.5 py-2.5 text-[13.5px] font-medium disabled:opacity-40">
              {busy ? B.fetching : B.syncNow}
            </button>
          )}
          <button onClick={() => connect("Revolut")} disabled={busy}
            className="rounded-[var(--radius-ctl)] bg-brand px-4 py-2.5 text-[13.5px] font-semibold text-brand-ink disabled:opacity-40">
            {B.connectRevolut}
          </button>
          <button onClick={() => connect("Nordea")} disabled={busy}
            className="rounded-[var(--radius-ctl)] border border-border-firm px-3.5 py-2.5 text-[13.5px] font-medium disabled:opacity-40">
            {B.connectNordea}
          </button>
        </div>
      </div>
      {soon && (
        <p className="mt-3 rounded-[var(--radius-ctl)] border border-warn/40 bg-warn-bg px-3 py-2 text-[12.5px] text-ink-2">
          {B.expiring(soon.aspsp_name, dateISO(soon.valid_until))}
        </p>
      )}
      {msg && <p role="status" className="mt-3 text-[12.5px] text-good">{msg}</p>}
      {err && <p role="alert" className="mt-3 text-[12.5px] text-crit">{err}</p>}
    </section>
  );
}


/* Två språk, samma mönster som sidorna: en ordbok, logiken orörd. */
const BK = {
  sv: {
    h: "Bankkoppling",
    loading: "Laddar…",
    pitch: "Koppla Revolut eller Nordea så hämtas varje transaktion automatiskt, varje natt. Du godkänner i bankens egen app; den här appen kan bara läsa, aldrig betala. Godkännandet gäller 180 dagar.",
    accounts: (n) => `${n} konton`,
    synced: "synkad", validTo: "godkänd till",
    fetching: "Hämtar…", syncNow: "Synka nu",
    connectRevolut: "Koppla Revolut", connectNordea: "Koppla Nordea",
    expiring: (bank, d) => `Godkännandet för ${bank} går ut ${d}. Tryck på bankens knapp igen för att förnya.`,
    done: (n) => `Banken är kopplad. ${n} transaktioner hämtade.`,
    failed: (m) => `Kopplingen misslyckades: ${m}`,
    unknown: "okänt fel",
    aborted: "Kopplingen avbröts i banken.",
    nomatch: "Kopplingen kunde inte matchas. Försök igen.",
    startFail: "Kunde inte starta kopplingen.",
    syncFail: "Synkningen misslyckades.",
    newTx: (n) => `${n} nya transaktioner.`,
    nothingNew: "Inget nytt sedan sist.",
  },
  en: {
    h: "Bank connection",
    loading: "Loading…",
    pitch: "Connect Revolut or Nordea and every transaction is fetched automatically, every night. You approve in the bank's own app; this app can only read, never pay. The approval lasts 180 days.",
    accounts: (n) => `${n} accounts`,
    synced: "synced", validTo: "approved until",
    fetching: "Fetching…", syncNow: "Sync now",
    connectRevolut: "Connect Revolut", connectNordea: "Connect Nordea",
    expiring: (bank, d) => `The approval for ${bank} expires ${d}. Press the bank's button again to renew.`,
    done: (n) => `Bank connected. ${n} transactions fetched.`,
    failed: (m) => `The connection failed: ${m}`,
    unknown: "unknown error",
    aborted: "The connection was cancelled in the bank.",
    nomatch: "The connection could not be matched. Try again.",
    startFail: "Could not start the connection.",
    syncFail: "The sync failed.",
    newTx: (n) => `${n} new transactions.`,
    nothingNew: "Nothing new since last time.",
  },
};
