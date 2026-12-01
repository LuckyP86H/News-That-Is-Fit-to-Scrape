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
//   the token compared in constant time against every listener token (the
//   PODCAST_TOKEN and PODCAST_TOKENS secrets). With neither secret set the
//   token routes never match → 404.
// - /pub/static/… is the only unauthenticated, tokenless prefix.
// - Feeds are served on the token route only, never behind Access: they are
//   stored with placeholders that are filled in per request with this site's
//   origin and the requesting listener's token.
import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from 'jose';

export interface SiteEnv {
  EDITIONS: R2Bucket;
  TEAM_DOMAIN?: string;
  POLICY_AUD?: string;
  /**
   * A single listener token: the original secret, still honoured. Once every
   * listener has an entry in PODCAST_TOKENS, delete it (`wrangler secret delete
   * PODCAST_TOKEN`): while it is set, its holder is still admitted.
   */
  PODCAST_TOKEN?: string;
  /**
   * One token per listener (design Section 5.5), as a JSON object of name to
   * token: {"paul":"<random>","friend":"<random>"}. The name is only a label
   * for the owner. Removing an entry revokes that listener alone. Set it with
   * `wrangler secret put PODCAST_TOKENS`. A value that is not such an object
   * admits nobody through this secret.
   */
  PODCAST_TOKENS?: string;
}

/** The placeholders in stored feeds; the same strings as @newsroom/core's (a test keeps them equal). */
export const FEED_ORIGIN_PLACEHOLDER = '__SITE_ORIGIN__';
export const FEED_TOKEN_PLACEHOLDER = '__LISTENER_TOKEN__';

/** Every token that currently admits a listener. */
export function listenerTokens(env: SiteEnv): string[] {
  const tokens: string[] = [];
  if (env.PODCAST_TOKEN) tokens.push(env.PODCAST_TOKEN);
  if (env.PODCAST_TOKENS) {
    let listed: unknown;
    try {
      listed = JSON.parse(env.PODCAST_TOKENS);
    } catch {
      listed = undefined;
    }
    if (typeof listed === 'object' && listed !== null && !Array.isArray(listed)) {
      for (const token of Object.values(listed)) {
        if (typeof token === 'string' && token !== '') tokens.push(token);
      }
    } else {
      // Never log the value: it is a secret.
      console.error('PODCAST_TOKENS is not a JSON object of name to token; ignoring it');
    }
  }
  return tokens;
}

/** Compares with every token, never stopping at the first match. */
function isListenerToken(candidate: string, env: SiteEnv): boolean {
  let matched = false;
  for (const token of listenerTokens(env)) matched = constantTimeEqual(candidate, token) || matched;
  return matched;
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
  | { kind: 'public'; key: string }
  | { kind: 'feed'; key: string; token: string }
  | { kind: 'not-found' };

/**
 * Maps a path to an R2 key and its auth class, from the decoded pathname and,
 * for the token route, the raw one: the token is one raw path segment, decoded
 * on its own, so a token containing "/" (sent as %2F) stays whole. The token
 * route can only ever produce feeds/ or audio/ keys, by construction: the rest
 * of the path is appended to one of those two fixed prefixes.
 */
function routeFor(pathname: string, raw: string, env: SiteEnv): Route {
  if (pathname === '/pub/static' || pathname.startsWith('/pub/static/')) {
    const rest = pathname.slice('/pub/static/'.length);
    if (rest === '') return { kind: 'not-found' };
    return { kind: 'public', key: `pub/static/${rest}` };
  }
  if (pathname.startsWith('/pub/')) {
    // The whole path decoded already, so each segment decodes too.
    const [, prefix = '', encodedToken = '', ...rest] = raw.split('/');
    const token = decodeURIComponent(encodedToken);
    if (decodeURIComponent(prefix) !== 'pub' || token === '' || rest.length === 0) return { kind: 'not-found' };
    const tail = rest.map(decodeURIComponent).join('/');
    if (!isListenerToken(token, env)) return { kind: 'not-found' };
    if (tail.startsWith('feeds/') && tail.length > 'feeds/'.length) return { kind: 'feed', key: tail, token };
    if (tail.startsWith('audio/') && tail.length > 'audio/'.length) return { kind: 'public', key: tail };
    return { kind: 'not-found' };
  }
  if (pathname === '/') return { kind: 'gated', key: 'index.html' };
  const edition = EDITION_DATE_PATH.exec(pathname);
  if (edition) return { kind: 'gated', key: `editions/${edition[1]}/index.html` };
  const editionJson = EDITION_JSON_PATH.exec(pathname);
  if (editionJson) return { kind: 'gated', key: `editions/${editionJson[1]}.json` };
  if (pathname.startsWith('/editions/')) return { kind: 'not-found' };
  const key = pathname.slice(1);
  // A stored feed is a template for the token route; it has no gated form.
  if (key === 'feeds' || key.startsWith('feeds/')) return { kind: 'not-found' };
  return { kind: 'gated', key };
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

/** The first and last byte a range selects from `size` bytes, clamped to them; null when it selects none. */
function selectedBytes(range: ByteRange, size: number): { first: number; last: number } | null {
  if (!isSatisfiable(range, size)) return null;
  if ('suffix' in range) return { first: Math.max(0, size - range.suffix), last: size - 1 };
  return { first: range.first, last: Math.min(range.last ?? size - 1, size - 1) };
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

async function serveObject(request: Request, env: SiteEnv, key: string): Promise<Response> {
  const cacheControl = cacheControlFor(key);
  const head = request.method === 'HEAD';
  // Every error answer below is no-cache (cacheControlFor's comment).
  const fail = (status: number, text: string) => plain(status, text, { head });

  // Range handling (RFC 9110): only a valid single byte-range whose
  // If-Range (when present) still matches is handed to R2; any other
  // Range header is ignored and the whole file served (200). So every
  // range below was parsed here, and its satisfiability decides 206 or 416.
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
    // Real R2 throws on an unsatisfiable range (seen live for a first
    // byte at or past the size, and for bytes=-0); the fakes return the
    // object instead. 416 only when a range was applied and really is
    // unsatisfiable for this object — podcast clients read 416 as
    // end-of-file, so any other failure (transient, internal) is a 500.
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

  // A 206 answers only a range this handler parsed and sent to R2, and its
  // Content-Range is worked out from that range and the object's size. It is
  // never read from `object.range`: real R2 reports a range on every object,
  // ranged get or not, with its unused fields present but undefined. Reading
  // it once answered every file with "206, Content-Range: bytes NaN-NaN/<size>",
  // which browsers accept for pages and refuse for audio. Ignored ranges never
  // get here: they were stripped before the get.
  if (range) {
    const selected = selectedBytes(range, object.size);
    // Unsatisfiable: real R2 throws (handled above); the fakes return the object.
    if (!selected) return rangeNotSatisfiable(object.size);
    headers.set('Content-Range', `bytes ${selected.first}-${selected.last}/${object.size}`);
    headers.set('Content-Length', String(selected.last - selected.first + 1));
    return new Response(head ? null : object.body, withSecurityHeaders({ status: 206, headers }, cacheControl));
  }

  headers.set('Content-Length', String(object.size));
  return new Response(head ? null : object.body, withSecurityHeaders({ status: 200, headers }, cacheControl));
}

async function shortDigest(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest, 0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * A feed, filled in for one listener. The bytes differ from the stored object,
 * so length, ranges, preconditions and the ETag are all computed from the
 * filled-in document: the ETag names the stored version and, through a digest,
 * the origin and token, so two listeners never share one.
 */
async function serveFeed(request: Request, env: SiteEnv, key: string, token: string): Promise<Response> {
  const head = request.method === 'HEAD';
  const fail = (status: number, text: string) => plain(status, text, { head });
  let stored: R2ObjectBody | null;
  let template: string;
  try {
    stored = await env.EDITIONS.get(key);
    template = stored ? await stored.text() : '';
  } catch (err) {
    console.error(`R2 get failed for ${key}`, err);
    return fail(500, 'Storage error');
  }
  const ifMatch = request.headers.get('If-Match');
  if (stored === null) return ifMatch === null ? fail(404, 'Not found') : fail(412, 'Precondition failed');

  const origin = new URL(request.url).origin;
  // Percent-encoded, with the apostrophe too, so the token is inert in XML text and attributes.
  const urlToken = encodeURIComponent(token).replace(/'/g, '%27');
  const body = new TextEncoder().encode(
    template.replaceAll(FEED_ORIGIN_PLACEHOLDER, () => origin).replaceAll(FEED_TOKEN_PLACEHOLDER, () => urlToken),
  );
  const etag = `${stored.etag}-${await shortDigest(`${origin}\n${token}`)}`;
  const current = { etag, httpEtag: `"${etag}"` };

  const headers = new Headers();
  stored.writeHttpMetadata(headers);
  if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/rss+xml; charset=utf-8');
  headers.set('ETag', current.httpEtag);
  // These bytes carry one listener's token: no shared cache may keep them.
  const cacheControl = 'private, no-cache';

  const modifiedSince = (name: string): boolean | undefined => {
    const since = Date.parse(request.headers.get(name) ?? '');
    return Number.isNaN(since) ? undefined : stored.uploaded.getTime() > since + 999;
  };
  if (ifMatch !== null ? !etagMatchesStrong(ifMatch, current) : modifiedSince('If-Unmodified-Since') === true) {
    return fail(412, 'Precondition failed');
  }
  const ifNoneMatch = request.headers.get('If-None-Match');
  if (ifNoneMatch !== null ? etagMatchesWeak(ifNoneMatch, current) : modifiedSince('If-Modified-Since') === false) {
    return new Response(null, withSecurityHeaders({ status: 304, headers }, cacheControl));
  }

  const rangeHeader = request.headers.get('Range');
  const ifRange = request.headers.get('If-Range');
  // Only an entity tag can vouch for these bytes: a date says nothing about the token.
  const range =
    rangeHeader !== null && (ifRange === null || etagMatchesStrong(ifRange, current))
      ? parseSingleRange(rangeHeader)
      : null;
  if (range) {
    const selected = selectedBytes(range, body.length);
    if (!selected) return rangeNotSatisfiable(body.length);
    const { first, last } = selected;
    headers.set('Content-Range', `bytes ${first}-${last}/${body.length}`);
    headers.set('Content-Length', String(last - first + 1));
    return new Response(
      head ? null : body.slice(first, last + 1),
      withSecurityHeaders({ status: 206, headers }, cacheControl),
    );
  }
  headers.set('Content-Length', String(body.length));
  return new Response(head ? null : body, withSecurityHeaders({ status: 200, headers }, cacheControl));
}

export function createSiteHandler(resolveJwks: JwksResolver = remoteJwksResolver) {
  return async (request: Request, env: SiteEnv): Promise<Response> => {
    const head = request.method === 'HEAD';
    if (request.method !== 'GET' && !head) {
      return plain(405, 'Method not allowed', { headers: { Allow: 'GET, HEAD' } });
    }
    const raw = rawPathname(request.url);
    let pathname: string;
    try {
      pathname = decodeURIComponent(raw);
    } catch {
      return plain(404, 'Not found', { head });
    }
    if (pathname.includes('..')) return plain(404, 'Not found', { head });

    const route = routeFor(pathname, raw, env);
    if (route.kind === 'not-found') return plain(404, 'Not found', { head });
    if (route.kind === 'gated' && !(await isAccessValid(request, env, resolveJwks))) {
      return plain(403, 'Forbidden', { head });
    }
    if (route.kind === 'feed') return serveFeed(request, env, route.key, route.token);
    return serveObject(request, env, route.key);
  };
}

const handler = createSiteHandler();

export default {
  fetch: handler,
};
