// A policy says which sources exist and what may be shown. Presets, admin saves
// and imports all go through validatePolicy.
import { hostMatches } from './text.js';

const SOURCE_TYPES = ['mediawiki', 'wordpress', 'json', 'feed', 'medlineplus', 'links', 'web'];
const ACCESS_LEVELS = ['open', 'mixed', 'restricted'];
// web sources are searched this many domains per request
export const WEB_CHUNK = 8;
const WEB_MAX_DOMAINS = 4 * WEB_CHUNK;

const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
// needs a dot, so nobody can allow all of ".com" by accident
const DOMAIN = /^(localhost|(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?\.)+[a-z0-9-]{2,63})$/;
// the only env vars a source may send, so it can't leak ADMIN_TOKEN
const SECRET_ENV = /^SOURCE_SECRET_[A-Z0-9_]{1,60}$/;

// a test for text written in a Unicode script such as Arabic or Latin, or null if there is no such script
export function scriptTest(name) {
  if (typeof name !== 'string' || !/^[A-Z][a-z]{2,20}$/.test(name)) return null;
  try {
    return new RegExp(`\\p{Script=${name}}`, 'u');
  } catch {
    return null;
  }
}

export class PolicyError extends Error {
  constructor(problems) {
    super(problems.join('; '));
    this.problems = problems;
  }
}

export function normalizeDomain(value) {
  let text = String(value ?? '').trim().toLowerCase();
  if (!text) return null;
  try {
    // URL() also turns international domains into the punycode that result URLs use
    text = new URL(text.includes('://') ? text : `http://${text}`).hostname;
  } catch {
    return null;
  }
  text = text.replace(/^www\./, '').replace(/\.$/, '');
  return DOMAIN.test(text) ? text : null;
}

export function validatePolicy(input) {
  const problems = [];
  const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

  const text = (value, where, max, required = true) => {
    const out = typeof value === 'string' ? value.trim() : '';
    if (required && !out) problems.push(`${where} is required`);
    if (out.length > max) problems.push(`${where} is longer than ${max} characters`);
    return out;
  };

  const list = (value, where, max) => {
    if (value === undefined) return [];
    if (!Array.isArray(value)) {
      problems.push(`${where} must be a list`);
      return [];
    }
    if (value.length > max) problems.push(`${where} has more than ${max} entries`);
    return value.slice(0, max);
  };

  const domains = (value, where, max) =>
    [...new Set(list(value, where, max).map(entry => {
      const domain = normalizeDomain(entry);
      if (!domain) problems.push(`${where}: "${String(entry).slice(0, 80)}" is not a valid domain`);
      return domain;
    }).filter(Boolean))];

  const httpUrl = (value, where) => {
    const out = text(value, where, 2000);
    if (!out) return out;
    // no placeholders in the host: search words must never pick which server we call
    if (!/^https?:\/\/[^/?#{}@\s]+([/?#]|$)/i.test(out)) {
      problems.push(`${where} must be an http(s) URL with a fixed host and no credentials`);
    } else if (!URL.canParse(out.replace(/\{[^}]*\}/g, 'x'))) {
      problems.push(`${where} is not a valid URL`);
    }
    return out;
  };

  if (!isObject(input)) throw new PolicyError(['policy must be a JSON object']);

  const categories = list(input.categories, 'categories', 30).map((c, i) => {
    const id = text(c?.id, `categories[${i}].id`, 40);
    if (id && (!ID.test(id) || id === 'all')) problems.push(`categories[${i}].id "${id}" is not allowed (use a-z, 0-9, hyphen)`);
    return { id, label: text(c?.label, `categories[${i}].label`, 40) };
  });
  const categoryIds = new Set(categories.map(c => c.id));
  if (categoryIds.size !== categories.length) problems.push('category ids must be unique');

  const seen = new Set();
  const sources = list(input.sources, 'sources', 200).map((s, i) => {
    if (!isObject(s)) {
      problems.push(`sources[${i}] must be an object`);
      return null;
    }
    const where = `source "${s.id || i}"`;
    const out = {
      id: text(s.id, `${where} id`, 40),
      name: text(s.name, `${where} name`, 80),
      category: text(s.category, `${where} category`, 40),
      type: s.type,
      enabled: s.enabled !== false,
      access: s.access ?? 'open',
      weight: s.weight ?? 1,
      domains: domains(s.domains, `${where} domains`, 100),
    };
    if (out.id && !ID.test(out.id)) problems.push(`${where} id may only use a-z, 0-9, hyphen`);
    if (seen.has(out.id)) problems.push(`${where} id is used twice`);
    seen.add(out.id);
    if (out.category && !categoryIds.has(out.category)) problems.push(`${where} uses unknown category "${out.category}"`);
    if (!SOURCE_TYPES.includes(out.type)) problems.push(`${where} type must be one of ${SOURCE_TYPES.join(', ')}`);
    if (!ACCESS_LEVELS.includes(out.access)) problems.push(`${where} access must be one of ${ACCESS_LEVELS.join(', ')}`);
    if (typeof out.weight !== 'number' || !(out.weight >= 0.1 && out.weight <= 5)) problems.push(`${where} weight must be between 0.1 and 5`);
    if (!out.domains.length) problems.push(`${where} needs at least one allowed domain`);

    const scripts = list(s.scripts, `${where} scripts`, 5).map(name => {
      if (!scriptTest(name)) problems.push(`${where} scripts: "${String(name).slice(0, 30)}" is not a script name such as Arabic or Latin`);
      return name;
    });
    if (scripts.length) out.scripts = scripts;
    if (s.fullText) out.fullText = true;

    if (s.authEnv) {
      if (!SECRET_ENV.test(s.authEnv)) problems.push(`${where} authEnv must be an environment variable name starting with SOURCE_SECRET_`);
      out.authEnv = s.authEnv;
    }

    if (out.type === 'mediawiki') {
      out.api = httpUrl(s.api, `${where} api`);
      out.pageUrl = httpUrl(s.pageUrl, `${where} pageUrl`);
      if (!out.pageUrl.includes('{title}')) problems.push(`${where} pageUrl must contain {title}`);
    } else if (out.type === 'wordpress') {
      out.site = httpUrl(s.site, `${where} site`);
    } else if (out.type === 'json' || out.type === 'feed') {
      out.url = httpUrl(s.url, `${where} url`);
      if (!out.url.includes('{query}')) problems.push(`${where} url must contain {query}`);
      out.method = s.method ?? 'get';
      if (!['get', 'post'].includes(out.method)) problems.push(`${where} method must be get or post`);
      // only the part after "?" moves into the POST body
      if (out.method === 'post' && out.url.split('?')[0].includes('{query}')) {
        problems.push(`${where} must place {query} after "?" to use post`);
      }
      if (out.type === 'json') {
        out.results = text(s.results, `${where} results path`, 200, false);
        out.fields = {
          title: text(s.fields?.title, `${where} fields.title`, 300),
          url: text(s.fields?.url, `${where} fields.url`, 500),
          snippet: text(s.fields?.snippet, `${where} fields.snippet`, 300, false),
        };
      }
    } else if (out.type === 'links') {
      out.links = list(s.links, `${where} links`, 1000).map((link, n) => ({
        url: httpUrl(link?.url, `${where} links[${n}].url`),
        title: text(link?.title, `${where} links[${n}].title`, 200),
        description: text(link?.description, `${where} links[${n}].description`, 500, false),
        keywords: text(link?.keywords, `${where} links[${n}].keywords`, 300, false),
      }));
      for (const { url } of out.links) {
        const host = URL.canParse(url) ? new URL(url).hostname : null;
        if (host && !hostMatches(host, out.domains)) problems.push(`${where} link ${url.slice(0, 120)} is not on an allowed domain`);
      }
    } else if (out.type === 'web' && out.domains.length > WEB_MAX_DOMAINS) {
      problems.push(`${where} may list at most ${WEB_MAX_DOMAINS} domains; split it into several sources`);
    }
    return out;
  }).filter(Boolean);

  const policy = {
    version: 1,
    name: text(input.name, 'name', 80),
    description: text(input.description, 'description', 300, false),
    disclaimer: text(input.disclaimer, 'disclaimer', 400, false),
    examples: list(input.examples, 'examples', 6).map((e, i) => text(e, `examples[${i}]`, 60)).filter(Boolean),
    categories,
    privacy: { protectPersonalData: input.privacy?.protectPersonalData !== false },
    moderation: {
      blockedDomains: domains(input.moderation?.blockedDomains, 'moderation.blockedDomains', 1000),
      blockedTerms: [...new Set(list(input.moderation?.blockedTerms, 'moderation.blockedTerms', 1000)
        .map((t, i) => text(t, `moderation.blockedTerms[${i}]`, 80, false).toLowerCase())
        .filter(Boolean))],
    },
    sources,
  };
  if (problems.length) throw new PolicyError(problems);
  return policy;
}
