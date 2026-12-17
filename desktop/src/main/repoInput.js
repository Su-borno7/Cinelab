'use strict';
/**
 * Cinelab — turns whatever the user typed into the "add repository" box into a
 * repository URL. Mirrors the Android app's RepositoryManager.parseRepoUrl:
 *
 *   https://…/repo.json            used as is
 *   cloudstreamrepo://host/path    prefix stripped, https:// added
 *   https://cs.repo/?host/path     prefix stripped, https:// added
 *   mycode                         shortcode -> https://cutt.ly/mycode  (redirect Location)
 *   !mycode                        shortcode -> https://py.md/mycode    (redirect Location)
 *   host/path/repo.json            lenient: https:// is added
 *
 * Shortcode services answer with an HTTP redirect; the redirect is NOT followed,
 * its Location header is the repository URL.
 */
const { normalizeRepoUrl, DESKTOP_UA } = require('./http');
const SHORTCODE_RE = /^[a-zA-Z0-9!_-]+$/;
const PREFIX_RE = /^(?:cloudstreamrepo:\/\/|https:\/\/cs\.repo\/\??)/i;
const SHORTCODE_TIMEOUT_MS = 10000;

/**
 * Repository manifests MUST come over HTTPS — a plaintext manifest has no root
 * of trust (the sha256 fileHashes it publishes are only meaningful if the
 * manifest itself is authentic). Loopback HTTP stays allowed for local
 * development and tests. Everything else is rejected.
 */
function isLoopbackHost(host) {
  const h = String(host || '').toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]' || h.endsWith('.localhost');
}
function isAllowedRepoUrl(value) {
  try {
    const u = new URL(value);
    if (u.protocol === 'https:') return true;
    if (u.protocol === 'http:') return isLoopbackHost(u.hostname);
    return false;
  } catch {
    return false;
  }
}

class RepoInputError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'RepoInputError';
    this.code = code; // empty | invalid | not-found | unreachable
  }
}

/** Resolve a shortcode through its redirect service. Returns the target URL. */
async function lookupShortcode(code, { fetchImpl = fetch, timeout = SHORTCODE_TIMEOUT_MS } = {}) {
  const viaPyMd = code.startsWith('!');
  const service = viaPyMd ? 'https://py.md' : 'https://cutt.ly';
  const key = viaPyMd ? code.slice(1) : code;
  const notFound = () => new RepoInputError('not-found', 'Shortcode not found');
  if (!key) throw notFound();
  let res;
  try {
    res = await fetchImpl(`${service}/${encodeURIComponent(key)}`, {
      redirect: 'manual', // we want the Location header, not the page behind it
      headers: { 'User-Agent': DESKTOP_UA, Accept: '*/*' },
      signal: AbortSignal.timeout(timeout),
    });
  } catch {
    throw new RepoInputError('unreachable', 'Could not reach the shortcode service');
  }
  try { if (res.body && res.body.cancel) await res.body.cancel(); } catch { /* ignore */ }
  const location = res.headers && typeof res.headers.get === 'function' ? res.headers.get('location') : null;
  if (!location) throw notFound();
  let absolute;
  try { absolute = new URL(location, service).href; } catch { throw notFound(); }
  let parsed = null;
  try { parsed = new URL(absolute); } catch { parsed = null; }
  if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) throw notFound(); // never accept file:, javascript:, …
  if (!isAllowedRepoUrl(absolute)) {
    throw new RepoInputError('invalid', 'Shortcode points at a plain-HTTP repository — repositories must use HTTPS');
  }
  // Unknown or expired codes bounce to the service's own pages (404, home page,
  // "branded domain expired", …). A real repository is always on another host.
  if (new URL(absolute).host === new URL(service).host) throw notFound();
  return absolute;
}

async function resolveRepoInput(input, options = {}) {
  const fixed = String(input == null ? '' : input).trim();
  if (!fixed) throw new RepoInputError('empty', 'Enter a repository URL or shortcode');
  // before the generic http check: https://cs.repo/?… is a wrapper, not a repository
  let out = null;
  if (PREFIX_RE.test(fixed)) {
    const rest = fixed.replace(PREFIX_RE, '').trim();
    if (!rest) throw new RepoInputError('invalid', 'Not a valid repository address');
    out = /^https?:\/\//i.test(rest) ? rest : `https://${rest.replace(/^\/+/, '')}`;
  } else if (/^https?:\/\//i.test(fixed)) {
    out = fixed;
  } else if (SHORTCODE_RE.test(fixed)) {
    out = await lookupShortcode(fixed, options);
  } else if (/[./]/.test(fixed) && !/\s/.test(fixed)) {
    out = normalizeRepoUrl(fixed); // host/path without scheme
  } else {
    throw new RepoInputError('invalid', 'Not a valid repository address');
  }
  if (!isAllowedRepoUrl(out)) {
    throw new RepoInputError('invalid', 'Repositories must use HTTPS (plain HTTP is only allowed on localhost)');
  }
  return out;
}

module.exports = { resolveRepoInput, lookupShortcode, RepoInputError, isAllowedRepoUrl };
