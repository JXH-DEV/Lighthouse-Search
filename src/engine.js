import { SourceError, cleanResult, queryTerms, runAdapter, webProvider } from './adapters.js';
import { detectPersonalData, stripTracking } from './privacy.js';
import { hostMatches, termMatcher, words } from './text.js';

export const MAX_QUERY = 200;
const PER_SOURCE = 10;
const MAX_RESULTS = 60;
const CACHE_TTL = 5 * 60_000;
const CACHE_MAX = 300;
const BREAKER_FAILURES = 2;
const BREAKER_PAUSE = 60_000;
// also checked on blocked searches, so the helpline note still shows. English only.
const isCrisisQuery = termMatcher(['suicide', 'suicidal', 'self harm', 'kill myself', 'killing myself', 'end my life', 'want to die', 'hurt myself', 'cutting myself']);

export function canonicalKey(url) {
  const u = stripTracking(url);
  u.searchParams.sort();
  return `${u.hostname.replace(/^www\./, '')}${u.pathname.replace(/\/$/, '')}${u.search}`;
}

// every result has to pass this, whatever the source claims
export function allowedUrl(value, domains, blockedDomains) {
  if (!URL.canParse(value)) return null;
  const url = new URL(value);
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) return null;
  const host = url.hostname.replace(/\.$/, '');
  return hostMatches(host, domains) && !hostMatches(host, blockedDomains) ? url : null;
}

export function createEngine({ env = {}, fetchImpl, timeoutMs = 6000, now = Date.now } = {}) {
  // memory only, queries never go to disk
  const cache = new Map();
  // pause sources that keep failing, so they don't slow down every search
  const failures = new Map();

  async function querySource(source, query) {
    const definition = JSON.stringify(source);
    const key = JSON.stringify([definition, query]);
    const cached = cache.get(key);
    if (cached && now() - cached.at < CACHE_TTL) return cached.items;
    const health = failures.get(definition);
    if (health && health.count >= BREAKER_FAILURES && now() - health.at < BREAKER_PAUSE) return null;
    const signal = AbortSignal.timeout(timeoutMs);
    let items;
    try {
      items = await runAdapter(source, query, { limit: PER_SOURCE, signal, env, fetchImpl });
    } catch (error) {
      failures.set(definition, { count: (health?.count ?? 0) + 1, at: now() });
      throw error;
    }
    failures.delete(definition);
    cache.delete(key);
    cache.set(key, { at: now(), items });
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    return items;
  }

  // Anything the searcher passes in can only narrow what the policy allows.
  async function search(policy, { query, category = 'all', openOnly = false, privateMode = false, exclude = [], blockedDomains = [], blockedTerms = [] }) {
    const started = Date.now();
    const blockedHosts = [...policy.moderation.blockedDomains, ...blockedDomains];
    const isBlockedText = termMatcher([...policy.moderation.blockedTerms, ...blockedTerms]);
    const personalData = policy.privacy.protectPersonalData ? detectPersonalData(query) : [];
    if (isBlockedText(query)) {
      return { blocked: true, support: isCrisisQuery(query), personalData, results: [], sources: [], removed: 0, tookMs: Date.now() - started };
    }

    const excluded = new Set(exclude);
    const eligible = policy.sources.filter(s =>
      s.enabled && !excluded.has(s.id) &&
      (category === 'all' || s.category === category) &&
      (!openOnly || s.access === 'open') &&
      // hide web sources when there's no provider to run them
      (s.type !== 'web' || webProvider(env)));
    // "links" sources are matched right here. Every other type sends the words somewhere.
    const privateOnly = privateMode || personalData.length > 0;
    const active = privateOnly ? eligible.filter(s => s.type === 'links') : eligible;

    const terms = queryTerms(query);
    const merged = new Map();
    let removed = 0;

    const reports = await Promise.all(active.map(async source => {
      const begun = Date.now();
      const report = { id: source.id, name: source.name, status: 'ok', count: 0 };
      try {
        const items = await querySource(source, query);
        if (!items) {
          report.status = 'paused';
          report.error = 'skipped briefly after repeated failures';
        }
        let rank = 0;
        // capped, in case a source returns a huge list
        for (const raw of (items ?? []).slice(0, PER_SOURCE * 5)) {
          if (rank >= PER_SOURCE) break;
          const result = cleanResult(raw);
          const allowed = allowedUrl(result.url, source.domains, blockedHosts);
          const url = allowed && stripTracking(allowed);
          if (!url || !result.title || isBlockedText(`${result.title} ${result.snippet} ${safeDecode(url.href)}`)) {
            removed++;
            continue;
          }
          rank++;
          report.count++;
          // reciprocal rank fusion, since source scores can't be compared. The word-match
          // bonus stops a loosely related top hit from winning.
          const inTitle = new Set(words(result.title));
          const inSnippet = new Set(words(result.snippet));
          const overlap = terms.reduce((sum, t) => sum + (inTitle.has(t) ? 1 : inSnippet.has(t) ? 0.4 : 0), 0) / (terms.length || 1);
          const exact = words(result.title).join(' ') === words(query).join(' ') ? 0.04 : 0;
          const score = source.weight * (1 / (10 + rank) + 0.06 * overlap + exact);
          const key = canonicalKey(url.href);
          const existing = merged.get(key);
          if (existing) {
            existing.score += score / 2;
            if (!existing.sources.includes(source.name)) existing.sources.push(source.name);
            existing.snippet ||= result.snippet;
          } else {
            merged.set(key, {
              title: result.title,
              url: url.href,
              domain: url.hostname.replace(/^www\./, ''),
              snippet: result.snippet,
              category: source.category,
              access: source.access,
              sources: [source.name],
              score,
            });
          }
        }
      } catch (error) {
        const timedOut = error.name === 'TimeoutError' || error.name === 'AbortError';
        report.status = timedOut ? 'timeout' : 'error';
        // raw network errors can leak internal addresses, so only show our own messages
        report.error = timedOut ? 'timed out' : error instanceof SourceError ? error.message : 'could not reach source';
      }
      report.ms = Date.now() - begun;
      return report;
    }));

    const results = [...merged.values()]
      .sort((a, b) => b.score - a.score || a.url.localeCompare(b.url))
      .slice(0, MAX_RESULTS)
      .map(({ score, ...rest }) => rest);

    return { blocked: false, support: isCrisisQuery(query), personalData, results, sources: reports, removed, privateOnly, withheld: eligible.length - active.length, tookMs: Date.now() - started };
  }

  return { search, clearCache: () => cache.clear() };
}

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
