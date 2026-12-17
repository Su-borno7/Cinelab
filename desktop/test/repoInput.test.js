'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { resolveRepoInput, RepoInputError } = require('../src/main/repoInput');

/** Fake fetch: records the call and answers with a redirect (or throws). */
function fakeFetch({ status = 302, location = null, throws = null } = {}) {
  const calls = [];
  const impl = async (url, opts) => {
    calls.push({ url, opts });
    if (throws) throw throws;
    const headers = new Map(location ? [['location', location]] : []);
    return {
      status,
      headers: { get: (k) => headers.get(String(k).toLowerCase()) ?? null },
      body: null,
    };
  };
  impl.calls = calls;
  return impl;
}

const rejectsWith = (promise, code) => assert.rejects(promise, (e) => e instanceof RepoInputError && e.code === code);

test('http(s) urls pass through unchanged', async () => {
  assert.strictEqual(await resolveRepoInput(' https://example.com/repo.json '), 'https://example.com/repo.json');
  assert.strictEqual(await resolveRepoInput('http://127.0.0.1:8080/r.json'), 'http://127.0.0.1:8080/r.json');
});

test('cloudstreamrepo:// and cs.repo wrappers are unwrapped', async () => {
  assert.strictEqual(await resolveRepoInput('cloudstreamrepo://example.com/r.json'), 'https://example.com/r.json');
  assert.strictEqual(await resolveRepoInput('https://cs.repo/?example.com/r.json'), 'https://example.com/r.json');
  assert.strictEqual(await resolveRepoInput('cloudstreamrepo://https://example.com/r.json'), 'https://example.com/r.json');
});

test('shortcode uses cutt.ly, does not follow redirects, returns Location', async () => {
  const f = fakeFetch({ location: 'https://raw.githubusercontent.com/me/repo/main/repo.json' });
  const url = await resolveRepoInput('mycode', { fetchImpl: f });
  assert.strictEqual(url, 'https://raw.githubusercontent.com/me/repo/main/repo.json');
  assert.strictEqual(f.calls[0].url, 'https://cutt.ly/mycode');
  assert.strictEqual(f.calls[0].opts.redirect, 'manual');
});

test('"!code" shortcodes use py.md without the bang', async () => {
  const f = fakeFetch({ location: 'https://example.com/repo.json' });
  assert.strictEqual(await resolveRepoInput('!abc_12', { fetchImpl: f }), 'https://example.com/repo.json');
  assert.strictEqual(f.calls[0].url, 'https://py.md/abc_12');
});

test('unknown shortcode: missing Location, service 404 page, bare domain', async () => {
  await rejectsWith(resolveRepoInput('nope', { fetchImpl: fakeFetch({ status: 200 }) }), 'not-found');
  await rejectsWith(resolveRepoInput('nope', { fetchImpl: fakeFetch({ location: 'https://cutt.ly/404' }) }), 'not-found');
  await rejectsWith(resolveRepoInput('nope', { fetchImpl: fakeFetch({ location: 'https://cutt.ly/' }) }), 'not-found');
  await rejectsWith(resolveRepoInput('!nope', { fetchImpl: fakeFetch({ location: 'https://py.md/404' }) }), 'not-found');
  await rejectsWith(resolveRepoInput('!nope', { fetchImpl: fakeFetch({ location: 'https://py.md' }) }), 'not-found');
  await rejectsWith(resolveRepoInput('!', { fetchImpl: fakeFetch({ location: 'https://x.test/r.json' }) }), 'not-found');
});

test('network failure or timeout is reported as unreachable', async () => {
  await rejectsWith(resolveRepoInput('code', { fetchImpl: fakeFetch({ throws: new Error('ENOTFOUND') }) }), 'unreachable');
});

test('a redirect to a non-http scheme is rejected', async () => {
  await rejectsWith(resolveRepoInput('evil', { fetchImpl: fakeFetch({ location: 'file:///etc/passwd' }) }), 'not-found');
  await rejectsWith(resolveRepoInput('evil', { fetchImpl: fakeFetch({ location: 'javascript:alert(1)' }) }), 'not-found');
});

test('a Location that stays on the shortcode service is never a repository', async () => {
  await rejectsWith(resolveRepoInput('x', { fetchImpl: fakeFetch({ location: '/somewhere' }) }), 'not-found');
  await rejectsWith(resolveRepoInput('x', { fetchImpl: fakeFetch({ location: 'https://cutt.ly/branded-domain-expired' }) }), 'not-found');
});

test('host/path without scheme gets https://; empty and garbage are rejected', async () => {
  assert.strictEqual(await resolveRepoInput('example.com/repo.json'), 'https://example.com/repo.json');
  await rejectsWith(resolveRepoInput('   '), 'empty');
  await rejectsWith(resolveRepoInput('two words'), 'invalid');
  await rejectsWith(resolveRepoInput('cloudstreamrepo://'), 'invalid');
});

test('plain-HTTP remote repositories are rejected; loopback stays allowed', async () => {
  await rejectsWith(resolveRepoInput('http://example.com/repo.json'), 'invalid');
  await rejectsWith(resolveRepoInput('cloudstreamrepo://http://example.com/r.json'), 'invalid');
  assert.strictEqual(await resolveRepoInput('http://localhost:8000/r.json'), 'http://localhost:8000/r.json');
  assert.strictEqual(await resolveRepoInput('http://[::1]:8080/r.json'), 'http://[::1]:8080/r.json');
});

test('a shortcode resolving to a plain-HTTP repository is rejected', async () => {
  const f = fakeFetch({ location: 'http://evil.example.com/repo.json' });
  await rejectsWith(resolveRepoInput('code', { fetchImpl: f }), 'invalid');
});
