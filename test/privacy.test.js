import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runAdapter } from '../src/adapters.js';
import { createEngine } from '../src/engine.js';
import { validatePolicy } from '../src/policy.js';
import { detectPersonalData, stripTracking } from '../src/privacy.js';
import { loadProfiles } from '../src/profiles.js';

const base = {
  name: 'P', categories: [{ id: 'main', label: 'Main' }],
  sources: [
    { id: 'remote', name: 'Remote', category: 'main', type: 'json', domains: ['good.org'], url: 'https://good.org/s?q={query}', results: 'items', fields: { title: 't', url: 'u' } },
    { id: 'local', name: 'Local', category: 'main', type: 'links', domains: ['good.org'], links: [{ url: 'https://good.org/chemistry', title: 'Chemistry' }] },
  ],
};
const spy = () => {
  const calls = [];
  const engine = createEngine({ fetchImpl: async (url, options) => { calls.push({ url: String(url), ...options }); return Response.json({ items: [] }); } });
  return { calls, engine };
};

test('spots emails, cards, SSNs, phone numbers and IBANs', () => {
  const cases = {
    'an email address': ['results for jane.doe@example.com', 'ｊane@example.com'],
    'a payment card number': ['4111 1111 1111 1111', 'card 5555-5555-5555-4444 declined'],
    'a social security number': ['ssn 123-45-6789'],
    'a phone number': ['call +44 7911 123456', '(212) 555-0147', '212-555-0147', '+234 803 123 4567'],
    'a bank account number': ['GB82 WEST 1234 5698 7654 32', 'iban de89370400440532013000'],
  };
  for (const [label, queries] of Object.entries(cases)) {
    for (const query of queries) assert.ok(detectPersonalData(query).includes(label), `${label}: ${query}`);
  }
});

test('leaves ordinary research searches alone', () => {
  for (const query of [
    'photosynthesis', 'world war 1939-1945', 'isbn 978-3-16-148410-0', '9783161484100', 'arxiv 2101.00001',
    'doi 10.1002/adma.202400001', 'NIST SP 800-53 rev 5', 'RFC 9110 section 15', 'ISO 27001:2022', 'pi 3.14159265358979',
    'population 1,400,000,000', 'resistor 4.7k 0603', '192.168.100.254', 'email @ symbol history', '+1 +2 +3', 'EU2016679 regulation',
  ]) assert.deepEqual(detectPersonalData(query), [], query);
});

test('a search with an email in it never leaves the server', async () => {
  const { calls, engine } = spy();
  const out = await engine.search(validatePolicy(base), { query: 'chemistry jane@example.com' });
  assert.equal(calls.length, 0);
  assert.deepEqual([out.privateOnly, out.personalData, out.withheld], [true, ['an email address'], 1]);
  assert.deepEqual(out.sources.map(s => s.id), ['local']);
});

test("private mode doesn't contact anyone", async () => {
  const { calls, engine } = spy();
  const out = await engine.search(validatePolicy(base), { query: 'chemistry', privateMode: true });
  assert.equal(calls.length, 0);
  assert.equal(out.results[0].url, 'https://good.org/chemistry');
});

test('the guard stays on unless an admin turns it off', async () => {
  assert.equal(validatePolicy({ ...base, privacy: {} }).privacy.protectPersonalData, true);
  const { calls, engine } = spy();
  await engine.search(validatePolicy({ ...base, privacy: { protectPersonalData: false } }), { query: 'jane@example.com' });
  assert.equal(calls.length, 1);
});

test('wiki and POST sources keep search words out of the URL', async () => {
  const seen = [];
  const run = (source, body) => runAdapter(source, 'secret words', {
    limit: 5, env: {}, fetchImpl: async (url, options) => { seen.push({ url: String(url), ...options }); return new Response(body); },
  });
  await run({ type: 'mediawiki', domains: ['w.org'], api: 'https://w.org/api.php', pageUrl: 'https://w.org/{title}' }, '{"query":{"search":[]}}');
  await run({ type: 'json', method: 'post', domains: ['a.org'], url: 'https://a.org/s?q={query}&n={limit}', results: 'items', fields: { title: 't', url: 'u' } }, '{"items":[]}');
  await run({ type: 'feed', method: 'post', domains: ['f.org'], url: 'https://f.org/f?s={query}' }, '<rss></rss>');
  for (const request of seen) {
    assert.equal(request.method, 'POST', request.url);
    assert.doesNotMatch(request.url, /secret/);
    assert.match(decodeURIComponent(request.body.replaceAll('+', ' ')), /secret words/);
    assert.equal(request.headers['content-type'], 'application/x-www-form-urlencoded');
  }
});

test("sources aren't told anything about who is searching", async () => {
  const { calls, engine } = spy();
  await engine.search(validatePolicy(base), { query: 'chemistry' });
  assert.deepEqual(Object.keys(calls[0].headers).sort(), ['accept', 'user-agent']);
});

test("won't take a POST source with the search words in the path", () => {
  const source = { ...base.sources[0], method: 'post', url: 'https://good.org/search/{query}' };
  assert.throws(() => validatePolicy({ ...base, sources: [source] }), /after "\?"/);
});

test('strips tracking tags and leaves other parameters as they were', () => {
  const out = stripTracking('https://good.org/a?id=a%20b&utm_source=x&fbclid=y&ref=docs&_ga=1#part');
  assert.equal(out.href, 'https://good.org/a?id=a%20b&ref=docs#part');
  assert.equal(stripTracking('https://good.org/a?gclid=1').href, 'https://good.org/a');
});

test('result links come out without tracking tags', async () => {
  const engine = createEngine({ fetchImpl: async () => Response.json({ items: [{ t: 'T', u: 'https://good.org/p?utm_medium=feed&page=2' }] }) });
  const out = await engine.search(validatePolicy(base), { query: 'zzz' });
  assert.equal(out.results[0].url, 'https://good.org/p?page=2');
});

test('a blocked search still says it had personal data, so it stays out of history', async () => {
  const { engine } = spy();
  const policy = validatePolicy({ ...base, moderation: { blockedTerms: ['casino'] } });
  const out = await engine.search(policy, { query: 'casino jane@example.com' });
  assert.deepEqual([out.blocked, out.personalData], [true, ['an email address']]);
});

test('crisis searches get the helpline note, even when blocked', async () => {
  const { engine } = spy();
  const family = loadProfiles().family;
  const blocked = await engine.search(family, { query: 'suicide', privateMode: true });
  assert.deepEqual([blocked.blocked, blocked.support], [true, true]);
  const allowed = await engine.search(validatePolicy(base), { query: 'I want to die' });
  assert.deepEqual([allowed.blocked, allowed.support], [false, true]);
  assert.equal((await engine.search(validatePolicy(base), { query: 'chemistry' })).support, false);
});

test('private mode has something to search in every starter list', () => {
  for (const policy of Object.values(loadProfiles())) {
    assert.ok(policy.sources.some(s => s.enabled && s.type === 'links'), policy.name);
    assert.equal(policy.privacy.protectPersonalData, true);
  }
});

test('no piracy or shadow-library sites in the starter lists', () => {
  const everything = JSON.stringify(Object.values(loadProfiles()));
  assert.doesNotMatch(everything, /sci-?hub|libgen|library genesis|z-?lib|annas-archive|torrent|softarchive|mobilism/i);
});
