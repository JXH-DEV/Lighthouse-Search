// The HTTP API, used by both server.js and the Netlify function.
import { createHash, timingSafeEqual } from 'node:crypto';
import { webProvider } from './adapters.js';
import { MAX_QUERY, createEngine } from './engine.js';
import { PolicyError, normalizeDomain, validatePolicy } from './policy.js';

const MIN_TOKEN = 16;
const SEARCH_BODY_LIMIT = 16_000;
const POLICY_BODY_LIMIT = 512_000;

export const SECURITY_HEADERS = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'cross-origin-opener-policy': 'same-origin',
};

export const json = (status, body, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...SECURITY_HEADERS, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// hash first: timingSafeEqual needs equal lengths, and this hides the token's length
const sameSecret = (a, b) => timingSafeEqual(...[a, b].map(v => createHash('sha256').update(v).digest()));

// each key gets its own window, starting at its first request
export function createRateLimiter(windowMs = 60_000, now = Date.now) {
  const windows = new Map();
  return (key, limit) => {
    const time = now();
    if (windows.size > 10_000) {
      for (const [k, w] of windows) if (time - w.start >= windowMs) windows.delete(k);
    }
    let current = windows.get(key);
    if (!current || time - current.start >= windowMs) {
      current = { start: time, count: 0 };
      windows.set(key, current);
    }
    current.count++;
    return current.count <= limit;
  };
}

async function readJson(request, limit) {
  if (!request.headers.get('content-type')?.startsWith('application/json')) throw new HttpError(415, 'send application/json');
  const chunks = [];
  let size = 0;
  for await (const chunk of request.body ?? []) {
    size += chunk.byteLength;
    if (size > limit) throw new HttpError(413, 'request body too large');
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (body && typeof body === 'object') return body;
  } catch { /* falls through to the 400 */ }
  throw new HttpError(400, 'invalid JSON');
}

const stringList = (value, max) =>
  Array.isArray(value) ? value.filter(v => typeof v === 'string' && v.length <= 100).slice(0, max) : [];

const publicConfig = (policy, env) => ({
  name: policy.name,
  description: policy.description,
  examples: policy.examples,
  disclaimer: policy.disclaimer,
  categories: policy.categories,
  // source URLs and secret names stay on the server
  sources: policy.sources
    .filter(s => s.enabled && (s.type !== 'web' || webProvider(env)) && (!s.authEnv || env[s.authEnv]))
    .map(({ id, name, category, domains, type }) => ({ id, name, category, domains, local: type === 'links' })),
});

// A real install passes a store. The demo passes profiles instead, and is read-only.
export function createApi({ store, profiles, env = {}, engine = createEngine({ env }), limits = { search: 60, admin: 30 } }) {
  const demo = Boolean(profiles);
  const allow = createRateLimiter();
  const adminEnabled = !demo && (env.ADMIN_TOKEN?.length ?? 0) >= MIN_TOKEN;

  const policyFor = async profile => {
    if (!demo) return store.load();
    return Object.hasOwn(profiles, profile) ? profiles[profile] : Object.values(profiles)[0];
  };

  const requireAccess = request => {
    // even a too-short ACCESS_TOKEN keeps things locked
    if (!env.ACCESS_TOKEN) return;
    const given = request.headers.get('x-access-token') ?? '';
    if (!sameSecret(given, env.ACCESS_TOKEN)) throw new HttpError(401, 'access code required');
  };

  const requireAdmin = request => {
    if (!adminEnabled) throw new HttpError(403, `admin is disabled; set ADMIN_TOKEN (${MIN_TOKEN}+ characters) on the server`);
    const given = request.headers.get('authorization')?.replace(/^Bearer /, '') ?? '';
    if (!sameSecret(given, env.ADMIN_TOKEN)) throw new HttpError(401, 'invalid admin token');
  };

  const revision = policy => createHash('sha256').update(JSON.stringify(policy)).digest('hex').slice(0, 16);

  async function route(request, ip) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/$/, '');
    const method = request.method;
    const isAdmin = path.startsWith('/api/admin/');

    if (path === '/api/health' && method === 'GET') return json(200, { ok: true });
    if (!allow(`${isAdmin ? 'admin' : 'search'}:${ip}`, isAdmin ? limits.admin : limits.search)) {
      return json(429, { error: 'too many requests, try again in a minute' }, { 'retry-after': '60' });
    }

    if (path === '/api/config' && method === 'GET') {
      requireAccess(request);
      const policy = await policyFor(url.searchParams.get('profile'));
      return json(200, {
        ...publicConfig(policy, env),
        demo,
        profiles: demo ? Object.entries(profiles).map(([id, p]) => ({ id, name: p.name })) : [],
      });
    }

    // POST, so queries stay out of proxy and host access logs
    if (path === '/api/search' && method === 'POST') {
      requireAccess(request);
      const body = await readJson(request, SEARCH_BODY_LIMIT);
      const query = typeof body.q === 'string' ? body.q.replace(/\s+/g, ' ').trim() : '';
      if (!query) throw new HttpError(400, 'q is required');
      if (query.length > MAX_QUERY) throw new HttpError(400, `q must be at most ${MAX_QUERY} characters`);
      return json(200, await engine.search(await policyFor(body.profile), {
        query,
        category: typeof body.category === 'string' ? body.category : 'all',
        openOnly: body.openOnly === true,
        privateMode: body.privateMode === true,
        exclude: stringList(body.exclude, 200),
        blockedDomains: stringList(body.blockedDomains, 200).map(normalizeDomain).filter(Boolean),
        blockedTerms: stringList(body.blockedTerms, 200),
      }));
    }

    // fine to show in full, the demo presets aren't secret
    if (demo && path === '/api/preset' && method === 'GET') {
      return json(200, { policy: await policyFor(url.searchParams.get('profile')) });
    }

    // lets the demo sandbox check edits the same way a real save does
    if (demo && path === '/api/validate' && method === 'POST') {
      return json(200, { policy: validatePolicy((await readJson(request, POLICY_BODY_LIMIT)).policy) });
    }

    if (isAdmin) {
      requireAdmin(request);
      if (path === '/api/admin/validate' && method === 'POST') {
        return json(200, { policy: validatePolicy((await readJson(request, POLICY_BODY_LIMIT)).policy) });
      }
      const current = await store.load();
      if (path === '/api/admin/policy' && method === 'GET') {
        return json(200, { policy: current, revision: revision(current), webProvider: webProvider(env), yourAddress: ip });
      }
      if (path === '/api/admin/policy' && method === 'PUT') {
        const body = await readJson(request, POLICY_BODY_LIMIT);
        // stops two admins overwriting each other
        if (body.revision !== revision(current)) throw new HttpError(409, 'the policy changed since you loaded it; reload and apply your edit again');
        const policy = validatePolicy(body.policy);
        await store.save(policy);
        engine.clearCache();
        return json(200, { policy, revision: revision(policy) });
      }
      if (path === '/api/admin/test' && method === 'POST') {
        const body = await readJson(request, POLICY_BODY_LIMIT);
        const query = typeof body.q === 'string' ? body.q.trim().slice(0, MAX_QUERY) : '';
        if (!query || !body.source) throw new HttpError(400, 'source and q are required');
        const category = { id: 'test', label: 'Test' };
        const draft = validatePolicy({
          name: 'test',
          categories: [category],
          sources: [{ ...body.source, category: category.id, enabled: true }],
        });
        if (draft.sources[0].type === 'web' && !webProvider(env)) throw new HttpError(400, 'set SEARXNG_URL or BRAVE_API_KEY to use web sources');
        draft.moderation = current.moderation;
        draft.privacy = current.privacy;
        return json(200, await engine.search(draft, { query, fresh: true, detailed: true }));
      }
    }

    throw new HttpError(404, 'not found');
  }

  return async function handle(request, ip = 'unknown') {
    try {
      return await route(request, ip);
    } catch (error) {
      if (error instanceof PolicyError) return json(422, { error: 'policy is not valid', problems: error.problems });
      if (error instanceof HttpError) return json(error.status, { error: error.message });
      console.error('request failed:', error);
      return json(500, { error: 'internal error' });
    }
  };
}
