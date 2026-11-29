// Step 12: the published-edition site Worker. One entry file, no
// rendering, no database, no per-request computation beyond routing,
// the Access JWT check, the podcast-token check, and R2's own
// range/conditional handling.
//
// Fail closed, by construction:
// - Gated routes (everything outside /pub/) require a valid Cloudflare
//   Access JWT in the Cf-Access-Jwt-Assertion header, verified with jose
//   against the team's JWKS. Missing/invalid/expired → 403. If
//   TEAM_DOMAIN or POLICY_AUD is unset → 403 (never open, never crash).
// - /pub/<token>/… serves ONLY the feeds/ and audio/ key prefixes, with
//   the token compared in constant time against all valid PODCAST_TOKENS /
//   PODCAST_TOKEN secrets (rewriting __PODCAST_TOKEN__ in feeds/*.xml per
//   listener). If no valid secret is configured, token routes never match → 404.
// - /pub/static/… is the only unauthenticated, tokenless prefix.
import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from 'jose';

export interface SiteEnv {
  EDITIONS: R2Bucket;
  TEAM_DOMAIN?: string;
  POLICY_AUD?: string;
  PODCAST_TOKEN?: string;
  PODCAST_TOKENS?: string;
}

export const PODCAST_TOKEN_PLACEHOLDER = '__PODCAST_TOKEN__';

/** Resolves the key set for a team domain; injectable so tests can use a local JWKS offline. */
export type JwksResolver = (teamDomain: string) => JWTVerifyGetKey;

const remoteJwksCache = new Map<string, JWTVerifyGetKey>();
export const remoteJwksResolver: JwksResolver = (teamDomain) => {
  let jwks = remoteJwksCache.get(teamDomain);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(`https://${teamDomain}/cdn-cgi/access/certs`));
    remoteJwksCache.set(teamDomain, jwks);
  }
  return jwks;
};

const EDITION_DATE_PATH = /^\/editions\/(\d{4}-\d{2}-\d{2})\/$/;
const EDITION_JSON_PATH = /^\/editions\/(\d{4}-\d{2}-\d{2})\.json$/;
const EPISODE_JSON_PATH = /^\/episodes\/(\d{4}-\d{2}-\d{2})-(en|zh)\.json$/;
const SAFE_PODCAST_TOKEN = /^[A-Za-z0-9._~-]+$/;

/**
 * The path from the raw request URL, without the URL parser's
 * normalization: `new URL()` resolves dot segments — including the
 * percent-encoded spellings (`%2e%2e`) — before application code can
 * see them, which would silently remap a traversal attempt onto a
 * different key. workerd delivers the URL as the client sent it, so
 * the path is cut from the string here and checked after decoding.
 */
function rawPathname(url: string): string {
  const schemeEnd = url.indexOf('://');
  const pathStart = schemeEnd === -1 ? -1 : url.indexOf('/', schemeEnd + 3);
  if (pathStart === -1) return '/';
  const rest = url.slice(pathStart);
  const queryStart = rest.search(/[?#]/);
  return queryStart === -1 ? rest : rest.slice(0, queryStart);
}

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self'; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
};

function withSecurityHeaders(init: ResponseInit, cacheControl?: string): ResponseInit {
  const headers = new Headers(init.headers);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value);
  headers.set('Accept-Ranges', 'bytes');
  if (cacheControl) headers.set('Cache-Control', cacheControl);
  return { ...init, headers };
}

function plain(
  status: number,
  text: string,
  opts: { cacheControl?: string; head?: boolean; headers?: Record<string, string> } = {},
): Response {
  return new Response(
    opts.head ? null : text,
    withSecurityHeaders(
      { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', ...opts.headers } },
      opts.cacheControl ?? 'no-cache',
    ),
  );
}

/** The entity tags listed in an If-Match / If-None-Match / If-Range value. */
function listedEtags(value: string): string[] {
  return value
    .split(',')
    .map((t) => t.trim())
    .filter((t) => t !== '');
}

function isCurrentEtag(tag: string, object: { etag: string; httpEtag: string }): boolean {
  return tag === object.httpEtag || tag === object.etag;
}

/**
 * Weak comparison (RFC 9110 §8.8.3.2): `W/` is ignored. Only
 * If-None-Match uses it; '*' matches any current representation.
 */
function etagMatchesWeak(value: string, object: { etag: string; httpEtag: string }): boolean {
  return listedEtags(value).some((t) => t === '*' || isCurrentEtag(t.replace(/^W\//, ''), object));
}

/**
 * Strong comparison, required for If-Match and If-Range: a weak tag
 * never matches, even when its opaque value equals the current etag.
 */
function etagMatchesStrong(value: string, object: { etag: string; httpEtag: string }): boolean {
  return listedEtags(value).some((t) => t === '*' || (!t.startsWith('W/') && isCurrentEtag(t, object)));
}

/**
 * Immutable caching only for hashed assets and MP3s; pages, feeds and
 * JSON always revalidate. Applied to 200/206/304 only: every error
 * answer is `no-cache`, so a 404 for a not-yet-uploaded MP3 is never
 * cached for a year, and a right-token miss looks exactly like a
 * wrong-token miss.
 */
function cacheControlFor(key: string): string {
  if (key.startsWith('assets/') || key.toLowerCase().endsWith('.mp3')) {
    return 'public, max-age=31536000, immutable';
  }
  return 'no-cache';
}

/** Constant-time string comparison (lengths are compared first; token length is not treated as secret-bearing here beyond that). */
export function constantTimeEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);
  let diff = aBytes.length ^ bBytes.length;
  const max = Math.max(aBytes.length, bBytes.length);
  for (let i = 0; i < max; i++) {
    diff |= (aBytes[i % Math.max(aBytes.length, 1)] ?? 0) ^ (bBytes[i % Math.max(bBytes.length, 1)] ?? 0);
  }
  return diff === 0;
}

async function isAccessValid(request: Request, env: SiteEnv, resolveJwks: JwksResolver): Promise<boolean> {
  const teamDomain = env.TEAM_DOMAIN;
  const audience = env.POLICY_AUD;
  if (!teamDomain || !audience) return false;
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!token) return false;
  try {
    await jwtVerify(token, resolveJwks(teamDomain), {
      issuer: `https://${teamDomain}`,
      audience,
    });
    return true;
  } catch {
    return false;
  }
}

type Route =
  | { kind: 'gated'; key: string }
  | { kind: 'public'; key: string; listenerToken?: string }
  | { kind: 'not-found' };

function parseConfiguredPodcastTokens(env: SiteEnv): string[] {
  const candidates = [...(env.PODCAST_TOKENS?.split(',') ?? []), ...(env.PODCAST_TOKEN ? [env.PODCAST_TOKEN] : [])];
  const seen = new Set<string>();
  const valid: string[] = [];
  for (const raw of candidates) {
    const trimmed = raw.trim();
    if (trimmed !== '' && SAFE_PODCAST_TOKEN.test(trimmed) && !seen.has(trimmed)) {
      seen.add(trimmed);
      valid.push(trimmed);
    }
  }
  return valid;
}

/**
 * Maps a decoded pathname to an R2 key and its auth class. The token
 * route can only ever produce feeds/ or audio/ keys, by construction:
 * the rest of the path is appended to one of those two fixed prefixes.
 */
function routeFor(pathname: string, env: SiteEnv): Route {
  if (pathname === '/pub/static' || pathname.startsWith('/pub/static/')) {
    const rest = pathname.slice('/pub/static/'.length);
    if (rest === '') return { kind: 'not-found' };
    return { kind: 'public', key: `pub/static/${rest}` };
  }
  if (pathname.startsWith('/pub/')) {
    const rest = pathname.slice('/pub/'.length);
    const slash = rest.indexOf('/');
    if (slash <= 0) return { kind: 'not-found' };
    const token = rest.slice(0, slash);
    const tail = rest.slice(slash + 1);
    const configuredTokens = parseConfiguredPodcastTokens(env);
    if (configuredTokens.length === 0) return { kind: 'not-found' };
    let matched: string | null = null;
    for (const secret of configuredTokens) {
      if (constantTimeEqual(token, secret)) matched = token;
    }
    if (matched === null) return { kind: 'not-found' };
    if (tail.startsWith('feeds/') && tail.length > 'feeds/'.length) {
      return { kind: 'public', key: tail, listenerToken: matched };
    }
    if (tail.startsWith('audio/') && tail.length > 'audio/'.length) return { kind: 'public', key: tail };
    return { kind: 'not-found' };
  }
  if (pathname === '/') return { kind: 'gated', key: 'index.html' };
  const edition = EDITION_DATE_PATH.exec(pathname);
  if (edition) return { kind: 'gated', key: `editions/${edition[1]}/index.html` };
  const editionJson = EDITION_JSON_PATH.exec(pathname);
  if (editionJson) return { kind: 'gated', key: `editions/${editionJson[1]}.json` };
  if (pathname.startsWith('/editions/')) return { kind: 'not-found' };
  const episodeJson = EPISODE_JSON_PATH.exec(pathname);
  if (episodeJson) return { kind: 'gated', key: `episodes/${episodeJson[1]}-${episodeJson[2]}.json` };
  if (pathname.startsWith('/episodes/')) return { kind: 'not-found' };
  return { kind: 'gated', key: pathname.slice(1) };
}

/** A single byte-range: `first-[last]`, or the final `suffix` bytes. */
type ByteRange = { first: number; last?: number } | { suffix: number };

/**
 * Parses a single byte-range in the RFC 9110 grammar (§14.1.1).
 * Anything else — another unit, several ranges, malformed specifiers,
 * or `last < first` (e.g. `bytes=5-3`, invalid per §14.1.1) — is null:
 * not an unsatisfiable range but an invalid one, which the server
 * ignores and answers with the full object (§14.2).
 */
function parseSingleRange(value: string): ByteRange | null {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value.trim());
  if (!match) return null;
  const [, first, last] = match;
  if (first === '' && last === '') return null;
  if (first === '') return { suffix: Number(last) };
  if (last === '') return { first: Number(first) };
  if (Number(last) < Number(first)) return null;
  return { first: Number(first), last: Number(last) };
}

/** §14.1.1: satisfiable when the first byte exists, or for a non-zero suffix of a non-empty object. */
function isSatisfiable(range: ByteRange, size: number): boolean {
  return 'suffix' in range ? range.suffix > 0 && size > 0 : range.first < size;
}

function rangeNotSatisfiable(size: number): Response {
  return new Response(
    null,
    withSecurityHeaders({ status: 416, headers: { 'Content-Range': `bytes */${size}` } }, 'no-cache'),
  );
}

/**
 * Whether the request's If-Range validator still matches the object:
 * an etag form must match the current etag; a date form must not
 * precede the object's upload. An unparseable If-Range value is itself
 * ignored (the range applies), per RFC 9110.
 */
async function ifRangeMatches(request: Request, env: SiteEnv, key: string): Promise<boolean> {
  const value = request.headers.get('If-Range')?.trim();
  if (!value) return true;
  const head = await env.EDITIONS.head(key).catch(() => null);
  if (!head) return true; // a missing key surfaces through the get below; the range decision is moot there
  // An entity-tag If-Range uses strong comparison: a weak tag never
  // matches, so the range is ignored and the full object is served.
  if (value.startsWith('"') || value.startsWith('W/"')) return etagMatchesStrong(value, head);
  const since = Date.parse(value);
  if (Number.isNaN(since)) return true;
  return head.uploaded.getTime() <= since + 999;
}

/** The request headers with Range and If-Range removed — how an ignored range is "not sent" to R2. */
function withoutRangeHeaders(headers: Headers): Headers {
  const copy = new Headers(headers);
  copy.delete('Range');
  copy.delete('If-Range');
  return copy;
}

async function serveObject(request: Request, env: SiteEnv, key: string, listenerToken?: string): Promise<Response> {
  const cacheControl = cacheControlFor(key);
  const head = request.method === 'HEAD';
  // Every error answer below is no-cache (cacheControlFor's comment).
  const fail = (status: number, text: string) => plain(status, text, { head });

  // Range handling (RFC 9110): only a valid single byte-range whose
  // If-Range (when present) still matches is handed to R2. That
  // narrowing is what makes "range requested but no range served"
  // below mean genuinely unsatisfiable (→ 416), never merely invalid.
  const rangeHeader = request.headers.get('Range');
  let range = rangeHeader === null ? null : parseSingleRange(rangeHeader);
  if (range && request.headers.has('If-Range') && !(await ifRangeMatches(request, env, key))) {
    range = null;
  }
  const rangeHeaders = range ? request.headers : withoutRangeHeaders(request.headers);

  // If-Match needs strong comparison. Only its strong tags go to R2, so
  // the answer does not depend on how R2 compares a weak one; a list
  // with no strong tag can never match (→ 412).
  const onlyIf = new Headers(request.headers);
  const ifMatch = request.headers.get('If-Match');
  if (ifMatch !== null) {
    const strong = listedEtags(ifMatch).filter((t) => !t.startsWith('W/'));
    if (strong.length === 0) return fail(412, 'Precondition failed');
    onlyIf.set('If-Match', strong.join(', '));
  }

  let object: R2ObjectBody | R2Object | null;
  try {
    object = await env.EDITIONS.get(key, { range: rangeHeaders, onlyIf });
  } catch (err) {
    // Real R2 throws on an unsatisfiable range (the fake, like the
    // documented semantics, returns a range-less object instead). 416
    // only when a range was applied and really is unsatisfiable for
    // this object — podcast clients read 416 as end-of-file, so any
    // other failure (transient, internal) is a 500.
    if (range) {
      const current = await env.EDITIONS.head(key).catch(() => undefined);
      if (current === null) return fail(404, 'Not found');
      if (current && !isSatisfiable(range, current.size)) return rangeNotSatisfiable(current.size);
    }
    console.error(`R2 get failed for ${key}`, err);
    return fail(500, 'Storage error');
  }
  if (object === null) {
    // A null with an If-Match / If-Unmodified-Since header means that
    // precondition failed. With only If-None-Match / If-Modified-Since
    // (or no preconditions) the key simply misses: those conditions
    // cannot fail against a representation that does not exist.
    if (ifMatch !== null || request.headers.has('If-Unmodified-Since')) {
      return fail(412, 'Precondition failed');
    }
    return fail(404, 'Not found');
  }

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/octet-stream');
  headers.set('ETag', object.httpEtag);

  if (!('body' in object)) {
    // R2 returns a body-less object when an onlyIf condition fails.
    // Precedence (RFC 9110 §13.2.2): If-Match and If-Unmodified-Since
    // are evaluated before If-None-Match / If-Modified-Since, so their
    // failure is a 412 even when a not-modified condition also holds.
    if (ifMatch !== null && !etagMatchesStrong(ifMatch, object)) {
      return fail(412, 'Precondition failed');
    }
    const ifUnmodifiedSince = request.headers.get('If-Unmodified-Since');
    if (
      ifUnmodifiedSince !== null &&
      !Number.isNaN(Date.parse(ifUnmodifiedSince)) &&
      object.uploaded.getTime() > Date.parse(ifUnmodifiedSince)
    ) {
      return fail(412, 'Precondition failed');
    }
    const ifNoneMatch = request.headers.get('If-None-Match');
    const etagMatches = ifNoneMatch !== null && etagMatchesWeak(ifNoneMatch, object);
    const ifModifiedSince = request.headers.get('If-Modified-Since');
    const notModifiedByDate =
      ifModifiedSince !== null &&
      !Number.isNaN(Date.parse(ifModifiedSince)) &&
      object.uploaded.getTime() <= Date.parse(ifModifiedSince) + 999;
    if (etagMatches || notModifiedByDate) {
      return new Response(null, withSecurityHeaders({ status: 304, headers }, cacheControl));
    }
    return fail(412, 'Precondition failed');
  }

  if (object.range) {
    const served = object.range;
    let offset = 0;
    let length = object.size;
    if ('suffix' in served) {
      length = Math.min(served.suffix, object.size);
      offset = object.size - length;
    } else {
      offset = served.offset ?? 0;
      length = served.length ?? object.size - offset;
    }
    if (offset >= object.size || length <= 0) return rangeNotSatisfiable(object.size);
    const end = Math.min(offset + length, object.size) - 1;
    headers.set('Content-Range', `bytes ${offset}-${end}/${object.size}`);
    headers.set('Content-Length', String(end - offset + 1));
    return new Response(head ? null : object.body, withSecurityHeaders({ status: 206, headers }, cacheControl));
  }

  // A valid Range (with a matching or absent If-Range) that produced no
  // range on the object was unsatisfiable (R2 clamps satisfiable ranges
  // instead). Ignored ranges never reach this branch — they were
  // stripped before the get.
  if (range) return rangeNotSatisfiable(object.size);

  if (listenerToken !== undefined && key.startsWith('feeds/') && key.endsWith('.xml')) {
    const rewritten = (await object.text()).replaceAll(PODCAST_TOKEN_PLACEHOLDER, listenerToken);
    const rewrittenBytes = new TextEncoder().encode(rewritten);
    headers.set('Content-Length', String(rewrittenBytes.byteLength));
    return new Response(head ? null : rewrittenBytes, withSecurityHeaders({ status: 200, headers }, cacheControl));
  }

  headers.set('Content-Length', String(object.size));
  return new Response(head ? null : object.body, withSecurityHeaders({ status: 200, headers }, cacheControl));
}

export function createSiteHandler(resolveJwks: JwksResolver = remoteJwksResolver) {
  return async (request: Request, env: SiteEnv): Promise<Response> => {
    const head = request.method === 'HEAD';
    if (request.method !== 'GET' && !head) {
      return plain(405, 'Method not allowed', { headers: { Allow: 'GET, HEAD' } });
    }
    let pathname: string;
    try {
      pathname = decodeURIComponent(rawPathname(request.url));
    } catch {
      return plain(404, 'Not found', { head });
    }
    if (pathname.includes('..')) return plain(404, 'Not found', { head });

    const route = routeFor(pathname, env);
    if (route.kind === 'not-found') return plain(404, 'Not found', { head });
    if (route.kind === 'gated' && !(await isAccessValid(request, env, resolveJwks))) {
      return plain(403, 'Forbidden', { head });
    }
    return serveObject(request, env, route.key, route.kind === 'public' ? route.listenerToken : undefined);
  };
}

const handler = createSiteHandler();

export default {
  fetch: handler,
};
