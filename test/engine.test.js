import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fetchText, parseFeed, parseMedlinePlus, runAdapter } from '../src/adapters.js';
import { allowedUrl, canonicalKey, createEngine } from '../src/engine.js';
import { PolicyError, normalizeDomain, validatePolicy } from '../src/policy.js';
import { loadProfiles } from '../src/profiles.js';
import { plainText, termMatcher } from '../src/text.js';

const source = (extra = {}) => ({
  id: 'one', name: 'One', category: 'main', type: 'json', domains: ['good.org'],
  url: 'https://api.good.org/s?q={query}&n={limit}', results: 'items',
  fields: { title: 't', url: 'u', snippet: 's' }, ...extra,
});
const policy = (sources, moderation) => validatePolicy({ name: 'P', categories: [{ id: 'main', label: 'Main' }], sources, moderation });
const reply = items => async () => Response.json({ items });
const item = (u, t = 'Title', s = '') => ({ u, t, s });

test('all the starter lists load', () => {
  const profiles = loadProfiles();
  assert.deepEqual(Object.keys(profiles), ['islamic-academic', 'islamic-family', 'university', 'family', 'government']);
});

test('tidies up typed domains, and won\'t take something like "com"', () => {
  assert.equal(normalizeDomain('https://WWW.Example.ORG/path?q=1'), 'example.org');
  assert.equal(normalizeDomain('wiki.internal.corp.'), 'wiki.internal.corp');
  for (const bad of ['com', 'org', '', 'a b.com', '*.example.org']) assert.equal(normalizeDomain(bad), null, bad);
});

test('a broken source gets all its problems listed', () => {
  const bad = source({ url: 'https://{query}.evil.com/', domains: ['com'], authEnv: 'ADMIN_TOKEN', category: 'nope' });
  assert.throws(() => policy([bad]), error => {
    assert.ok(error instanceof PolicyError);
    const all = error.problems.join('\n');
    for (const expected of [/fixed host/, /not a valid domain/, /SOURCE_SECRET_/, /unknown category/]) assert.match(all, expected);
    return true;
  });
  assert.throws(() => policy([source(), source()]), /used twice/);
  assert.throws(() => policy([source({ url: 'file:///etc/passwd?{query}' })]), /http/);
  assert.throws(() => policy([source({ url: 'https://user:pass@good.org/?q={query}' })]), /credentials/);
});

test("ignores fields it doesn't know about", () => {
  const clean = policy([source({ surprise: 1 })]);
  assert.equal('surprise' in clean.sources[0], false);
});

test('lets approved domains through, but not lookalikes', () => {
  const ok = url => Boolean(allowedUrl(url, ['good.org'], ['ads.good.org']));
  assert.ok(ok('https://good.org/a'));
  assert.ok(ok('http://sub.good.org/a'));
  for (const url of [
    'https://evilgood.org/', 'https://good.org.evil.com/', 'https://evil.com/?u=https://good.org',
    'https://good.org@evil.com/', 'https://user@good.org/', 'javascript:alert(1)', 'data:text/html,x',
    'https://ads.good.org/', 'https://x.ads.good.org/', '/relative', '',
  ]) assert.equal(ok(url), false, url);
});

test('drops off-list and blocked results even if a source sends them', async () => {
  const engine = createEngine({
    fetchImpl: reply([
      item('https://good.org/keep', 'Keep me'),
      item('https://evil.com/x', 'Off list'),
      item('https://good.org/casino-page', 'Innocent title'),
      item('https://good.org/b', 'A CASINO guide'),
      item('https://blocked.good.org/c', 'Blocked host'),
      item('https://good.org/d', ''),
    ]),
  });
  const out = await engine.search(policy([source()], { blockedTerms: ['casino'], blockedDomains: ['blocked.good.org'] }), { query: 'x' });
  assert.deepEqual(out.results.map(r => r.url), ['https://good.org/keep']);
  assert.equal(out.removed, 5);
});

test('a blocked search is never sent anywhere', async () => {
  let calls = 0;
  const engine = createEngine({ fetchImpl: async () => { calls++; return Response.json({ items: [] }); } });
  const out = await engine.search(policy([source()], { blockedTerms: ['self harm'] }), { query: 'Sélf-Harm tips' });
  assert.equal(out.blocked, true);
  assert.equal(calls, 0);
});

test('blocking "sex" leaves Essex alone', () => {
  const blocked = termMatcher(['sex']);
  assert.ok(blocked('Sex!'));
  assert.equal(blocked('Visit Essex and Sussex'), false);
});

test('searchers can only narrow what they see', async () => {
  const engine = createEngine({ fetchImpl: reply([item('https://good.org/a', 'Alpha'), item('https://evil.com/', 'Evil')]) });
  const base = policy([source({ access: 'mixed' })]);
  assert.equal((await engine.search(base, { query: 'q', blockedDomains: ['good.org'] })).results.length, 0);
  assert.equal((await engine.search(base, { query: 'q', exclude: ['one'] })).sources.length, 0);
  assert.equal((await engine.search(base, { query: 'q', openOnly: true })).sources.length, 0);
  assert.equal((await engine.search(base, { query: 'q', category: 'other' })).sources.length, 0);
  assert.equal((await engine.search(base, { query: 'q' })).results.length, 1);
});

test('the same page from two sources shows up once', async () => {
  const engine = createEngine({ fetchImpl: reply([item('https://www.good.org/a/?utm_source=x', 'Alpha')]) });
  const out = await engine.search(policy([source(), source({ id: 'two', name: 'Two', url: 'https://good.org/2?q={query}' })]), { query: 'alpha' });
  assert.equal(out.results.length, 1);
  assert.deepEqual(out.results[0].sources.sort(), ['One', 'Two']);
  assert.equal(canonicalKey('https://a.org/x/#frag'), canonicalKey('https://www.a.org/x?fbclid=1'));
});

test('an exact title match beats a partial one', async () => {
  const engine = createEngine({
    fetchImpl: async url => Response.json({ items: [url.pathname === '/s' ? item('https://good.org/a', 'Photosynthesis in bacteria') : item('https://good.org/z', 'Photosynthesis')] }),
  });
  const out = await engine.search(policy([source(), source({ id: 'two', url: 'https://good.org/2?q={query}' })]), { query: 'photosynthesis' });
  assert.equal(out.results[0].title, 'Photosynthesis');
});

test('pauses a source that keeps failing, without leaking the network error', async () => {
  let calls = 0;
  let time = 0;
  const engine = createEngine({
    now: () => time,
    fetchImpl: async () => { calls++; throw new Error('connect ECONNREFUSED 10.0.0.5:80'); },
  });
  const run = async () => (await engine.search(policy([source()]), { query: 'x' })).sources[0];
  assert.deepEqual([(await run()).error, (await run()).status, (await run()).status], ['could not reach source', 'error', 'paused']);
  assert.equal(calls, 2);
  time += 61_000;
  assert.equal((await run()).status, 'error');
  assert.equal(calls, 3);
});

test('gives up on a slow source', async () => {
  const engine = createEngine({
    timeoutMs: 20,
    fetchImpl: (url, { signal }) => new Promise((_, rejectPromise) => {
      const keepAlive = setTimeout(() => {}, 1000);
      signal.addEventListener('abort', () => { clearTimeout(keepAlive); rejectPromise(signal.reason); });
    }),
  });
  assert.equal((await engine.search(policy([source()]), { query: 'x' })).sources[0].status, 'timeout');
});

test('asking the same thing twice only hits the source once', async () => {
  let calls = 0;
  const engine = createEngine({ fetchImpl: async () => { calls++; return Response.json({ items: [] }); } });
  const p = policy([source()]);
  await engine.search(p, { query: 'a' });
  await engine.search(p, { query: 'a' });
  await engine.search(p, { query: 'b' });
  assert.equal(calls, 2);
});

test("won't follow a redirect off the list, or pass the password along", async () => {
  const seen = [];
  const redirectTo = location => async (url, options) => {
    seen.push([url.href, options.headers.authorization]);
    return seen.length === 1 ? new Response(null, { status: 302, headers: { location } }) : new Response('done');
  };
  await assert.rejects(
    fetchText('https://api.good.org/x', { fetchImpl: redirectTo('http://169.254.169.254/latest/'), domains: ['good.org'] }),
    /not allowed/);
  assert.equal(seen.length, 1);
  seen.length = 0;
  const body = await fetchText('https://api.good.org/x', { fetchImpl: redirectTo('https://cdn.good.org/y'), domains: ['good.org'], headers: { authorization: 'secret' } });
  assert.equal(body, 'done');
  assert.deepEqual(seen.map(s => s[1]), ['secret', undefined]);
});

test('stops reading a response that is too big', async () => {
  await assert.rejects(fetchText('https://good.org/', { fetchImpl: async () => new Response('x'.repeat(3_100_000)) }), /too large/);
});

test("search words can't change which server gets called", async () => {
  let called;
  await runAdapter(policy([source()]).sources[0], '@evil.com/#&x=1', {
    limit: 5, env: {}, fetchImpl: async url => { called = url; return Response.json({ items: [] }); },
  });
  assert.equal(called.hostname, 'api.good.org');
  assert.equal(called.searchParams.get('q'), '@evil.com/#&x=1');
});

test("a field path like constructor.name doesn't dig into the object", async () => {
  const out = await runAdapter({ ...source(), fields: { title: 'constructor.name', url: 'u' } }, 'x', {
    limit: 5, env: {}, fetchImpl: reply([{ u: 'https://good.org/' }]),
  });
  assert.equal(out[0].title, '');
});

test('JSON sources cope with empty results and titles wrapped in a list', async () => {
  const run = items => runAdapter(policy([source()]).sources[0], 'x', { limit: 5, env: {}, fetchImpl: reply(items) });
  assert.deepEqual(await run([]), []);
  assert.equal((await run([{ t: ['First', 'Second'], u: '/rel' }]))[0].title, 'First');
  assert.equal((await run([{ t: 'T', u: '/rel' }]))[0].url, 'https://api.good.org/rel');
});

test('builds wiki article links from page titles', async () => {
  const wiki = { id: 'w', type: 'mediawiki', domains: ['w.org'], api: 'https://w.org/api.php', pageUrl: 'https://w.org/wiki/{title}' };
  const out = await runAdapter(wiki, 'x', { limit: 5, env: {}, fetchImpl: async () => Response.json({ query: { search: [{ title: 'A B/C?', snippet: 's' }] } }) });
  assert.equal(out[0].url, 'https://w.org/wiki/A_B/C%3F');
});

test('finds directory links by title, keyword or description', async () => {
  const links = {
    type: 'links', domains: ['good.org'],
    links: [
      { url: 'https://good.org/1', title: 'Space', description: 'Planets and stars', keywords: 'astronomy' },
      { url: 'https://good.org/2', title: 'Cooking', description: 'Recipes', keywords: '' },
    ],
  };
  const find = async q => (await runAdapter(links, q, { limit: 5, env: {} })).map(r => r.url);
  assert.deepEqual(await find('the planet'), ['https://good.org/1']);
  assert.deepEqual(await find('astronomy'), ['https://good.org/1']);
  assert.deepEqual(await find('volcano'), []);
});

test('web sources need a search provider, and only ask about approved sites', async () => {
  const web = { type: 'web', domains: ['good.org', 'also.org'] };
  await assert.rejects(runAdapter(web, 'x', { limit: 5, env: {} }), /not configured/);
  let called, sent;
  const out = await runAdapter(web, 'x', {
    limit: 5, env: { SEARXNG_URL: 'http://searx.local:8888' },
    fetchImpl: async (url, options) => { called = url; sent = new URLSearchParams(options.body); return Response.json({ results: [{ title: 'T', url: 'https://good.org/', content: 'c' }] }); },
  });
  assert.equal(called.search, '', 'the words are not in the address');
  assert.equal(sent.get('q'), 'x (site:good.org OR site:also.org)');
  assert.equal(out.length, 1);
});

test('says so when a source secret is missing', async () => {
  await assert.rejects(runAdapter(source({ authEnv: 'SOURCE_SECRET_X' }), 'x', { limit: 5, env: {} }), /is not set/);
});

test('reads RSS (CDATA and all) and Atom', () => {
  const rss = '<rss><channel><item><title><![CDATA[A <b>bold</b> & title]]></title><link>https://good.org/r?a=1&amp;b=2</link><description>&lt;p&gt;Body&lt;/p&gt;</description></item></channel></rss>';
  const [r] = parseFeed(rss);
  assert.equal(plainText(r.title), 'A bold & title');
  assert.equal(r.url, 'https://good.org/r?a=1&b=2');
  assert.equal(plainText(r.snippet), 'Body');
  const atom = '<feed><entry><id>x</id><title>T</title><link rel="related" href="https://good.org/pdf"/><link href="https://good.org/abs" rel="alternate"/><summary>S</summary></entry></feed>';
  assert.equal(parseFeed(atom)[0].url, 'https://good.org/abs');
});

test("junk markup doesn't hang the parsers", () => {
  const flood = tag => tag.repeat(Math.floor(2_500_000 / tag.length));
  const started = performance.now();
  for (const tag of ['<item>', '<![CDATA[', '<entry ', '<link ']) parseFeed(flood(tag));
  parseFeed(`<item>${flood('<title>')}</item>`);
  parseFeed(`<item>${flood('<link ')}</item>`);
  parseMedlinePlus(flood('<document '));
  parseMedlinePlus(`<document ${flood('url=" ')}</document>`);
  for (const tag of ['<script ', '<a ', '&a']) plainText(flood(tag));
  assert.ok(performance.now() - started < 3000, `took ${Math.round(performance.now() - started)} ms`);
});

test('rejects settings that would quietly do nothing', () => {
  const links = { id: 'l', name: 'L', category: 'main', type: 'links', domains: ['good.org'], links: [{ url: 'https://other.org/', title: 'T' }] };
  assert.throws(() => policy([links]), /not on an allowed domain/);
  const web = { id: 'w', name: 'W', category: 'main', type: 'web', domains: Array.from({ length: 33 }, (_, i) => `d${i}.org`) };
  assert.throws(() => policy([web]), /at most 32/);
});

test('reads MedlinePlus XML', () => {
  const xml = '<list><document rank="1" url="https://medlineplus.gov/a.html"><content name="title">&lt;span class="qt0"&gt;Asthma&lt;/span&gt;</content><content name="FullSummary">&lt;p&gt;Lungs&lt;/p&gt;</content></document></list>';
  const [r] = parseMedlinePlus(xml);
  assert.deepEqual([plainText(r.title), r.url, plainText(r.snippet)], ['Asthma', 'https://medlineplus.gov/a.html', 'Lungs']);
});

test('strips scripts and sneaky encoded tags out of text', () => {
  assert.equal(plainText('<script>alert(1)</script>Hi &amp; &lt;img src=x onerror=1&gt; &#99999999; 2 &lt; 3'), 'Hi & &#99999999; 2 < 3');
});
