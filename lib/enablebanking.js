/* lib/enablebanking.js — the open-banking client.
 *
 * Enable Banking is the aggregator: we are not a licensed TPP, they are. The
 * app signs a short-lived JWT with its own RSA key (ENABLE_BANKING_APP_ID,
 * ENABLE_BANKING_PRIVATE_KEY) and every call carries it. The user approves the
 * connection in Revolut; we hold a session id and read transactions.
 *
 * Nothing here writes to a bank. AIS only.
 */

import "server-only";
import { createSign } from "node:crypto";

const BASE = "https://api.enablebanking.com";

function b64url(buf) {
  return Buffer.from(buf).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

export function configured() {
  return !!(process.env.ENABLE_BANKING_APP_ID && process.env.ENABLE_BANKING_PRIVATE_KEY);
}

function jwt() {
  const kid = process.env.ENABLE_BANKING_APP_ID;
  /* Vercel stores the PEM with literal "\n"; restore the newlines. */
  const key = String(process.env.ENABLE_BANKING_PRIVATE_KEY || "").replace(/\\n/g, "\n");
  if (!kid || !key) throw new Error("Enable Banking är inte konfigurerat (ENABLE_BANKING_APP_ID / ENABLE_BANKING_PRIVATE_KEY).");
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ typ: "JWT", alg: "RS256", kid }));
  const payload = b64url(JSON.stringify({ iss: "enablebanking.com", aud: "api.enablebanking.com", iat: now, exp: now + 3600 }));
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${payload}`);
  return `${header}.${payload}.${b64url(signer.sign(key))}`;
}

async function call(path, { method = "GET", body, headers = {} } = {}) {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: { Authorization: `Bearer ${jwt()}`, "Content-Type": "application/json", ...headers },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  const text = await r.text();
  let j = null;
  try { j = JSON.parse(text); } catch { /* keep text */ }
  if (!r.ok) {
    const msg = j?.message || j?.error || text.slice(0, 300);
    const e = new Error(`Enable Banking ${r.status}: ${msg}`);
    e.status = r.status;
    throw e;
  }
  return j;
}

export const eb = {
  application: () => call("/application"),
  aspsps: (country) => call(`/aspsps?country=${encodeURIComponent(country)}`),

  /** Start the consent flow. Returns { url, authorization_id }. */
  startAuth: ({ aspspName, country, state, redirectUrl, psuType = "personal", validDays = 180 }) =>
    call("/auth", {
      method: "POST",
      body: {
        access: { valid_until: new Date(Date.now() + validDays * 86400000).toISOString() },
        aspsp: { name: aspspName, country },
        state,
        redirect_url: redirectUrl,
        psu_type: psuType,
        language: "sv",
      },
    }),

  /** Exchange the code from the redirect for a session. */
  createSession: (code) => call("/sessions", { method: "POST", body: { code } }),

  /** All booked transactions since dateFrom, following pagination. */
  async transactions(accountUid, dateFrom) {
    const out = [];
    let key = null;
    for (let i = 0; i < 50; i++) {
      const q = new URLSearchParams({ date_from: dateFrom, transaction_status: "BOOK" });
      if (key) q.set("continuation_key", key);
      const j = await call(`/accounts/${accountUid}/transactions?${q}`);
      out.push(...(j.transactions || []));
      key = j.continuation_key;
      if (!key) break;
    }
    return out;
  },
};

/** Enable Banking transaction → studio_bank_tx row (minus user_id). */
export function toBankRow(t, accountUid) {
  const amt = Number(t.transaction_amount?.amount);
  if (!Number.isFinite(amt)) return null;
  const signed = t.credit_debit_indicator === "DBIT" || t.credit_debit_indicator === "DBCT" ? -Math.abs(amt) : Math.abs(amt);
  const date = t.booking_date || t.value_date || t.transaction_date;
  if (!date) return null;
  const who = signed < 0 ? t.creditor?.name : t.debtor?.name;
  const info = (t.remittance_information || []).filter(Boolean).join(" ");
  const description = [who, info].filter(Boolean).join(" · ").slice(0, 500) || "(ingen text)";
  return {
    tx_date: date,
    description,
    amount: Math.round(signed * 100) / 100,
    currency: String(t.transaction_amount?.currency || "SEK").toUpperCase(),
    external_id: t.entry_reference || t.transaction_id || null,
    account_uid: accountUid,
  };
}
