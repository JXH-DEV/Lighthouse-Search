// Runs a real server. The only sources are links, so no internet needed.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { request as rawRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { createApp } from '../server.js';
import { createApi, createRateLimiter } from '../src/api.js';
import { validatePolicy } from '../src/policy.js';

const ADMIN = 'admin-token-for-tests-0001';
const ACCESS = 'access-code-for-tests-0001';
const POLICY = {
  version: 1, name: 'Test list', categories: [{ id: 'main', label: 'Main' }],
  sources: [{
    id: 'picks', name: 'Picks', category: 'main', type: 'links', domains: ['good.org'],
    links: [{ url: 'https://good.org/planets', title: 'Planets', description: 'About planets' }],
  }],
};

const listen = server => new Promise(done => server.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${server.address().port}`)));
const post = (url, body, headers = {}, method = 'POST') =>
  fetch(url, { method, headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });

describe('self-hosted server', () => {
  let dir, file, server, base;
  const admin = { authorization: `Bearer ${ADMIN}` };
  const user = { 'x-access-token': ACCESS };

  before(async () => {
    dir = await mkdtemp(join(tmpdir(), 'cs-test-'));
    file = join(dir, 'policy.json');
    await writeFile(file, JSON.stringify(POLICY));
    server = createApp({ env: { POLICY_FILE: file, ADMIN_TOKEN: ADMIN, ACCESS_TOKEN: ACCESS } });
    base = await listen(server);
  });
  after(async () => {
    server.close();
    await rm(dir, { recursive: true, force: true });
  });

  test('pages load with security headers', async () => {
    for (const path of ['/', '/admin', '/app.js', '/admin.js', '/common.js', '/styles.css', '/icon.svg']) {
      const response = await fetch(base + path);
      assert.equal(response.status, 200, path);
      assert.match(response.headers.get('content-security-policy'), /script-src 'self'/);
      await response.arrayBuffer();
    }
  });

  test("can't read files outside public/", async () => {
    const status = path => new Promise((done, fail) => {
      rawRequest(base, { path }, res => { res.resume(); done(res.statusCode); }).on('error', fail).end();
    });
    for (const path of ['/../server.js', '/..%2fserver.js', '/%2e%2e/package.json', '/..\\server.js', '//evil.com/x', '/src/api.js']) {
      assert.equal(await status(path), 404, path);
    }
  });

  test('you need the access code to search', async () => {
    assert.equal((await post(`${base}/api/search`, { q: 'planets' })).status, 401);
    assert.equal((await fetch(`${base}/api/config`)).status, 401);
    const response = await post(`${base}/api/search`, { q: 'planets' }, user);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).results[0].url, 'https://good.org/planets');
  });

  test("config doesn't give away source URLs", async () => {
    const config = await (await fetch(`${base}/api/config`, { headers: user })).json();
    assert.equal(config.demo, false);
    assert.deepEqual(Object.keys(config.sources[0]).sort(), ['category', 'domains', 'id', 'local', 'name']);
  });

  test('turns away bad input', async () => {
    const send = async (body, headers) => (await post(`${base}/api/search`, body, { ...user, ...headers })).status;
    assert.equal(await send('{not json'), 400);
    assert.equal(await send({ q: '   ' }), 400);
    assert.equal(await send({ q: 'x'.repeat(201) }), 400);
    assert.equal(await send({ q: 'x', pad: 'y'.repeat(20_000) }), 413);
    assert.equal(await send('q=x', { 'content-type': 'text/plain' }), 415);
    assert.equal((await fetch(`${base}/api/search?q=planets`, { headers: user })).status, 404);
  });

  test("demo endpoints don't exist on a real install", async () => {
    assert.equal((await fetch(`${base}/api/preset`, { headers: user })).status, 404);
    assert.equal((await post(`${base}/api/validate`, { policy: POLICY }, user)).status, 404);
  });

  test("the access code doesn't get you into admin", async () => {
    for (const headers of [{}, user, { authorization: `Bearer ${ACCESS}` }]) {
      assert.equal((await fetch(`${base}/api/admin/policy`, { headers })).status, 401);
    }
    assert.equal((await fetch(`${base}/api/admin/policy`, { headers: admin })).status, 200);
  });

  test("saving checks the list, writes it, and won't overwrite someone else's edit", async () => {
    const { policy, revision } = await (await fetch(`${base}/api/admin/policy`, { headers: admin })).json();
    const put = body => post(`${base}/api/admin/policy`, body, admin, 'PUT');

    const invalid = await put({ revision, policy: { ...policy, name: '' } });
    assert.equal(invalid.status, 422);
    assert.ok((await invalid.json()).problems.length);

    policy.moderation.blockedDomains = ['good.org'];
    assert.equal((await put({ revision, policy })).status, 200);
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).moderation.blockedDomains, ['good.org']);
    assert.equal((await put({ revision, policy })).status, 409);

    const results = (await (await post(`${base}/api/search`, { q: 'planets' }, user)).json()).results;
    assert.equal(results.length, 0, 'the new rule applies immediately');
  });

  test('admins can try a source before saving it', async () => {
    // the test above blocked good.org, and trying a source has to follow the saved rules
    const response = await post(`${base}/api/admin/test`, { q: 'planets', source: POLICY.sources[0] }, admin);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).removed, 1);
  });

  test('a broken policy file stops searching', async () => {
    const original = await readFile(file, 'utf8');
    await writeFile(file, '{"name":');
    const log = console.error;
    console.error = () => {};
    const response = await post(`${base}/api/search`, { q: 'planets' }, user);
    console.error = log;
    await writeFile(file, original);
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: 'internal error' });
  });
});

describe('API modes and limits', () => {
  const profiles = { a: validatePolicy(POLICY), b: validatePolicy({ ...POLICY, name: 'Second' }) };
  const call = (api, path, init) => api(new Request(`http://x${path}`, init), '1.2.3.4');

  test('the demo never has an admin, even with a token set', async () => {
    const api = createApi({ profiles, env: { ADMIN_TOKEN: ADMIN } });
    assert.equal((await call(api, '/api/admin/policy', { headers: { authorization: `Bearer ${ADMIN}` } })).status, 403);
  });

  test('the demo falls back to the first profile for unknown names', async () => {
    const api = createApi({ profiles });
    const name = async profile => (await (await call(api, `/api/config?profile=${profile}`)).json()).name;
    assert.equal(await name('b'), 'Second');
    assert.equal(await name('__proto__'), 'Test list');
  });

  test('a short admin token keeps admin switched off', async () => {
    const api = createApi({ store: { load: async () => profiles.a }, env: { ADMIN_TOKEN: 'short' } });
    assert.equal((await call(api, '/api/admin/policy', { headers: { authorization: 'Bearer short' } })).status, 403);
  });

  test('too many requests get a 429', async () => {
    const api = createApi({ profiles, limits: { search: 2, admin: 1 } });
    const statuses = [];
    for (let i = 0; i < 3; i++) statuses.push((await call(api, '/api/config')).status);
    assert.deepEqual(statuses, [200, 200, 429]);
  });

  test('the rate limit resets after a while', () => {
    let time = 0;
    const allow = createRateLimiter(100, () => time);
    assert.deepEqual([allow('k', 1), allow('k', 1)], [true, false]);
    time = 100;
    assert.equal(allow('k', 1), true);
  });
});
