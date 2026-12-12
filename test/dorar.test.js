// Dorar's terms: a hadith is never shown without its grading, the grading is never shortened,
// Dorar is named, and each result links to the page its API gives.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createEngine } from '../src/engine.js';
import { validatePolicy } from '../src/policy.js';
import { loadProfiles } from '../src/profiles.js';

const academic = loadProfiles()['islamic-academic'];
const dorar = academic.sources.find(s => s.id === 'dorar');
const env = { SOURCE_SECRET_DORAR: 'Bearer test-token' };
const QUERY = 'النية';

// the shape in Dorar's API documentation, made long enough to be cut by the usual summary limit
const hadith = {
  id: '45wXAdej', text: `إنما الأعمال بالنيات ${'وإنما لكل امرئ ما نوى '.repeat(30)}آخر الحديث`, narrator: 'عمر بن الخطاب',
  muhaddith: 'البخاري', source: 'صحيح البخاري', page_or_number: '1', grade: '[صحيح]', degree: 1, url: 'https://dorar.net/h/45wXAdej',
};
const answer = data => async () => Response.json({ meta: {}, data });
const only = sources => validatePolicy({ ...academic, sources });

test('a result carries its whole grading, names Dorar and links to the hadith', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), authorization: init.headers.authorization });
    return answer([hadith])();
  };
  const { results } = await createEngine({ env, fetchImpl }).search(only([dorar]), { query: QUERY });

  assert.equal(calls[0].url, `https://dorar.net/api/v1/hadith/search?q=${encodeURIComponent(QUERY)}&limit=10`);
  assert.equal(calls[0].authorization, 'Bearer test-token');
  assert.equal(results[0].url, 'https://dorar.net/h/45wXAdej');
  assert.match(results[0].title, /الدرر السنية/);
  assert.match(results[0].snippet, /^خلاصة حكم المحدث: \[صحيح\]/);
  assert.ok(results[0].snippet.endsWith('آخر الحديث'), 'the text is not cut short');
  // titles show up in places without summaries, so they never hold hadith text
  assert.ok(!results[0].title.includes('الأعمال'));
});

test('a hadith without a grading is listed without its text', async () => {
  const fetchImpl = answer([{ ...hadith, grade: '' }]);
  const { results } = await createEngine({ env, fetchImpl }).search(only([dorar]), { query: QUERY });
  assert.equal(results[0].snippet, '');
});

test('another source finding the same page does not replace the graded text', async () => {
  const other = {
    id: 'other', name: 'Other', category: 'hadith', type: 'json', domains: ['dorar.net'],
    url: 'https://search.example/s?q={query}', results: 'data', fields: { title: 'title', url: 'url', snippet: 'body' },
  };
  for (const slow of ['dorar.net', 'search.example']) {
    const fetchImpl = async url => {
      if (url.hostname === slow) await new Promise(done => setTimeout(done, 30));
      return url.hostname === 'dorar.net'
        ? answer([hadith])()
        : answer([{ title: 'bare', url: hadith.url, body: 'the text with no grading' }])();
    };
    const { results } = await createEngine({ env, fetchImpl }).search(only([dorar, other]), { query: QUERY });
    assert.equal(results.length, 1);
    assert.match(results[0].snippet, /^خلاصة حكم المحدث/, `${slow} answered last`);
    assert.match(results[0].title, /الدرر السنية/);
  }
});

test('it is only asked in Arabic, and only once a token is set', async () => {
  const fetchImpl = answer([hadith]);
  const asked = async (vars, query) => (await createEngine({ env: vars, fetchImpl }).search(only([dorar]), { query })).sources.length;
  assert.deepEqual([await asked(env, QUERY), await asked(env, 'intention'), await asked({}, QUERY)], [1, 0, 0]);
});
