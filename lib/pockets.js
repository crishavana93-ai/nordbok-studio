/* lib/pockets.js — affärsfickor.
 *
 * Banksyncen hämtar ALLA fickor (privat + Pro). Bokföringen angår bara
 * företagets: utan den här gränsen kräver appen kvitton på matkassar och
 * Ida-swishar, och "saknar underlag" blir 769 rader brus i stället för en
 * handfull verkliga hål. settings.business_account_uids pekar ut företags-
 * fickorna; tom lista = ingen gräns (bakåtkompatibelt). Rader utan
 * account_uid kommer från CSV/PDF-import av företagets kontoutdrag och
 * räknas alltid som företag. */

export function businessUids(settings) {
  const v = settings?.business_account_uids;
  return Array.isArray(v) ? v : [];
}

export function filterBusiness(txs, settings) {
  const biz = businessUids(settings);
  if (!biz.length) return txs || [];
  return (txs || []).filter((t) => !t?.account_uid || biz.includes(t.account_uid));
}
