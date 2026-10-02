/* lib/bank-sync.js — pull booked transactions for one connection into
   studio_bank_tx. Idempotent on (user, account, external_id). */
import "server-only";
import { eb, toBankRow } from "@/lib/enablebanking";

export async function syncConnection(sb, conn, userId) {
  if (!conn.session_id) return 0;
  /* First sync: the whole year. Later: a 10-day overlap, since a bank can
     book a line a few days after it was pending. */
  const from = conn.last_sync_at
    ? new Date(new Date(conn.last_sync_at).getTime() - 10 * 86400000)
    : new Date(`${new Date().getUTCFullYear()}-01-01T00:00:00Z`);
  const dateFrom = from.toISOString().slice(0, 10);
  const bank = `${conn.aspsp_name}${conn.psu_type === "business" ? " Business" : ""}`.slice(0, 32);

  let inserted = 0;
  for (const acc of conn.accounts || []) {
    const txs = await eb.transactions(acc.uid, dateFrom);
    const rows = txs.map((t) => toBankRow(t, acc.uid)).filter(Boolean)
      .map((r) => ({ ...r, user_id: userId, bank: acc.name ? `${bank} · ${acc.name}`.slice(0, 32) : bank }));
    if (!rows.length) continue;
    /* upsert on the partial unique index: rows without external_id fall back
       to a plain insert guarded by the date/amount/text key. */
    const withId = rows.filter((r) => r.external_id);
    const noId = rows.filter((r) => !r.external_id);
    if (withId.length) {
      const { data, error } = await sb.from("studio_bank_tx")
        .upsert(withId, { onConflict: "user_id,account_uid,external_id", ignoreDuplicates: true })
        .select("id");
      if (error) throw error;
      inserted += data?.length || 0;
    }
    for (const r of noId) {
      const { data: dup } = await sb.from("studio_bank_tx").select("id")
        .eq("user_id", userId).eq("tx_date", r.tx_date).eq("amount", r.amount).eq("currency", r.currency)
        .ilike("description", `${r.description.slice(0, 40)}%`).limit(1);
      if (dup?.length) continue;
      const { error } = await sb.from("studio_bank_tx").insert(r);
      if (!error) inserted++;
    }
  }
  await sb.from("studio_bank_connections")
    .update({ last_sync_at: new Date().toISOString(), last_error: null }).eq("id", conn.id);
  return inserted;
}
