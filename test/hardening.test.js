import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runAdapter } from '../src/adapters.js';
import { createRateLimiter } from '../src/api.js';
import { createEngine } from '../src/engine.js';
import { validatePolicy } from '../src/policy.js';
import { fileStore } from '../src/store.js';
import { loadProfiles } from '../src/profiles.js';
import { termMatcher, words } from '../src/text.js';

const source = (extra = {}) => ({
  id: 'one', name: 'One', category: 'main', type: 'json', domains: ['good.org'],
  url: 'https://api.good.org/s?q={query}', results: 'items',
  fields: { title: 't', url: 'u', snippet: 's' }, ...extra,
});
const policy = (sources, moderation) => validatePolicy({ name: 'P', categories: [{ id: 'main', label: 'Main' }], sources, moderation });

test('Arabic spellings with and without vowel marks, hamza or the article match', () => {
  const key = value => words(value).join(' ');
  assert.equal(key('الرَّحْمَةُ'), key('رحمه'));
  assert.equal(key('أحكام'), key('احكام'));
  assert.equal(key('مُصطفى'), key('مصطفي'));
  assert.equal(key('الله'), 'الله');
});

test('a trailing * in a blocked term also matches longer words', () => {
  const exact = termMatcher(['sex']);
  const prefix = termMatcher(['sex*', 'casino*']);
  assert.equal(exact('sexual health'), false);
  assert.equal(prefix('sexual health'), true);
  assert.equal(prefix('Essex county'), false);
  assert.equal(prefix('casinos near me'), true);
});

test('the rate limit counts each client on its own clock', () => {
  let time = 0;
  const allow = createRateLimiter(100, () => time);
  assert.equal(allow('a', 1), true);
  time = 60;
  assert.equal(allow('b', 1), true);
  time = 110;
  assert.deepEqual([allow('a', 1), allow('b', 1)], [true, false]);
});

test('searches that differ only in case share one cached answer', async () => {
  let calls = 0;
  const engine = createEngine({ fetchImpl: async () => { calls++; return Response.json({ items: [] }); } });
  const p = policy([source()]);
  await engine.search(p, { query: 'Mercy' });
  await engine.search(p, { query: 'mercy' });
  assert.equal(calls, 1);
});

test('an admin test skips the cache and the public cache stays intact', async () => {
  let calls = 0;
  const engine = createEngine({ fetchImpl: async () => { calls++; return Response.json({ items: [] }); } });
  const p = policy([source()]);
  await engine.search(p, { query: 'zakat' });
  await engine.search(p, { query: 'zakat', fresh: true });
  await engine.search(p, { query: 'zakat' });
  assert.equal(calls, 2);
});

test('searchers get a short label for a failing source, admins get the reason', async () => {
  const engine = createEngine({ fetchImpl: async () => new Response('no', { status: 503 }) });
  const p = policy([source()]);
  assert.equal((await engine.search(p, { query: 'x' })).sources[0].error, 'source unavailable');
  assert.equal((await engine.search(p, { query: 'x', fresh: true, detailed: true })).sources[0].error, 'source returned HTTP 503');
});

test('the source credential is not sent to SearXNG', async () => {
  const seen = [];
  const web = { id: 'w', name: 'W', category: 'main', type: 'web', domains: ['good.org'], authEnv: 'SOURCE_SECRET_X' };
  const fetchImpl = async (url, init) => {
    seen.push(init.headers);
    return Response.json({ results: [{ title: 'T', url: 'https://good.org/a', content: 'c' }] });
  };
  const env = { SEARXNG_URL: 'http://127.0.0.1:8888', SOURCE_SECRET_X: 'Bearer secret' };
  const items = await runAdapter(validatePolicy({ name: 'P', categories: [{ id: 'main', label: 'Main' }], sources: [web] }).sources[0],
    'zakat', { limit: 10, env, fetchImpl });
  assert.equal(items.length, 1);
  assert.ok(seen.every(headers => !('authorization' in headers)));
});

test('web search still answers when one group of domains fails', async () => {
  const domains = Array.from({ length: 10 }, (_, i) => `site${i}.org`);
  const web = { id: 'w', name: 'W', category: 'main', type: 'web', domains };
  let n = 0;
  const fetchImpl = async () => {
    if (n++ === 0) return new Response('no', { status: 500 });
    return Response.json({ results: [{ title: 'T', url: 'https://site9.org/a', content: 'c' }] });
  };
  const src = validatePolicy({ name: 'P', categories: [{ id: 'main', label: 'Main' }], sources: [web] }).sources[0];
  const items = await runAdapter(src, 'zakat', { limit: 10, env: { SEARXNG_URL: 'http://127.0.0.1:8888' }, fetchImpl });
  assert.equal(items.length, 1);
});

test('colons in template values stay readable in result links', async () => {
  const src = source({ fields: { title: 't', url: 'https://good.org/{id}', snippet: 's' } });
  const fetchImpl = async () => Response.json({ items: [{ t: 'Verse', id: '7:151', s: 'x' }] });
  const [item] = await runAdapter(validatePolicy({ name: 'P', categories: [{ id: 'main', label: 'Main' }], sources: [src] }).sources[0],
    'mercy', { limit: 10, env: {}, fetchImpl });
  assert.equal(item.url, 'https://good.org/7:151');
});

test('Arabic crisis phrases bring up the helpline note', async () => {
  const engine = createEngine({ fetchImpl: async () => Response.json({ items: [] }) });
  const out = await engine.search(policy([source()]), { query: 'أريد أن أموت' });
  assert.equal(out.support, true);
});

test('saving leaves no temporary files behind', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lighthouse-'));
  const file = join(dir, 'policy.json');
  const store = fileStore(file, file);
  await Promise.allSettled([store.save(policy([source()])), store.save(policy([source()]))]);
  await store.save(policy([source()]));
  assert.deepEqual(await readdir(dir), ['policy.json']);
  assert.equal(JSON.parse(await readFile(file, 'utf8')).name, 'P');
});

test('a source limited to a script is only searched for queries in that script', async () => {
  const seen = [];
  const engine = createEngine({ fetchImpl: async url => { seen.push(String(url)); return Response.json({ items: [] }); } });
  const p = policy([source({ id: 'latin', url: 'https://api.good.org/en?q={query}', scripts: ['Latin'] }), source({ id: 'arabic', url: 'https://api.good.org/ar?q={query}', scripts: ['Arabic'] })]);
  await engine.search(p, { query: 'zakat' });
  await engine.search(p, { query: 'زكاة' });
  assert.deepEqual(seen.map(u => new URL(u).pathname), ['/en', '/ar']);
  assert.throws(() => policy([source({ scripts: ['Klingon'] })]), /not a script name/);
});

test('the Islamic family list blocks word forms and Arabic terms', async () => {
  const engine = createEngine({ fetchImpl: async () => Response.json({ items: [] }) });
  const family = loadProfiles()['islamic-family'];
  for (const query of ['sexual content', 'online casinos', 'مواقع اباحية']) {
    assert.equal((await engine.search(family, { query, privateMode: true })).blocked, true, query);
  }
  assert.equal((await engine.search(family, { query: 'Essex history', privateMode: true })).blocked, false);
});

test('the Islamic lists have links to search in private mode and an Arabic-aware source', () => {
  for (const name of ['islamic-academic', 'islamic-family']) {
    const list = loadProfiles()[name];
    assert.ok(list.sources.some(s => s.type === 'links' && s.enabled), name);
    assert.ok(list.sources.some(s => s.id === 'quran-com'), name);
    assert.ok(list.examples.length > 0 && list.disclaimer, name);
  }
});

test('web answers are kept longer than other answers', async () => {
  let time = 0;
  const calls = { web: 0, json: 0 };
  const fetchImpl = async url => {
    calls[String(url).includes('searx') ? 'web' : 'json']++;
    return Response.json(String(url).includes('searx') ? { results: [{ title: 'T', url: 'https://good.org/a', content: 'c' }] } : { items: [] });
  };
  const engine = createEngine({ env: { SEARXNG_URL: 'http://searx.local' }, fetchImpl, now: () => time });
  const p = policy([source(), { id: 'w', name: 'W', category: 'main', type: 'web', domains: ['good.org'] }]);
  await engine.search(p, { query: 'zakat' });
  time = 10 * 60_000;
  await engine.search(p, { query: 'zakat' });
  assert.deepEqual(calls, { web: 1, json: 2 });
});

test('a source waiting for its secret stays hidden until the secret is set', async () => {
  const locked = source({ id: 'locked', authEnv: 'SOURCE_SECRET_K' });
  const fetchImpl = async () => Response.json({ items: [] });
  const ids = async env => (await createEngine({ env, fetchImpl }).search(policy([source(), locked]), { query: 'x' })).sources.map(s => s.id);
  assert.deepEqual(await ids({}), ['one']);
  assert.deepEqual(await ids({ SOURCE_SECRET_K: 'Bearer k' }), ['one', 'locked']);
  const test = await createEngine({ fetchImpl }).search(policy([locked]), { query: 'x', fresh: true, detailed: true });
  assert.match(test.sources[0].error, /SOURCE_SECRET_K is not set/);
});
