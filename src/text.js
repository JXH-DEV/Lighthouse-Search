const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };

export const decodeEntities = value =>
  value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body) => {
    if (body[0] !== '#') return NAMED[body.toLowerCase()] ?? whole;
    const code = body[1].toLowerCase() === 'x' ? parseInt(body.slice(2), 16) : Number(body.slice(1));
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });

// Strip tags before and after decoding, because feeds often entity-encode their HTML.
// This is for readability. The UI uses textContent, so XSS isn't the worry here.
export function plainText(value, max = 300) {
  const strip = s => s.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/?(p|br|div|li|ul|ol|h\d)\b[^>]*>/gi, ' ')
    .replace(/<\/?[a-z][^>]*>/gi, '');
  // cap the input so weird markup can't stall the regexes
  const out = strip(decodeEntities(strip(String(value ?? '').slice(0, 8000)))).replace(/\s+/g, ' ').trim();
  return out.length <= max ? out : `${out.slice(0, max).replace(/\s+\S*$/, '')}…`;
}

// NFKD already folds hamza and madda forms of alef, yeh and waw, and drops vowel marks
// (tatweel is removed, alef wasla, alef maqsura and teh marbuta become alef, yeh and heh)
const foldArabic = value => value.replace(/ـ/g, '').replace(/ٱ/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');

// drops the leading definite article (al-), so the same word matches with or without it
const bareArabic = word => (word.length > 4 && word.startsWith('ال') ? word.slice(2) : word);

// lowercased, without accents or Arabic vowel marks
export const words = value =>
  foldArabic(String(value).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()).match(/[\p{L}\p{N}]+/gu)?.map(bareArabic) ?? [];

// Whole words only, so blocking "sex" doesn't block "Essex". A trailing * in a term
// also matches longer words, so "sex*" covers "sexual".
export function termMatcher(terms) {
  const patterns = terms.map(term => {
    const prefix = term.trim().endsWith('*');
    const list = words(term);
    return list.length ? { text: list.join(' '), prefix } : null;
  }).filter(Boolean);
  return value => {
    const haystack = ` ${words(value).join(' ')} `;
    return patterns.some(p => haystack.includes(p.prefix ? ` ${p.text}` : ` ${p.text} `));
  };
}

export const hostMatches = (host, domains) => domains.some(d => host === d || host.endsWith(`.${d}`));
