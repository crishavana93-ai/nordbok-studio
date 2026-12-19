"use client";

/* app/bank/page.js — DIRECTION C
 *
 * Migrated 2026-08-24. Beyond colour: scoped to the active owner (the query had no
 * user_id and merged two people's accounts once revisor access existed), read and
 * write errors are surfaced instead of discarded, and the import now reports how many
 * rows it SKIPPED — importing 40 of 52 and mentioning only the 40 is how a
 * reconciliation goes quietly wrong.
 *
 * Amounts go through lib/format.js like everywhere else. The local Intl formatter here
 * rounded to whole kronor, which on a ledger you reconcile against a bank statement
 * loses the öre that make the two disagree.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { matchaTransaktioner } from "@/lib/avstamning";
import { browserClient } from "@/lib/supabase";
import { readActiveOwnerId } from "@/lib/owner-client";
import { useAgarData } from "@/lib/data";
import { money, num, dateISO } from "@/lib/format";
import { reportErrorAsync } from "@/lib/report-error";
import { isForwarder } from "@/lib/frakt";
import FraktChecklist from "@/components/FraktChecklist";
import BankKoppling from "@/components/BankKoppling";
import HemHero from "@/components/hem/HemHero";
import { useT } from "@/lib/i18n";
import { Suspense } from "react";

const LIMIT = 500;

export default function BankPage() {
  const { locale } = useT();
  const S = STR[locale] || STR.sv;
  const sb = useMemo(() => browserClient(), []);
  /* Hämtas av SWR nedan. Tidigare tre useState som fylldes i fyra steg i rad. */
  const [kopplar, setKopplar] = useState(null);
  const [busy, setBusy] = useState(false);
  const [errState, setErr] = useState("");
  const [info, setInfo] = useState("");
  const fileRef = useRef(null);
  const pdfRef = useRef(null);
  const [preview, setPreview] = useState(null);   // PDF extraction awaiting confirmation

  /* Allt sidan behöver i EN omgång parallella frågor, och cachat mellan sidbyten.
     Förut: getUser (nätanrop) → transaktionerna → inställningarna → underlagen,
     fyra rundturer i rad innan något syntes. Ingen av dem behövde vänta på den
     förra. På telefon var det ett par sekunder tom skärm vid varje tryck. */
  const { data: bankData, error: hamtFel, mutate: load } = useAgarData("bank", async (agare) => {
    const [tx, biz, kv, fk] = await Promise.all([
      sb.from("studio_bank_tx").select("*")
        .eq("user_id", agare)
        .order("tx_date", { ascending: false })
        .limit(LIMIT + 1),
      sb.from("studio_settings").select("business_account_uids")
        .eq("user_id", agare).maybeSingle(),
      sb.from("studio_receipts")
        .select("id, vendor, receipt_date, total, total_sek, vat_sek, currency, fx_rate, is_business")
        .eq("user_id", agare)
        .order("receipt_date", { ascending: false })
        .limit(500),
      sb.from("studio_invoices")
        .select("id, invoice_number, status, paid_at, due_date, total, total_sek, vat_sek, currency, fx_rate, studio_clients(name)")
        .eq("user_id", agare)
        .order("issue_date", { ascending: false })
        .limit(500),
    ]);
    if (tx.error) {
      reportErrorAsync(tx.error, { scope: "ui/bank" });
      throw new Error("Kunde inte hämta transaktionerna.");
    }
    if (kv.error) reportErrorAsync(kv.error, { scope: "ui/bank-kvitton" });
    if (fk.error) reportErrorAsync(fk.error, { scope: "ui/bank-fakturor" });

    /* Scoped to the active owner. The query had no user_id at all — fine until 006
       added revisor access, after which RLS legitimately returns both owners' rows and
       this ledger interleaved two people's bank accounts with nothing saying so. */
    const konton = Array.isArray(biz.data?.business_account_uids) ? biz.data.business_account_uids : [];
    return {
      txs: konton.length
        ? (tx.data || []).filter((t) => !t.account_uid || konton.includes(t.account_uid))
        : (tx.data || []),
      kvitton: kv.data || [],
      fakturor: (fk.data || []).map((f) => ({ ...f, client_name: f.studio_clients?.name })),
    };
  });

  /* null = vet inte ännu, [] = inga rader. Sidan skiljer på dem. */
  const txs = bankData ? bankData.txs : null;
  const kvitton = bankData?.kvitton ?? [];
  const fakturor = bankData?.fakturor ?? [];
  const err = errState || hamtFel?.message || "";

  async function importCsv(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setErr(""); setInfo(""); setBusy(true);
    try {
      const text = await file.text();
      const rows = parseCsv(text);
      if (rows.length === 0) throw new Error("Filen är tom, eller så känner vi inte igen formatet.");
      const { data: { user } } = await sb.auth.getUser();

      const parsed = rows.map(normalizeRow);
      const inserts = parsed
        .filter((r) => r && r.amount != null && r.tx_date)
        .map((r) => ({ ...r, user_id: user.id, bank: file.name.split(".")[0].slice(0, 32) }));

      if (inserts.length === 0) {
        throw new Error("Ingen rad gick att tolka. Vi läser Swedbank, SEB, Handelsbanken, Nordea och Revolut — kolla att exporten har kolumner för datum, text och belopp.");
      }
      const { fresh, dupes } = await withoutDuplicates(sb, user.id, inserts);
      if (fresh.length) {
        const { error } = await sb.from("studio_bank_tx").insert(fresh);
        if (error) throw error;
      }

      /* Say what was skipped. Importing 40 of 52 rows and reporting only the 40 is how
         a reconciliation quietly goes wrong. */
      const skipped = rows.length - inserts.length;
      setInfo([
        `Importerade ${fresh.length} transaktioner.`,
        dupes ? `${dupes} fanns redan och hoppades över.` : "",
        skipped > 0 ? `${skipped} rader saknade datum eller belopp, eller var avvisade.` : "",
      ].filter(Boolean).join(" "));
      await load();
    } catch (e2) {
      setErr(e2.message);
      reportErrorAsync(e2, { scope: "ui/bank-import" });
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  /* PDF → the server archives the statement and proposes rows. Nothing is inserted
     until the human has seen the proposal and the balance proof. */
  async function importPdf(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setErr(""); setInfo(""); setPreview(null); setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const r = await fetch("/api/bank/import-pdf", { method: "POST", body: fd });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `Fel ${r.status}`);
      if (!j.rows?.length) throw new Error("Vi hittade inga transaktioner i PDF:en. Den är arkiverad ändå under Dokument.");
      setPreview({ ...j, fileName: file.name });
    } catch (e2) {
      setErr(e2.message);
      reportErrorAsync(e2, { scope: "ui/bank-pdf" });
    } finally {
      setBusy(false);
      if (pdfRef.current) pdfRef.current.value = "";
    }
  }

  async function confirmPreview() {
    if (!preview) return;
    setBusy(true); setErr("");
    try {
      const { data: { user } } = await sb.auth.getUser();
      const bank = (preview.bank || preview.fileName.split(".")[0]).slice(0, 32);
      const inserts = preview.rows.map((r) => ({ ...r, user_id: user.id, bank }));
      const { fresh, dupes } = await withoutDuplicates(sb, user.id, inserts);
      if (fresh.length) {
        const { error } = await sb.from("studio_bank_tx").insert(fresh);
        if (error) throw error;
      }
      setInfo(`Importerade ${fresh.length} transaktioner från ${preview.fileName}.${dupes ? ` ${dupes} fanns redan.` : ""} Utdraget ligger i Dokument.`);
      setPreview(null);
      await load();
    } catch (e2) {
      setErr(e2.message);
      reportErrorAsync(e2, { scope: "ui/bank-pdf-confirm" });
    } finally {
      setBusy(false);
    }
  }

  /* Kolumnerna matched_receipt och matched_invoice har funnits sedan första
     migrationen utan att någonsin sättas. Det här är det som sätter dem. */
  async function koppla(txId, forslag) {
    setKopplar(txId); setErr(""); setInfo("");
    const falt = forslag.typ === "kvitto" ? "matched_receipt" : "matched_invoice";
    const { error } = await sb
      .from("studio_bank_tx")
      .update({ [falt]: forslag.id })
      .eq("id", txId)
      .select("id")
      .maybeSingle();
    if (error) setErr(`Kunde inte koppla: ${error.message}`);
    else { setInfo(`Kopplad till ${forslag.etikett}.`); await load(); }
    setKopplar(null);
  }

  async function frankoppla(t) {
    setKopplar(t.id); setErr(""); setInfo("");
    const { error } = await sb
      .from("studio_bank_tx")
      .update({ matched_receipt: null, matched_invoice: null })
      .eq("id", t.id)
      .select("id")
      .maybeSingle();
    if (error) setErr(`Kunde inte ta bort kopplingen: ${error.message}`);
    else await load();
    setKopplar(null);
  }

  /* Förslagen räknas om varje gång något av de tre underlagen ändras. */
  const avstamning = useMemo(
    () => matchaTransaktioner({ transaktioner: txs || [], kvitton, fakturor }),
    [txs, kvitton, fakturor]
  );
  const forslagFor = (id) => avstamning.rader.find((r) => r.tx.id === id);

  /* Hjältens siffra: in minus ut, senaste 30 dagarna, enbart SEK så valutor
     aldrig blandas i en summa. */
  const flow = useMemo(() => {
    const DAY = 86400000;
    const since = Date.now() - 30 * DAY;
    const prevSince = Date.now() - 60 * DAY;
    let inn = 0, ut = 0, prevNet = 0;
    const daily = new Array(30).fill(0);
    for (const t of txs || []) {
      if ((t.currency || "SEK").toUpperCase() !== "SEK") continue;
      const ts = new Date(t.tx_date).getTime();
      const a = Number(t.amount) || 0;
      if (ts >= since) {
        daily[Math.min(29, Math.max(0, Math.floor((ts - since) / DAY)))] += a;
        if (a >= 0) inn += a; else ut += -a;
      } else if (ts >= prevSince) {
        prevNet += a;
      }
    }
    /* Kumulativt netto dag för dag — kurvan Maybe ritar under sin siffra. */
    const series = []; let acc = 0;
    for (const v of daily) { acc += v; series.push(acc); }
    return { inn, ut, net: inn - ut, prevNet, series };
  }, [txs]);

  const truncated = (txs || []).length > LIMIT;
  const rows = (txs || []).slice(0, LIMIT);

  return (
    <div className="mx-auto flex w-full max-w-[820px] flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[21px] font-medium tracking-[-0.015em]">{S.title}</h1>
          <p className="mt-1 text-[13px] text-ink-2">
            {txs === null ? S.loading : rows.length === 0 ? S.none : S.count(num(rows.length))}
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          <input ref={fileRef} type="file" accept=".csv,.txt" hidden onChange={importCsv} />
          <input ref={pdfRef} type="file" accept="application/pdf" hidden onChange={importPdf} />
          <button onClick={() => pdfRef.current?.click()} disabled={busy}
            className="rounded-[var(--radius-ctl)] bg-brand px-4 py-2.5 text-[14px] font-semibold text-brand-ink disabled:opacity-40">
            {busy ? S.reading : S.btnPdf}
          </button>
          <button onClick={() => fileRef.current?.click()} disabled={busy}
            className="rounded-[var(--radius-ctl)] border border-border-firm px-3.5 py-2.5 text-[14px] font-medium disabled:opacity-40">
            {S.btnCsv}
          </button>
        </div>
      </div>

      {err && (
        <p role="alert" className="rounded-[var(--radius-card)] border border-crit/35 bg-crit-bg px-4 py-3 text-[13px] leading-relaxed text-ink-2">{err}</p>
      )}
      {info && (
        <p role="status" className="rounded-[var(--radius-card)] border border-good/35 bg-good-bg px-4 py-3 text-[13px] leading-relaxed text-ink-2">{info}</p>
      )}

      {/* EN hjälte, vald av läget — som på Hem. Hål i underlaget äger skärmen;
          annars flödet. Inga transaktioner: ingen låtsassiffra alls. */}
      {rows.length > 0 && (avstamning.beloppUtanUnderlag > 0 ? (
        <HemHero
          label={S.gapLabel}
          value={avstamning.beloppUtanUnderlag}
          tone="crit"
          chip={S.gapChip(avstamning.antalUtanForslag)}
          chipTone="warn"
          caption={S.gapCaption}
        />
      ) : (
        <HemHero
          label={S.flowLabel}
          value={Math.abs(flow.net)}
          tone={flow.net >= 0 ? "good" : "ink"}
          chip={avstamning.antalOkopplade === 0 ? S.allMatched : S.toMatch(avstamning.antalOkopplade)}
          chipTone={avstamning.antalOkopplade === 0 ? "good" : "warn"}
          caption={S.flowCaption(money(flow.inn, { decimals: 0 }).text, money(flow.ut, { decimals: 0 }).text, flow.net < 0)}
          spark={flow.series}
          delta={{ now: flow.net, prev: flow.prevNet, label: S.vsPrev }}
        />
      ))}

      <Suspense fallback={null}><BankKoppling onSynced={load} /></Suspense>

      {preview && <PdfPreview p={preview} S={S} busy={busy} onConfirm={confirmPreview} onCancel={() => setPreview(null)} />}

      {rows.length === 0 && txs !== null && (
        <section className="rounded-[var(--radius-card)] border border-border bg-surface p-4 sm:p-5">
          <div className="py-8 text-center">
            <p className="text-[14px] text-ink-2">{S.emptyTitle}</p>
            <p className="mx-auto mt-1.5 max-w-[46ch] text-[13px] leading-relaxed text-ink-3">{S.emptyBody}</p>
          </div>
        </section>
      )}

      {avstamning.antalOkopplade > 0 && (
        <section className="rounded-[var(--radius-card)] border border-border bg-surface p-4 sm:p-5">
          <h2 className="text-[15.5px] font-medium tracking-[-0.01em]">{S.avstH}</h2>
          <p className="mt-1 text-[12.5px] leading-relaxed text-ink-3">{S.avstP}</p>
          <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <Ruta etikett={S.rOkopplade} varde={avstamning.antalOkopplade} />
            <Ruta etikett={S.rSakra} varde={avstamning.antalSakra} />
            <Ruta
              etikett={S.rSaknar}
              varde={avstamning.antalUtanForslag}
              not={avstamning.beloppUtanUnderlag > 0
                ? S.utanKvitto(money(avstamning.beloppUtanUnderlag, { decimals: 0 }).text)
                : null}
              attn={avstamning.antalUtanForslag > 0}
            />
          </div>
        </section>
      )}

      {rows.length > 0 && (
        <section className="rounded-[var(--radius-card)] border border-border bg-surface p-4 sm:p-5">
          <div className="flex flex-col">
            {rows.map((t) => {
              const inbound = Number(t.amount) >= 0;
              const m = money(t.amount, { decimals: 2, currency: t.currency || "SEK" });
              return (
                <div key={t.id} className="grid grid-cols-[1fr_auto] items-start gap-3 border-b border-border py-3 last:border-b-0">
                  <span className="min-w-0">
                    <span className="block truncate text-[14px] text-ink">{t.description || "—"}</span>
                    <span className="mt-0.5 block font-mono text-[11.5px] text-ink-3">
                      {dateISO(t.tx_date)}{t.bank ? ` · ${t.bank}` : ""}
                    </span>
                    {(t.matched_receipt || t.matched_invoice) && (
                      <span className="mt-1 flex flex-wrap items-center gap-2">
                        <span className="inline-block rounded bg-good-bg px-2 py-0.5 font-mono text-[10.5px] font-medium text-good">
                          {t.matched_receipt ? S.matchedKvitto : S.matchedFaktura}
                        </span>
                        <button type="button" onClick={() => frankoppla(t)} disabled={kopplar === t.id}
                          className="text-[11.5px] text-ink-3 underline underline-offset-2 hover:text-ink disabled:opacity-60">
                          {S.unlink}
                        </button>
                      </span>
                    )}

                    {Number(t.amount) < 0 && (isForwarder(t.description) || String(t.category || "").startsWith("frakt:")) && (
                      <FraktChecklist tx={t} sb={sb} onSaved={load} />
                    )}

                    {!t.matched_receipt && !t.matched_invoice && (() => {
                      const rad = forslagFor(t.id);
                      if (!rad) return null;
                      if (!rad.forslag.length) {
                        return (
                          <span className="mt-1.5 block text-[11.5px] leading-relaxed text-crit">
                            {S.saknarRow(rad.varfor)}
                          </span>
                        );
                      }
                      return (
                        <span className="mt-2 flex flex-col gap-1.5">
                          {rad.forslag.map((fs) => (
                            <span key={fs.typ + fs.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                              <button
                                type="button"
                                onClick={() => koppla(t.id, fs)}
                                disabled={kopplar === t.id}
                                className="rounded-[var(--radius-ctl)] border border-border-firm px-2.5 py-1 text-[12px] font-medium hover:bg-raised disabled:opacity-60"
                              >
                                {kopplar === t.id ? S.kopplar : S.koppla}
                              </button>
                              <span className="min-w-0 text-[12.5px] text-ink-2">{fs.etikett}</span>
                              <span className={`font-mono text-[10.5px] ${fs.sakerhet === "säker" ? "text-good" : "text-ink-3"}`}>
                                {fs.sakerhet} · {fs.skal.join(", ")}
                              </span>
                            </span>
                          ))}
                        </span>
                      );
                    })()}
                  </span>
                  <span className={`tnum shrink-0 font-mono text-[14px] font-medium ${inbound ? "text-good" : "text-ink"}`}
                        lang="sv-SE" aria-label={m.spoken}>
                    {inbound ? "+" : ""}{m.text}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {truncated && (
        <p className="rounded-[var(--radius-card)] border border-warn/40 bg-warn-bg px-4 py-3 text-[13px] leading-relaxed text-ink-2">
          {S.truncated(num(LIMIT))}
        </p>
      )}

      <p className="px-1 pb-2 text-[12px] leading-relaxed text-ink-3">{S.footer}</p>
    </div>
  );
}

/* Same date + amount + currency + first 40 chars of text = the same bank event.
   Re-importing an overlapping statement must not double the ledger. */
const txKey = (r) => [r.tx_date, Number(r.amount).toFixed(2), (r.currency || "SEK").toUpperCase(),
  String(r.description || "").toLowerCase().replace(/\s+/g, " ").slice(0, 40)].join("|");

async function withoutDuplicates(sb, ownerId, rows) {
  if (!rows.length) return { fresh: [], dupes: 0 };
  const dates = rows.map((r) => r.tx_date).sort();
  const { data } = await sb.from("studio_bank_tx")
    .select("tx_date, amount, currency, description")
    .eq("user_id", ownerId).gte("tx_date", dates[0]).lte("tx_date", dates[dates.length - 1]);
  const seen = new Set((data || []).map(txKey));
  const fresh = [];
  for (const r of rows) {
    const k = txKey(r);
    if (seen.has(k)) continue;
    seen.add(k);          // also collapses duplicates inside the same file
    fresh.push(r);
  }
  return { fresh, dupes: rows.length - fresh.length };
}

function PdfPreview({ p, S, busy, onConfirm, onCancel }) {
  const ut = p.rows.filter((r) => r.amount < 0);
  const inn = p.rows.filter((r) => r.amount >= 0);
  const proofBad = p.proof?.checked && !p.proof.ok;
  return (
    <section className={`rounded-[var(--radius-card)] border p-4 sm:p-5 ${proofBad ? "border-crit/35 bg-crit-bg" : "border-border bg-surface"}`}>
      <h2 className="text-[15.5px] font-medium tracking-[-0.01em]">{S.pdfH}</h2>
      <p className="mt-1 text-[12.5px] leading-relaxed text-ink-2">
        {p.bank || S.bankFallback}{p.period?.from ? ` · ${p.period.from} – ${p.period.to}` : ""} · {S.rowsMeta(p.rows.length, inn.length, ut.length)} {p.already_archived ? S.pdfAlready : S.pdfArchived}
      </p>
      {p.proof?.checked ? (
        <ul className="mt-2 text-[12.5px] leading-relaxed">
          {p.proof.results.map((x) => (
            <li key={x.currency} className={x.ok ? "text-good" : x.ok === false ? "text-crit" : "text-ink-3"}>
              {x.currency}: {x.ok ? S.proofOk : x.ok === false ? S.proofBad(x.diff, x.currency) : S.proofUnknown}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-[12.5px] text-ink-3">{S.pdfNoBalance}</p>
      )}
      {p.warnings?.length > 0 && (
        <ul className="mt-2 list-disc pl-5 text-[12px] leading-relaxed text-ink-2">
          {p.warnings.map((w, i) => <li key={i}>{w}</li>)}
        </ul>
      )}
      <div className="mt-3 max-h-[260px] overflow-y-auto rounded-[var(--radius-ctl)] border border-border">
        {p.rows.slice(0, 200).map((r, i) => (
          <div key={i} className="grid grid-cols-[1fr_auto] gap-2 border-b border-border px-3 py-2 text-[12.5px] last:border-b-0">
            <span className="min-w-0 truncate">{r.tx_date} · {r.description}</span>
            <span className="tnum font-mono">{r.amount.toFixed(2)} {r.currency}</span>
          </div>
        ))}
      </div>
      <div className="mt-3 flex gap-2">
        <button onClick={onConfirm} disabled={busy}
          className="rounded-[var(--radius-ctl)] bg-brand px-4 py-2.5 text-[14px] font-semibold text-brand-ink disabled:opacity-40">
          {busy ? S.importing : proofBad ? S.importAnyway(p.rows.length) : S.importN(p.rows.length)}
        </button>
        <button onClick={onCancel} disabled={busy}
          className="rounded-[var(--radius-ctl)] border border-border-firm px-3.5 py-2.5 text-[14px] font-medium">
          {S.cancel}
        </button>
      </div>
    </section>
  );
}

/* Naive CSV parser supporting common Swedish bank exports. */
function Ruta({ etikett, varde, not, attn }) {
  return (
    <div className={`flex flex-col gap-1 rounded-[var(--radius-card)] border p-3.5 ${attn ? "border-crit/35 bg-crit-bg" : "border-border bg-raised"}`}>
      <span className="micro-label">{etikett}</span>
      <span className="tnum text-[22px] font-medium leading-none">{varde}</span>
      {not && <span className="text-[11.5px] leading-relaxed text-ink-2">{not}</span>}
    </div>
  );
}

function parseCsv(text) {
  const lines = text.split(/\r?\n/).filter(Boolean);
  if (lines.length === 0) return [];
  // Detect separator
  const sep = lines[0].split(";").length > lines[0].split(",").length ? ";" : ",";
  const headers = lines[0].split(sep).map((h) => h.trim().replace(/^"|"$/g, "").toLowerCase());
  return lines.slice(1).map((l) => {
    const cols = splitCsvLine(l, sep);
    const obj = {};
    headers.forEach((h, i) => { obj[h] = (cols[i] || "").replace(/^"|"$/g, "").trim(); });
    return obj;
  });
}
function splitCsvLine(line, sep) {
  const out = []; let cur = ""; let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') inQ = !inQ;
    else if (c === sep && !inQ) { out.push(cur); cur = ""; }
    else cur += c;
  }
  out.push(cur);
  return out;
}
function normalizeRow(r) {
  /* Revolut: "Completed Date"/"Started Date" (personal), "Date completed (UTC)"/
     "Date started (UTC)" (Business), plus Fee, Currency and State columns. The old
     key list matched none of Revolut's date headers, so every Revolut row was
     silently dropped. Completed date first: that is when the money moved. */
  const dateKeys = ["bokföringsdag", "bokforingsdag", "datum", "transaktionsdatum", "valutadag",
    "completed date", "date completed (utc)", "date completed", "started date", "date started (utc)", "date started", "date"];
  const descKeys = ["text", "beskrivning", "meddelande", "specifikation", "narrative", "description", "reference"];
  const amtKeys = ["belopp", "amount", "summa", "total amount"];
  const state = String(r.state || "").toUpperCase();
  if (state && !["COMPLETED", "SLUTFÖRD"].includes(state)) return null;   // reverted, declined, pending
  const date = parseDate(firstKey(r, dateKeys));
  const desc = firstKey(r, descKeys) || "";
  let amount = parseNumber(firstKey(r, amtKeys));
  if (!date || amount == null) return null;
  const fee = parseNumber(r.fee || r["fee amount"]) || 0;
  const currency = String(r.currency || r["payment currency"] || "SEK").toUpperCase().slice(0, 3);
  /* Revolut reports the fee as a positive number beside the amount; the balance
     moved by amount − fee. */
  if (fee) amount = Math.round((amount - Math.abs(fee)) * 100) / 100;
  return { tx_date: date, description: fee ? `${desc} · avgift ${fee} ${currency}` : desc, amount, currency };
}
function firstKey(obj, keys) { for (const k of keys) if (obj[k] != null && obj[k] !== "") return obj[k]; return ""; }
function parseDate(s) {
  const m = String(s).match(/(\d{4})[-/.](\d{2})[-/.](\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}
function parseNumber(s) {
  if (s == null || s === "") return null;
  let t = String(s).replace(/[\s\u00a0\u202f]/g, "");
  /* "1,234.56" (Revolut, English) vs "1.234,56" / "1234,56" (Swedish banks). */
  if (t.includes(",") && t.includes(".")) t = t.lastIndexOf(",") > t.lastIndexOf(".")
    ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, "");
  else t = t.replace(",", ".");
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}


/* Pengar talar båda språken. Samma mönster som Hem: en ordbok per vy,
   logiken rör den aldrig. Dynamiska fel från import/synk är kvar på svenska. */
const STR = {
  sv: {
    title: "Pengar",
    loading: "Laddar…",
    none: "Inga transaktioner ännu",
    count: (n) => `${n} transaktioner`,
    btnPdf: "Kontoutdrag (PDF)", btnCsv: "CSV", reading: "Läser…",
    gapLabel: "Utan underlag i år",
    gapChip: (n) => `${n} transaktioner`,
    gapCaption: "Betalningar utan kvitto eller faktura bakom sig. Bokföringslagen vill ha en verifikation för varje rad — koppla dem nedan.",
    flowLabel: "In minus ut · senaste 30 dagarna",
    flowCaption: (i, u, neg) => `${i} in · ${u} ut.${neg ? " Mer ut än in den här månaden." : ""} Bara SEK-rader räknas här.`,
    vsPrev: "mot förra 30 dagarna",
    allMatched: "Allt har underlag",
    toMatch: (n) => `${n} att koppla`,
    avstH: "Avstämning",
    avstP: "Bokföringslagen vill ha en verifikation bakom varje affärshändelse. Kontoutdraget är listan över vad som faktiskt hänt — det som saknar underlag är ett hål.",
    rOkopplade: "Okopplade", rSakra: "Säkra förslag", rSaknar: "Saknar underlag",
    utanKvitto: (x) => `${x} utan kvitto`,
    emptyTitle: "Inga transaktioner ännu.",
    emptyBody: "Koppla Revolut eller Nordea ovan, eller lägg in kontoutdraget som PDF (Revolut: Konto → Kontoutdrag → PDF) eller CSV.",
    matchedKvitto: "matchad mot kvitto", matchedFaktura: "matchad mot faktura",
    unlink: "ta bort kopplingen",
    saknarRow: (why) => `Saknar underlag — ${why}.`,
    koppla: "Koppla", kopplar: "Kopplar…",
    truncated: (n) => `Visar de ${n} senaste transaktionerna. Du har fler.`,
    footer: "Förslagen bygger på belopp först, sedan datum och namn — ett förslag utan matchande belopp visas aldrig, hur väl resten än stämmer. Appen kopplar aldrig något åt dig: en felaktig koppling är svårare att upptäcka än ingen.",
    pdfH: "Granska innan import", bankFallback: "Banken",
    rowsMeta: (n, i, u) => `${n} rader (${i} in, ${u} ut).`,
    pdfAlready: "Utdraget fanns redan i arkivet.", pdfArchived: "Utdraget är arkiverat i Dokument.",
    proofOk: "ingående saldo + rader = utgående saldo ✓",
    proofBad: (d, c) => `stämmer inte — skillnad ${d} ${c}. En rad saknas eller är felläst.`,
    proofUnknown: "saldo kunde inte läsas",
    pdfNoBalance: "Utdraget visade inga saldon, så vi kunde inte kontrollera att alla rader kom med.",
    importing: "Importerar…", importAnyway: (n) => `Importera ändå (${n})`, importN: (n) => `Importera ${n}`,
    cancel: "Avbryt",
  },
  en: {
    title: "Money",
    loading: "Loading…",
    none: "No transactions yet",
    count: (n) => `${n} transactions`,
    btnPdf: "Bank statement (PDF)", btnCsv: "CSV", reading: "Reading…",
    gapLabel: "Missing documentation this year",
    gapChip: (n) => `${n} transactions`,
    gapCaption: "Payments with no receipt or invoice behind them. Swedish bookkeeping law wants a verification for every line — match them below.",
    flowLabel: "In minus out · last 30 days",
    flowCaption: (i, u, neg) => `${i} in · ${u} out.${neg ? " More out than in this month." : ""} Only SEK rows are counted here.`,
    vsPrev: "vs previous 30 days",
    allMatched: "Everything documented",
    toMatch: (n) => `${n} to match`,
    avstH: "Reconciliation",
    avstP: "Bookkeeping law wants a verification behind every business event. The bank statement is the list of what actually happened — whatever lacks documentation is a hole.",
    rOkopplade: "Unmatched", rSakra: "Confident suggestions", rSaknar: "No documentation",
    utanKvitto: (x) => `${x} without a receipt`,
    emptyTitle: "No transactions yet.",
    emptyBody: "Connect Revolut or Nordea above, or add a bank statement as PDF (Revolut: Account → Statement → PDF) or CSV.",
    matchedKvitto: "matched to receipt", matchedFaktura: "matched to invoice",
    unlink: "remove the match",
    saknarRow: (why) => `No documentation — ${why}.`,
    koppla: "Match", kopplar: "Matching…",
    truncated: (n) => `Showing the ${n} most recent transactions. You have more.`,
    footer: "Suggestions go by amount first, then date and name — a suggestion without a matching amount is never shown, however well the rest fits. The app never matches anything for you: a wrong match is harder to spot than none.",
    pdfH: "Review before import", bankFallback: "The bank",
    rowsMeta: (n, i, u) => `${n} rows (${i} in, ${u} out).`,
    pdfAlready: "This statement was already in the archive.", pdfArchived: "The statement is archived under Documents.",
    proofOk: "opening balance + rows = closing balance ✓",
    proofBad: (d, c) => `does not add up — difference ${d} ${c}. A row is missing or misread.`,
    proofUnknown: "balance could not be read",
    pdfNoBalance: "The statement showed no balances, so we could not verify that every row came through.",
    importing: "Importing…", importAnyway: (n) => `Import anyway (${n})`, importN: (n) => `Import ${n}`,
    cancel: "Cancel",
  },
};
