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
//   the token compared in constant time against the PODCAST_TOKEN
//   secret. If the secret is unset the token routes never match → 404.
// - /pub/static/… is the only unauthenticated, tokenless prefix.
import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from 'jose';

export interface SiteEnv {
  EDITIONS: R2Bucket;
  TEAM_DOMAIN?: string;
  POLICY_AUD?: string;
  PODCAST_TOKEN?: string;
}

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

/** Does an If-Match / If-None-Match value match this object's etag ('*' matches any current representation)? */
function etagHeaderMatches(value: string, object: { etag: string; httpEtag: string }): boolean {
  return value
    .split(',')
    .map((t) => t.trim().replace(/^W\//, ''))
    .some((t) => t === '*' || t === object.httpEtag || t === object.etag);
}

/** Immutable caching only for hashed assets and MP3s; pages, feeds and JSON always revalidate. */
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

type Route = { kind: 'gated'; key: string } | { kind: 'public'; key: string } | { kind: 'not-found' };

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
    const secret = env.PODCAST_TOKEN;
    if (!secret || !constantTimeEqual(token, secret)) return { kind: 'not-found' };
    if (tail.startsWith('feeds/') && tail.length > 'feeds/'.length) return { kind: 'public', key: tail };
    if (tail.startsWith('audio/') && tail.length > 'audio/'.length) return { kind: 'public', key: tail };
    return { kind: 'not-found' };
  }
  if (pathname === '/') return { kind: 'gated', key: 'index.html' };
  const edition = EDITION_DATE_PATH.exec(pathname);
  if (edition) return { kind: 'gated', key: `editions/${edition[1]}/index.html` };
  const editionJson = EDITION_JSON_PATH.exec(pathname);
  if (editionJson) return { kind: 'gated', key: `editions/${editionJson[1]}.json` };
  if (pathname.startsWith('/editions/')) return { kind: 'not-found' };
  return { kind: 'gated', key: pathname.slice(1) };
}

/**
 * A single byte-range in the RFC 9110 grammar. Anything else — another
 * unit, several ranges, malformed specifiers — is not an unsatisfiable
 * range: the RFC says the server ignores such a header and serves the
 * full object.
 */
const SINGLE_RANGE = /^bytes=(\d+-\d*|-\d+)$/i;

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
  if (value.startsWith('"') || value.startsWith('W/"')) return etagHeaderMatches(value, head);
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

async function serveObject(request: Request, env: SiteEnv, key: string): Promise<Response> {
  const cacheControl = cacheControlFor(key);
  const head = request.method === 'HEAD';

  // Range handling (RFC 9110): only a grammatical single byte-range
  // whose If-Range (when present) still matches is handed to R2. That
  // narrowing is what makes "range requested but no range served"
  // below mean genuinely unsatisfiable (→ 416), never merely invalid.
  const rangeHeader = request.headers.get('Range');
  let rangeApplies = rangeHeader !== null && SINGLE_RANGE.test(rangeHeader.trim());
  if (rangeApplies && request.headers.has('If-Range')) {
    rangeApplies = await ifRangeMatches(request, env, key);
  }
  const rangeHeaders = rangeApplies ? request.headers : withoutRangeHeaders(request.headers);

  let object: R2ObjectBody | R2Object | null;
  try {
    object = await env.EDITIONS.get(key, { range: rangeHeaders, onlyIf: request.headers });
  } catch {
    // Real R2 throws on an unsatisfiable range; the fake (and the
    // documented semantics) surface it as a range-less object instead.
    // Either way the client answer is 416 — but the size is needed for
    // Content-Range, so fall back to a head lookup.
    const headObject = await env.EDITIONS.head(key).catch(() => null);
    if (!headObject) return plain(404, 'Not found', { cacheControl, head });
    return new Response(null, { status: 416, headers: withRangeHeaders(cacheControl, headObject.size) });
  }
  if (object === null) {
    // A null with an If-Match / If-Unmodified-Since header means that
    // precondition failed. With only If-None-Match / If-Modified-Since
    // (or no preconditions) the key simply misses: those conditions
    // cannot fail against a representation that does not exist.
    if (request.headers.has('If-Match') || request.headers.has('If-Unmodified-Since')) {
      return plain(412, 'Precondition failed', { cacheControl, head });
    }
    return plain(404, 'Not found', { cacheControl, head });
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
    const ifMatch = request.headers.get('If-Match');
    if (ifMatch && !etagHeaderMatches(ifMatch, object)) {
      return plain(412, 'Precondition failed', { cacheControl, head });
    }
    const ifUnmodifiedSince = request.headers.get('If-Unmodified-Since');
    if (
      ifUnmodifiedSince !== null &&
      !Number.isNaN(Date.parse(ifUnmodifiedSince)) &&
      object.uploaded.getTime() > Date.parse(ifUnmodifiedSince)
    ) {
      return plain(412, 'Precondition failed', { cacheControl, head });
    }
    const ifNoneMatch = request.headers.get('If-None-Match');
    const etagMatches = ifNoneMatch !== null && etagHeaderMatches(ifNoneMatch, object);
    const ifModifiedSince = request.headers.get('If-Modified-Since');
    const notModifiedByDate =
      ifModifiedSince !== null &&
      !Number.isNaN(Date.parse(ifModifiedSince)) &&
      object.uploaded.getTime() <= Date.parse(ifModifiedSince) + 999;
    if (etagMatches || notModifiedByDate) {
      return new Response(null, withSecurityHeaders({ status: 304, headers }, cacheControl));
    }
    return plain(412, 'Precondition failed', { cacheControl, head });
  }

  if (object.range) {
    const range = object.range;
    let offset = 0;
    let length = object.size;
    if ('suffix' in range) {
      length = Math.min(range.suffix, object.size);
      offset = object.size - length;
    } else {
      offset = range.offset ?? 0;
      length = range.length ?? object.size - offset;
    }
    if (offset >= object.size || length <= 0) {
      headers.set('Content-Range', `bytes */${object.size}`);
      return new Response(null, withSecurityHeaders({ status: 416, headers }, cacheControl));
    }
    const end = Math.min(offset + length, object.size) - 1;
    headers.set('Content-Range', `bytes ${offset}-${end}/${object.size}`);
    headers.set('Content-Length', String(end - offset + 1));
    return new Response(request.method === 'HEAD' ? null : object.body, {
      ...withSecurityHeaders({ status: 206, headers }, cacheControl),
    });
  }

  // A grammatical Range (with a matching or absent If-Range) that
  // produced no range on the object was unsatisfiable (R2 clamps
  // satisfiable ranges instead). Ignored ranges never reach this
  // branch — they were stripped before the get.
  if (rangeApplies) {
    headers.set('Content-Range', `bytes */${object.size}`);
    return new Response(null, withSecurityHeaders({ status: 416, headers }, cacheControl));
  }

  headers.set('Content-Length', String(object.size));
  return new Response(request.method === 'HEAD' ? null : object.body, {
    ...withSecurityHeaders({ status: 200, headers }, cacheControl),
  });
}

function withRangeHeaders(cacheControl: string, size: number): Headers {
  const headers = new Headers();
  headers.set('Content-Range', `bytes */${size}`);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value);
  headers.set('Accept-Ranges', 'bytes');
  headers.set('Cache-Control', cacheControl);
  return headers;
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
    return serveObject(request, env, route.key);
  };
}

const handler = createSiteHandler();

export default {
  fetch: handler,
};
