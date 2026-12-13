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

class RepoInputError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'RepoInputError';
    this.code = code; // empty | invalid | not-found | unreachable
  }
}

function isHttpUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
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
  if (!isHttpUrl(absolute)) throw notFound(); // never accept file:, javascript:, …
  // Unknown or expired codes bounce to the service's own pages (404, home page,
  // "branded domain expired", …). A real repository is always on another host.
  if (new URL(absolute).host === new URL(service).host) throw notFound();
  return absolute;
}

async function resolveRepoInput(input, options = {}) {
  const fixed = String(input == null ? '' : input).trim();
  if (!fixed) throw new RepoInputError('empty', 'Enter a repository URL or shortcode');
  // before the generic http check: https://cs.repo/?… is a wrapper, not a repository
  if (PREFIX_RE.test(fixed)) {
    const rest = fixed.replace(PREFIX_RE, '').trim();
    if (!rest) throw new RepoInputError('invalid', 'Not a valid repository address');
    return /^https?:\/\//i.test(rest) ? rest : `https://${rest.replace(/^\/+/, '')}`;
  }
  if (/^https?:\/\//i.test(fixed)) return fixed;
  if (SHORTCODE_RE.test(fixed)) return lookupShortcode(fixed, options);
  if (/[./]/.test(fixed) && !/\s/.test(fixed)) return normalizeRepoUrl(fixed); // host/path without scheme
  throw new RepoInputError('invalid', 'Not a valid repository address');
}

module.exports = { resolveRepoInput, lookupShortcode, RepoInputError };
