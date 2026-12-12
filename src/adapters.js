// Each source type returns [{ title, url, snippet }]. Filtering happens in engine.js.
import { WEB_CHUNK } from './policy.js';
import { decodeEntities, hostMatches, plainText, words } from './text.js';

const MAX_BYTES = 3_000_000;
const MAX_ITEMS = 50;
const MAX_BLOCK = 100_000;
const USER_AGENT = 'LighthouseSearch/1.0 (+self-hosted metasearch)';

export class SourceError extends Error {}

async function readCapped(response) {
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > MAX_BYTES) throw new SourceError('response too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

// redirects are followed by hand, otherwise a source could point us at an internal host.
// passing a form makes it a POST (keeps search words out of most access logs)
export async function fetchText(url, { signal, headers = {}, domains = [], contact, fetchImpl = fetch, form }) {
  let target = new URL(url);
  const origin = target.origin;
  const host = target.hostname;
  for (let hop = 0; hop < 4; hop++) {
    const response = await fetchImpl(target, {
      signal,
      redirect: 'manual',
      ...(form !== undefined && { method: 'POST', body: String(form) }),
      headers: {
        ...(form !== undefined && { 'content-type': 'application/x-www-form-urlencoded' }),
        // Wikimedia asks for contact details
        'user-agent': contact ? `${USER_AGENT} (${contact})` : USER_AGENT,
        accept: 'application/json, application/xml;q=0.9, */*;q=0.8',
        // never send credentials to another origin
        ...(target.origin === origin ? headers : {}),
      },
    });
    if (response.status >= 300 && response.status < 400 && response.headers.has('location')) {
      await response.body?.cancel();
      target = new URL(response.headers.get('location'), target);
      if (!/^https?:$/.test(target.protocol) || !(target.hostname === host || hostMatches(target.hostname, domains))) {
        throw new SourceError('redirected to a host that is not allowed');
      }
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new SourceError(response.status === 429 ? 'rate limited by source' : `source returned HTTP ${response.status}`);
    }
    return readCapped(response);
  }
  throw new SourceError('too many redirects');
}

async function fetchJson(url, options) {
  const body = await fetchText(url, options);
  try {
    return JSON.parse(body);
  } catch {
    throw new SourceError('source did not return JSON');
  }
}

// post sources send the query string as the body
function templatedRequest(source, query, limit) {
  const requestUrl = source.url.replaceAll('{query}', encodeURIComponent(query)).replaceAll('{limit}', String(limit));
  if (source.method !== 'post') return { requestUrl, target: requestUrl };
  const target = new URL(requestUrl);
  const form = target.search.slice(1);
  target.search = '';
  return { requestUrl: target.href, target, form };
}

const pick = (object, path) =>
  path.split('.').reduce((node, key) => (node == null || !Object.hasOwn(node, key) ? undefined : node[key]), object);

// Crossref and friends wrap single values in a list
const pickValue = (object, path) => {
  const value = pick(object, path);
  return Array.isArray(value) ? value[0] : value;
};

// spec is a dot path (bibjson.title) or a template (https://example.org/{source}/{id})
function field(item, spec, encode = v => v) {
  if (!spec) return '';
  if (!spec.includes('{')) return String(pickValue(item, spec) ?? '');
  let missing = false;
  const out = spec.replace(/\{([^}]+)\}/g, (_, path) => {
    const value = pickValue(item, path);
    if (value == null || value === '') missing = true;
    return encode(String(value ?? ''));
  });
  return missing ? '' : out;
}

const resolveUrl = (value, base) => (value && URL.canParse(value, base) ? new URL(value, base).href : '');

// split() plus a size cap stays fast on broken XML. A lazy open...close regex over the
// whole document goes quadratic when closing tags are missing.
const blocks = (xml, opening, closing) =>
  xml.split(opening).slice(1, MAX_ITEMS + 1).map(piece => {
    const end = piece.search(closing);
    return end < 0 ? '' : piece.slice(0, Math.min(end, MAX_BLOCK));
  }).filter(Boolean);

function unwrapCdata(xml) {
  const [head, ...rest] = xml.split('<![CDATA[');
  return head + rest.map(piece => {
    const end = piece.indexOf(']]>');
    if (end < 0) return '';
    return piece.slice(0, end).replace(/&/g, '&amp;').replace(/</g, '&lt;') + piece.slice(end + 3);
  }).join('');
}

// Node has no XML parser, and we only need a few RSS/Atom elements.
export function parseFeed(xml) {
  const element = (block, name) => {
    const open = block.match(new RegExp(`<${name}(?=[\\s>])[^<>]*>`, 'i'));
    if (!open) return '';
    const rest = block.slice(open.index + open[0].length);
    const end = rest.search(new RegExp(`</${name}>`, 'i'));
    return end < 0 ? '' : rest.slice(0, end);
  };
  return blocks(unwrapCdata(xml), /<(?:item|entry)(?=[\s>])/i, /<\/(?:item|entry)>/i).map(block => {
    const links = [...block.matchAll(/<link\b([^<>]*)>/gi)].map(m => ({
      href: m[1].match(/\bhref\s*=\s*["']([^"']*)["']/i)?.[1],
      rel: m[1].match(/\brel\s*=\s*["']([^"']*)["']/i)?.[1] ?? 'alternate',
    }));
    const href = links.find(l => l.href && l.rel === 'alternate')?.href ?? element(block, 'link');
    return {
      title: element(block, 'title'),
      url: decodeEntities(href.trim()),
      snippet: element(block, 'description') || element(block, 'summary') || element(block, 'content'),
    };
  });
}

export function parseMedlinePlus(xml) {
  return blocks(xml, /<document(?=\s)/, /<\/document>/).map(block => {
    const url = block.match(/^[^<>]*?\surl="([^"<>]*)"/)?.[1] ?? '';
    const content = name => block.split(`<content name="${name}">`)[1]?.split('</content>')[0] ?? '';
    return {
      title: decodeEntities(content('title')),
      url: decodeEntities(url),
      snippet: decodeEntities(content('FullSummary') || content('snippet')),
    };
  });
}

const STOPWORDS = new Set(['a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'how', 'in', 'is', 'it', 'of', 'on', 'or', 'the', 'to', 'what', 'with']);

export function queryTerms(query) {
  const all = words(query);
  const meaningful = all.filter(w => !STOPWORDS.has(w));
  return meaningful.length ? meaningful : all;
}

function searchLinks(links, query, limit) {
  const terms = queryTerms(query);
  return links.map(link => {
    const strong = words(`${link.title} ${link.keywords}`);
    const weak = words(link.description);
    let matched = 0;
    let score = 0;
    for (const term of terms) {
      // prefix match picks up plurals; short words must match exactly
      const hit = list => list.some(w => w === term || (term.length >= 4 && w.startsWith(term)));
      const points = hit(strong) ? 2 : hit(weak) ? 1 : 0;
      score += points;
      matched += points ? 1 : 0;
    }
    return { link, score, enough: matched >= Math.ceil(terms.length / 2) };
  })
    .filter(r => r.enough && r.score)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ link }) => ({ title: link.title, url: link.url, snippet: link.description }));
}

export function webProvider(env) {
  if (env.SEARXNG_URL) return 'searxng';
  if (env.BRAVE_API_KEY) return 'brave';
  return null;
}

// site: only narrows what we ask for. engine.js still checks every result's domain.
async function searchWeb(source, query, limit, options, env) {
  const provider = webProvider(env);
  if (!provider) throw new SourceError('web search provider is not configured');
  const chunks = [];
  // search engines limit query length
  for (let i = 0; i < source.domains.length; i += WEB_CHUNK) chunks.push(source.domains.slice(i, i + WEB_CHUNK));
  const settled = await Promise.allSettled(chunks.map(async domains => {
    const scoped = `${query} (${domains.map(d => `site:${d}`).join(' OR ')})`;
    if (provider === 'searxng') {
      const url = new URL('search', env.SEARXNG_URL.replace(/\/?$/, '/'));
      const form = new URLSearchParams({ q: scoped, format: 'json', safesearch: '2' });
      const data = await fetchJson(url, { ...options, headers: {}, domains: [], form });
      return (data.results ?? []).map(r => ({ title: r.title, url: r.url, snippet: r.content }));
    }
    const url = new URL('https://api.search.brave.com/res/v1/web/search');
    url.search = new URLSearchParams({ q: scoped, count: String(Math.min(limit * 2, 20)), safesearch: 'strict' });
    const data = await fetchJson(url, { ...options, domains: [], headers: { 'x-subscription-token': env.BRAVE_API_KEY } });
    return (data.web?.results ?? []).map(r => ({ title: r.title, url: r.url, snippet: r.description }));
  }));
  // one failing group of domains shouldn't hide what the others found
  const pages = settled.filter(r => r.status === 'fulfilled').map(r => r.value);
  if (!pages.length) throw settled[0].reason;
  // interleave, so the first group of domains doesn't take all the top spots
  const longest = Math.max(0, ...pages.map(p => p.length));
  return Array.from({ length: longest }, (_, i) => pages.map(p => p[i]).filter(Boolean)).flat();
}

export async function runAdapter(source, query, { limit, signal, env, fetchImpl }) {
  const headers = {};
  if (source.authEnv) {
    if (!env[source.authEnv]) throw new SourceError(`${source.authEnv} is not set on the server`);
    headers.authorization = env[source.authEnv];
  }
  const options = { signal, headers, domains: source.domains, contact: env.CONTACT, fetchImpl };

  switch (source.type) {
    case 'links':
      return searchLinks(source.links, query, limit);

    case 'mediawiki': {
      const form = new URLSearchParams({ action: 'query', list: 'search', format: 'json', srsearch: query, srlimit: limit });
      const data = await fetchJson(source.api, { ...options, form });
      if (!data.query?.search) throw new SourceError('unexpected response from wiki');
      return data.query.search.map(hit => ({
        title: hit.title,
        url: source.pageUrl.replace('{title}', encodeURIComponent(hit.title.replaceAll(' ', '_')).replace(/%2F/g, '/').replace(/%3A/g, ':')),
        snippet: hit.snippet,
      }));
    }

    case 'wordpress': {
      const url = new URL('wp-json/wp/v2/search', source.site.replace(/\/?$/, '/'));
      url.search = new URLSearchParams({ search: query, per_page: String(limit) });
      const data = await fetchJson(url, options);
      if (!Array.isArray(data)) throw new SourceError('unexpected response from WordPress site');
      return data.map(hit => ({ title: hit.title, url: hit.url, snippet: '' }));
    }

    case 'json': {
      const { requestUrl, target, form } = templatedRequest(source, query, limit);
      const data = await fetchJson(target, { ...options, form });
      let items = source.results ? pick(data, source.results) : data;
      // some APIs key results by id
      if (items && !Array.isArray(items) && typeof items === 'object') items = Object.values(items);
      if (!Array.isArray(items)) throw new SourceError(`no result list at "${source.results}"`);
      return items.map(item => {
        const link = source.fields.url;
        // a plain path is used as is, but a template encodes each value
        const url = field(item, link, v => encodeURIComponent(v).replace(/%2F/g, '/').replace(/%3A/g, ':'));
        return {
          title: field(item, source.fields.title),
          url: resolveUrl(url, requestUrl),
          snippet: field(item, source.fields.snippet),
        };
      });
    }

    case 'feed': {
      const { requestUrl, target, form } = templatedRequest(source, query, limit);
      return parseFeed(await fetchText(target, { ...options, form })).map(r => ({ ...r, url: resolveUrl(r.url, requestUrl) }));
    }

    case 'medlineplus': {
      const url = new URL('https://wsearch.nlm.nih.gov/ws/query');
      url.search = new URLSearchParams({ db: 'healthTopics', term: query, retmax: String(limit) });
      return parseMedlinePlus(await fetchText(url, options));
    }

    case 'web':
      return searchWeb(source, query, limit, options, env);

    default:
      throw new SourceError('unknown source type');
  }
}

// fullText is for sources whose terms forbid shortening what they send
export const cleanResult = (raw, fullText) => ({
  title: plainText(raw.title, 200),
  url: String(raw.url ?? ''),
  snippet: plainText(raw.snippet, fullText ? 8000 : 320),
});
