// Spots personal data in searches, and strips tracking parameters from links.

const luhn = digits => [...digits].reverse().reduce((sum, d, i) => {
  const n = Number(d) * (i % 2 ? 2 : 1);
  return sum + (n > 9 ? n - 9 : n);
}, 0) % 10 === 0;

const validIban = value => {
  const compact = value.replace(/ /g, '').toUpperCase();
  if (compact.length < 15 || compact.length > 34) return false;
  const numeric = [...compact.slice(4) + compact.slice(0, 4)].map(c => parseInt(c, 36)).join('');
  return BigInt(numeric) % 97n === 1n;
};

// Kept narrow on purpose so ISBNs, DOIs, arXiv ids and standard numbers still work.
// Names, addresses and most national ID numbers get through.
const DETECTORS = [
  ['an email address', q => /[^\s@]+@[^\s@]+\.[a-z]{2,}/i.test(q)],
  ['a payment card number', q => (q.match(/(?<![\d.\/])\d(?:[ -]?\d){12,18}(?![\d.\/])/g) ?? []).some(match => {
    const digits = match.replace(/\D/g, '');
    return /^[2-6]/.test(digits) && luhn(digits);
  })],
  ['a social security number', q => /(?<![\w-])\d{3}-\d{2}-\d{4}(?![\w-])/.test(q)],
  ['a phone number', q => /(?<![\w+])\+\d(?:[ .()-]{0,2}\d){7,14}(?!\d)/.test(q) ||
    /(?<![\w.\/-])(?:\(\d{3}\) ?|\d{3}[ .-])\d{3}[ .-]\d{4}(?![\w-])/.test(q)],
  ['a bank account number', q => (q.match(/\b[a-z]{2}\d{2}(?: ?[a-z0-9]{4}){2,7}(?: ?[a-z0-9]{1,3})?\b/gi) ?? []).some(validIban)],
];

export const detectPersonalData = query => {
  const text = query.normalize('NFKC');
  return DETECTORS.filter(([, found]) => found(text)).map(([label]) => label);
};

const TRACKING = /^(utm_[a-z_]+|fbclid|gclid|dclid|gbraid|wbraid|msclkid|yclid|twclid|ttclid|igshid|mc_cid|mc_eid|mkt_tok|_ga|_gl|_hsenc|_hsmi|vero_id|oly_anon_id|oly_enc_id|srsltid)$/i;

// edits the raw string, so the parameters we keep aren't re-encoded
export function stripTracking(url) {
  const out = new URL(url);
  const kept = out.search.slice(1).split('&').filter(pair => pair && !TRACKING.test(pair.split('=')[0]));
  out.search = kept.join('&');
  return out;
}
