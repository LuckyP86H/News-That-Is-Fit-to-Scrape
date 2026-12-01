import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { describe, expect, test, vi } from 'vitest';
import * as core from '../../../packages/core/src/episode.ts';
import {
  createSiteHandler,
  FEED_ORIGIN_PLACEHOLDER,
  FEED_TOKEN_PLACEHOLDER,
  listenerTokens,
  type SiteEnv,
} from '../src/index.ts';

// Offline tests: a locally generated RS256 key pair stands in for the
// Cloudflare Access team JWKS, and an in-memory bucket emulates R2's
// get-with-range/onlyIf semantics (headers in, parsed range/conditions
// applied, body-less object when a condition fails, null when a hard
// precondition fails). Fake values only — no real domain, AUD or token.

const TEAM_DOMAIN = 'example-team.cloudflareaccess.com';
const POLICY_AUD = 'fake-policy-aud-for-tests';
const PODCAST_TOKEN = 'fake-podcast-token-for-tests';

const { publicKey, privateKey } = await generateKeyPair('RS256');
const jwk = await exportJWK(publicKey);
jwk.kid = 'test-key-1';
const localJwks = createLocalJWKSet({ keys: [jwk] });
const handler = createSiteHandler(() => localJwks);

async function accessJwt(overrides: { expiresIn?: string; audience?: string } = {}): Promise<string> {
  return new SignJWT({ email: 'reader@example.com' })
    .setProtectedHeader({ alg: 'RS256', kid: 'test-key-1' })
    .setIssuer(`https://${TEAM_DOMAIN}`)
    .setAudience(overrides.audience ?? POLICY_AUD)
    .setIssuedAt()
    .setExpirationTime(overrides.expiresIn ?? '1h')
    .sign(privateKey);
}

interface StoredObject {
  body: Uint8Array;
  contentType: string;
  etag: string;
  uploaded: Date;
}

function parseRangeHeader(
  value: string,
  size: number,
): { offset?: number; length?: number; suffix?: number } | 'unsatisfiable' | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(value.trim());
  if (!match) return null;
  const [, start, end] = match;
  if (start === '' && end === '') return null;
  if (start === '') {
    const suffix = Number(end);
    if (suffix <= 0) return 'unsatisfiable';
    return { suffix };
  }
  const offset = Number(start);
  if (offset >= size) return 'unsatisfiable';
  if (end === '') return { offset };
  const last = Number(end);
  if (last < offset) return 'unsatisfiable';
  return { offset, length: Math.min(last, size - 1) - offset + 1 };
}

function etagHeaderMatches(value: string, etag: string): boolean {
  return value
    .split(',')
    .map((t) => t.trim().replace(/^W\//, ''))
    .some((t) => t === '*' || t === etag);
}

/**
 * How a bucket reports the range it served. 'r2' is what real R2 does: a range
 * on every object, ranged get or not, with its unused fields present but
 * undefined. Reading it as the served bytes once answered every file with
 * "206, Content-Range: bytes NaN-NaN/<size>" in production (2026-11-30), which
 * browsers accept for pages but refuse for audio. 'served' reports a range only
 * for a ranged get, with only its own fields; 'whole' also reports the whole
 * object for a range-less get. The handler must answer the same to all three.
 */
type RangeReport = 'r2' | 'served' | 'whole';
type ReportedRange = { offset?: number; length?: number; suffix?: number };

/** In-memory R2Bucket emulation, faithful to the documented get semantics for the cases under test. */
class FakeBucket {
  private objects = new Map<string, StoredObject>();
  private readonly report: RangeReport;

  constructor(report: RangeReport = 'r2') {
    this.report = report;
  }

  private reported(served: ReportedRange | undefined, size: number): ReportedRange | undefined {
    if (this.report === 'served') return served;
    if (this.report === 'whole') return served ?? { offset: 0, length: size };
    return { offset: served?.offset, length: served?.length, suffix: served?.suffix };
  }

  put(key: string, text: string, contentType = 'text/html; charset=utf-8', etag?: string): void {
    this.objects.set(key, {
      body: new TextEncoder().encode(text),
      contentType,
      etag: etag ?? `"etag-${key}"`,
      uploaded: new Date('2026-11-20T12:00:00Z'),
    });
  }

  async head(key: string): Promise<R2Object | null> {
    const stored = this.objects.get(key);
    if (!stored) return null;
    return this.metadata(key, stored) as R2Object;
  }

  private metadata(key: string, stored: StoredObject) {
    return {
      key,
      version: '1',
      size: stored.body.length,
      etag: stored.etag.replace(/"/g, ''),
      httpEtag: stored.etag,
      checksums: {},
      uploaded: stored.uploaded,
      httpMetadata: { contentType: stored.contentType },
      customMetadata: {},
      writeHttpMetadata: (headers: Headers) => {
        headers.set('Content-Type', stored.contentType);
      },
    };
  }

  async get(key: string, options?: { range?: unknown; onlyIf?: unknown }): Promise<R2ObjectBody | R2Object | null> {
    const stored = this.objects.get(key);
    if (!stored) return null;
    const rangeHeaders = options?.range instanceof Headers ? options.range : undefined;
    const onlyIfHeaders = options?.onlyIf instanceof Headers ? options.onlyIf : undefined;

    // onlyIf conditions, evaluated like R2's: If-None-Match /
    // If-Modified-Since failures yield a body-less object (→ 304);
    // If-Match / If-Unmodified-Since failures yield null (→ 412).
    if (onlyIfHeaders) {
      const ifMatch = onlyIfHeaders.get('If-Match');
      if (ifMatch && !etagHeaderMatches(ifMatch, stored.etag)) return null;
      const ifUnmodifiedSince = onlyIfHeaders.get('If-Unmodified-Since');
      if (ifUnmodifiedSince && stored.uploaded.getTime() > Date.parse(ifUnmodifiedSince)) return null;
      const ifNoneMatch = onlyIfHeaders.get('If-None-Match');
      if (ifNoneMatch && etagHeaderMatches(ifNoneMatch, stored.etag))
        return this.metadata(key, stored) as unknown as R2Object;
      const ifModifiedSince = onlyIfHeaders.get('If-Modified-Since');
      if (ifModifiedSince && stored.uploaded.getTime() <= Date.parse(ifModifiedSince) + 999) {
        return this.metadata(key, stored) as unknown as R2Object;
      }
    }

    const base = this.metadata(key, stored);
    let bytes = stored.body;
    let range: ReportedRange | undefined;
    const rangeHeader = rangeHeaders?.get('Range');
    if (rangeHeader) {
      const parsed = parseRangeHeader(rangeHeader, stored.body.length);
      if (parsed === 'unsatisfiable') {
        // Emulated as an empty object; the handler finds the range
        // unsatisfiable itself and answers 416. Real R2 throws instead
        // (ThrowingBucket below); the handler answers both the same.
        return {
          ...base,
          body: new ReadableStream(),
          arrayBuffer: async () => new ArrayBuffer(0),
        } as unknown as R2ObjectBody;
      }
      if (parsed) {
        range = parsed;
        if (parsed.suffix !== undefined) {
          bytes = stored.body.slice(stored.body.length - Math.min(parsed.suffix, stored.body.length));
        } else {
          const offset = parsed.offset ?? 0;
          const length = parsed.length ?? stored.body.length - offset;
          bytes = stored.body.slice(offset, offset + length);
        }
      }
    }
    const slice = bytes;
    return {
      ...base,
      range: this.reported(range, stored.body.length),
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(slice);
          controller.close();
        },
      }),
      arrayBuffer: async () => slice.buffer.slice(slice.byteOffset, slice.byteOffset + slice.byteLength) as ArrayBuffer,
      text: async () => new TextDecoder().decode(slice),
      json: async () => JSON.parse(new TextDecoder().decode(slice)) as unknown,
      blob: async () => new Blob([slice as BlobPart]),
    } as unknown as R2ObjectBody;
  }
}

function seededBucket(report?: RangeReport): FakeBucket {
  const bucket = new FakeBucket(report);
  bucket.put('index.html', '<h1>Editions</h1>');
  bucket.put('editions/2026-11-27/index.html', '<h1>Edition 2026-11-27</h1>');
  bucket.put('editions/2026-11-27.json', '{"date":"2026-11-27"}', 'application/json');
  bucket.put('audio/2026-11-27.mp3', '0123456789abcdef', 'audio/mpeg');
  bucket.put('feeds/reading.xml', '<rss/>', 'application/rss+xml');
  bucket.put('pub/static/robots.txt', 'User-agent: *\nDisallow: /\n', 'text/plain');
  bucket.put('assets/app-abc123.js', 'console.log(1)', 'text/javascript');
  return bucket;
}

function env(bucket: FakeBucket, overrides: Partial<SiteEnv> = {}): SiteEnv {
  return {
    EDITIONS: bucket as unknown as R2Bucket,
    TEAM_DOMAIN,
    POLICY_AUD,
    PODCAST_TOKEN,
    ...overrides,
  };
}

const req = (path: string, init: RequestInit = {}) => new Request(`https://site.example${path}`, init);

describe('Access gating (fail closed)', () => {
  test('403 without a JWT on a page', async () => {
    const res = await handler(req('/'), env(seededBucket()));
    expect(res.status).toBe(403);
  });

  test('403 without a JWT on a JSON key', async () => {
    const res = await handler(req('/editions/2026-11-27.json'), env(seededBucket()));
    expect(res.status).toBe(403);
  });

  test('403 without a JWT on /audio/', async () => {
    const res = await handler(req('/audio/2026-11-27.mp3'), env(seededBucket()));
    expect(res.status).toBe(403);
  });

  test('403 with a garbage JWT', async () => {
    const res = await handler(req('/', { headers: { 'Cf-Access-Jwt-Assertion': 'not-a-jwt' } }), env(seededBucket()));
    expect(res.status).toBe(403);
  });

  test('403 with an expired JWT and with a wrong-audience JWT', async () => {
    const expired = await accessJwt({ expiresIn: '-1h' });
    expect(
      (await handler(req('/', { headers: { 'Cf-Access-Jwt-Assertion': expired } }), env(seededBucket()))).status,
    ).toBe(403);
    const wrongAud = await accessJwt({ audience: 'someone-else' });
    expect(
      (await handler(req('/', { headers: { 'Cf-Access-Jwt-Assertion': wrongAud } }), env(seededBucket()))).status,
    ).toBe(403);
  });

  test('200 with a valid JWT, with the security headers', async () => {
    const token = await accessJwt();
    const res = await handler(req('/', { headers: { 'Cf-Access-Jwt-Assertion': token } }), env(seededBucket()));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('<h1>Editions</h1>');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(res.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
    expect(res.headers.get('Content-Security-Policy')).toContain("default-src 'self'");
    expect(res.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'");
    expect(res.headers.get('Accept-Ranges')).toBe('bytes');
    expect(res.headers.get('Cache-Control')).toBe('no-cache');
  });

  test('gated route is 403 (not 500) when TEAM_DOMAIN/POLICY_AUD are unset', async () => {
    const token = await accessJwt();
    const noTeam = env(seededBucket(), { TEAM_DOMAIN: undefined });
    expect((await handler(req('/', { headers: { 'Cf-Access-Jwt-Assertion': token } }), noTeam)).status).toBe(403);
    const noAud = env(seededBucket(), { POLICY_AUD: undefined });
    expect((await handler(req('/', { headers: { 'Cf-Access-Jwt-Assertion': token } }), noAud)).status).toBe(403);
    expect(
      (await handler(req('/'), env(seededBucket(), { TEAM_DOMAIN: undefined, POLICY_AUD: undefined }))).status,
    ).toBe(403);
  });

  test('the edition date path maps to editions/<date>/index.html; a malformed date is 404', async () => {
    const token = await accessJwt();
    const headers = { 'Cf-Access-Jwt-Assertion': token };
    const ok = await handler(req('/editions/2026-11-27/', { headers }), env(seededBucket()));
    expect(ok.status).toBe(200);
    expect(await ok.text()).toContain('Edition 2026-11-27');
    expect((await handler(req('/editions/27-11-2026/', { headers }), env(seededBucket()))).status).toBe(404);
    expect((await handler(req('/editions/2026-11-27', { headers }), env(seededBucket()))).status).toBe(404);
  });

  test('a path containing .. after decoding is 404, even with a valid JWT', async () => {
    const token = await accessJwt();
    // workerd hands the Worker the request URL as the client sent it,
    // percent-encodings intact; Node's Request constructor normalizes
    // %2e%2e away before a handler could ever see it. So this one
    // request is a stub carrying the raw URL exactly as production
    // delivers it — the handler must reject the decoded traversal.
    const rawRequest = {
      url: 'https://site.example/editions/%2e%2e/index.html',
      method: 'GET',
      headers: new Headers({ 'Cf-Access-Jwt-Assertion': token }),
    } as unknown as Request;
    const res = await handler(rawRequest, env(seededBucket()));
    expect(res.status).toBe(404);
  });

  test('non-GET/HEAD methods are 405', async () => {
    expect((await handler(req('/', { method: 'POST' }), env(seededBucket()))).status).toBe(405);
  });
});

describe('podcast token routes (/pub/)', () => {
  test('404 for a wrong podcast token', async () => {
    const res = await handler(req('/pub/wrong-token/feeds/reading.xml'), env(seededBucket()));
    expect(res.status).toBe(404);
  });

  test('200 on /pub/<token>/feeds/... with the right token, no JWT needed', async () => {
    const res = await handler(req(`/pub/${PODCAST_TOKEN}/feeds/reading.xml`), env(seededBucket()));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('<rss/>');
    expect(res.headers.get('Cache-Control')).toBe('private, no-cache');
  });

  test('200 on /pub/<token>/audio/... with the right token, immutable cache', async () => {
    const res = await handler(req(`/pub/${PODCAST_TOKEN}/audio/2026-11-27.mp3`), env(seededBucket()));
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
  });

  test('the token route cannot reach an editions/ key', async () => {
    // Even asking for ../ shapes or a direct editions tail never maps
    // outside feeds/ and audio/.
    expect(
      (await handler(req(`/pub/${PODCAST_TOKEN}/editions/2026-11-27/index.html`), env(seededBucket()))).status,
    ).toBe(404);
    expect(
      (await handler(req(`/pub/${PODCAST_TOKEN}/feeds/../editions/2026-11-27.json`), env(seededBucket()))).status,
    ).toBe(404);
    expect((await handler(req(`/pub/${PODCAST_TOKEN}/index.html`), env(seededBucket()))).status).toBe(404);
  });

  test('token routes never match when PODCAST_TOKEN is unset (fail closed)', async () => {
    const noSecret = env(seededBucket(), { PODCAST_TOKEN: undefined });
    expect((await handler(req(`/pub/${PODCAST_TOKEN}/feeds/reading.xml`), noSecret)).status).toBe(404);
    expect((await handler(req('/pub/anything/feeds/reading.xml'), noSecret)).status).toBe(404);
  });

  test('/pub/static/ is served with no token and no JWT', async () => {
    const res = await handler(req('/pub/static/robots.txt'), env(seededBucket()));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Disallow: /');
  });
});

describe('ranges and conditional requests', () => {
  test('206 with the correct Content-Range for Range: bytes=0-99 (on a large-enough object)', async () => {
    const bucket = seededBucket();
    bucket.put('audio/big.mp3', 'x'.repeat(300), 'audio/mpeg');
    const token = await accessJwt();
    const res = await handler(
      req('/audio/big.mp3', { headers: { 'Cf-Access-Jwt-Assertion': token, Range: 'bytes=0-99' } }),
      env(bucket),
    );
    expect(res.status).toBe(206);
    expect(res.headers.get('Content-Range')).toBe('bytes 0-99/300');
    expect(res.headers.get('Content-Length')).toBe('100');
    expect((await res.text()).length).toBe(100);
  });

  test('304 for a matching If-None-Match', async () => {
    const token = await accessJwt();
    const etag = '"etag-editions/2026-11-27.json"';
    const res = await handler(
      req('/editions/2026-11-27.json', { headers: { 'Cf-Access-Jwt-Assertion': token, 'If-None-Match': etag } }),
      env(seededBucket()),
    );
    expect(res.status).toBe(304);
    expect(await res.text()).toBe('');
  });

  test('412 when If-Match fails', async () => {
    const token = await accessJwt();
    const res = await handler(
      req('/editions/2026-11-27.json', { headers: { 'Cf-Access-Jwt-Assertion': token, 'If-Match': '"nope"' } }),
      env(seededBucket()),
    );
    expect(res.status).toBe(412);
  });

  test('416 with Content-Range bytes */<size> for an out-of-range Range', async () => {
    const token = await accessJwt();
    const res = await handler(
      req('/audio/2026-11-27.mp3', { headers: { 'Cf-Access-Jwt-Assertion': token, Range: 'bytes=1000-2000' } }),
      env(seededBucket()),
    );
    expect(res.status).toBe(416);
    expect(res.headers.get('Content-Range')).toBe('bytes */16');
  });

  test('HEAD returns Content-Length and no body', async () => {
    const token = await accessJwt();
    const res = await handler(
      req('/editions/2026-11-27.json', { method: 'HEAD', headers: { 'Cf-Access-Jwt-Assertion': token } }),
      env(seededBucket()),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Length')).toBe(String('{"date":"2026-11-27"}'.length));
    expect(await res.text()).toBe('');
  });

  test('a missing key is 404; hashed assets get immutable caching', async () => {
    const token = await accessJwt();
    const headers = { 'Cf-Access-Jwt-Assertion': token };
    expect((await handler(req('/nope.html', { headers }), env(seededBucket()))).status).toBe(404);
    const asset = await handler(req('/assets/app-abc123.js', { headers }), env(seededBucket()));
    expect(asset.status).toBe(200);
    expect(asset.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
  });

  test('206 for a suffix range (bytes=-4)', async () => {
    const token = await accessJwt();
    const res = await handler(
      req('/audio/2026-11-27.mp3', { headers: { 'Cf-Access-Jwt-Assertion': token, Range: 'bytes=-4' } }),
      env(seededBucket()),
    );
    expect(res.status).toBe(206);
    expect(res.headers.get('Content-Range')).toBe('bytes 12-15/16');
    expect(await res.text()).toBe('cdef');
  });

  test('a Range outside the single byte-range grammar is ignored (200, full body), never a 416', async () => {
    const token = await accessJwt();
    for (const range of ['bytes=abc', 'items=0-3', 'bytes=0-1,3-4', 'bytes=-', 'bytes=5-3']) {
      const res = await handler(
        req('/audio/2026-11-27.mp3', { headers: { 'Cf-Access-Jwt-Assertion': token, Range: range } }),
        env(seededBucket()),
      );
      expect(res.status).toBe(200);
      expect(await res.text()).toBe('0123456789abcdef');
    }
  });

  test('If-Range decides whether the Range applies: matching etag → 206, stale etag → 200', async () => {
    const token = await accessJwt();
    const etag = '"etag-audio/2026-11-27.mp3"';
    const matching = await handler(
      req('/audio/2026-11-27.mp3', {
        headers: { 'Cf-Access-Jwt-Assertion': token, Range: 'bytes=0-3', 'If-Range': etag },
      }),
      env(seededBucket()),
    );
    expect(matching.status).toBe(206);
    expect(await matching.text()).toBe('0123');
    const stale = await handler(
      req('/audio/2026-11-27.mp3', {
        headers: { 'Cf-Access-Jwt-Assertion': token, Range: 'bytes=0-3', 'If-Range': '"an-older-copy"' },
      }),
      env(seededBucket()),
    );
    expect(stale.status).toBe(200);
    expect(await stale.text()).toBe('0123456789abcdef');
  });

  test('preconditions on a missing key: If-None-Match is a 404, If-Match is a 412', async () => {
    const token = await accessJwt();
    const noneMatch = await handler(
      req('/nope.html', { headers: { 'Cf-Access-Jwt-Assertion': token, 'If-None-Match': '*' } }),
      env(seededBucket()),
    );
    expect(noneMatch.status).toBe(404);
    const match = await handler(
      req('/nope.html', { headers: { 'Cf-Access-Jwt-Assertion': token, 'If-Match': '"anything"' } }),
      env(seededBucket()),
    );
    expect(match.status).toBe(412);
  });

  test('HEAD error responses have no body', async () => {
    const token = await accessJwt();
    const res = await handler(
      req('/nope.html', { method: 'HEAD', headers: { 'Cf-Access-Jwt-Assertion': token } }),
      env(seededBucket()),
    );
    expect(res.status).toBe(404);
    expect(await res.text()).toBe('');
  });

  test('weak entity tags never pass a strong comparison: If-Range ignores the range, If-Match is a 412', async () => {
    const token = await accessJwt();
    const etag = '"etag-audio/2026-11-27.mp3"';
    const weakIfRange = await handler(
      req('/audio/2026-11-27.mp3', {
        headers: { 'Cf-Access-Jwt-Assertion': token, Range: 'bytes=0-3', 'If-Range': `W/${etag}` },
      }),
      env(seededBucket()),
    );
    expect(weakIfRange.status).toBe(200);
    expect(await weakIfRange.text()).toBe('0123456789abcdef');
    const weakIfMatch = await handler(
      req('/audio/2026-11-27.mp3', { headers: { 'Cf-Access-Jwt-Assertion': token, 'If-Match': `W/${etag}` } }),
      env(seededBucket()),
    );
    expect(weakIfMatch.status).toBe(412);
    const strongIfMatch = await handler(
      req('/audio/2026-11-27.mp3', { headers: { 'Cf-Access-Jwt-Assertion': token, 'If-Match': `W/"x", ${etag}` } }),
      env(seededBucket()),
    );
    expect(strongIfMatch.status).toBe(200);
  });
});

describe('listener tokens and feeds (design Section 5.5)', () => {
  const FEED =
    '<rss><link>__SITE_ORIGIN__/</link><enclosure url="__SITE_ORIGIN__/pub/__LISTENER_TOKEN__/audio/a.mp3"/></rss>';
  const TOKENS = JSON.stringify({ paul: 'paul-fake-token', lily: "lily's fake&token" });
  const feedEnv = (overrides: Partial<SiteEnv> = {}) => {
    const bucket = seededBucket();
    bucket.put('feeds/podcast-en.xml', FEED, 'application/rss+xml');
    return env(bucket, { PODCAST_TOKENS: TOKENS, ...overrides });
  };
  const get = (token: string, init: RequestInit = {}, e = feedEnv()) =>
    handler(req(`/pub/${token}/feeds/podcast-en.xml`, init), e);
  const filled = (token: string) =>
    FEED.replaceAll('__SITE_ORIGIN__', 'https://site.example').replaceAll('__LISTENER_TOKEN__', token);

  test('the placeholders are the ones core writes into feeds', () => {
    expect(FEED_ORIGIN_PLACEHOLDER).toBe(core.FEED_ORIGIN_PLACEHOLDER);
    expect(FEED_TOKEN_PLACEHOLDER).toBe(core.FEED_TOKEN_PLACEHOLDER);
  });

  test('each listener, and still the single PODCAST_TOKEN, gets the origin and their own token filled in', async () => {
    for (const [path, inFeed] of [
      ['paul-fake-token', 'paul-fake-token'],
      [encodeURIComponent("lily's fake&token"), 'lily%27s%20fake%26token'],
      [PODCAST_TOKEN, PODCAST_TOKEN],
    ] as const) {
      const res = await get(path);
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).toBe(filled(inFeed));
      expect(res.headers.get('Content-Length')).toBe(String(Buffer.byteLength(text)));
      expect(res.headers.get('Content-Type')).toBe('application/rss+xml');
      expect(res.headers.get('Cache-Control')).toBe('private, no-cache');
      expect(res.headers.get('Content-Security-Policy')).toContain("default-src 'self'");
    }
  });

  test('listener tokens open the audio too; removing one revokes only that listener', async () => {
    const without = feedEnv({ PODCAST_TOKENS: JSON.stringify({ paul: 'paul-fake-token' }) });
    expect((await handler(req('/pub/paul-fake-token/audio/2026-11-27.mp3'), without)).status).toBe(200);
    expect((await get(encodeURIComponent("lily's fake&token"), {}, without)).status).toBe(404);
    expect((await get('paul-fake-token', {}, without)).status).toBe(200);
  });

  test('HEAD has the filled-in length and no body', async () => {
    const res = await get('paul-fake-token', { method: 'HEAD' });
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Length')).toBe(String(Buffer.byteLength(filled('paul-fake-token'))));
    expect(await res.text()).toBe('');
  });

  test('the ETag differs per token, is not the stored one, and If-None-Match gives 304 only for its own', async () => {
    const paul = (await get('paul-fake-token')).headers.get('ETag') as string;
    const other = (await get(PODCAST_TOKEN)).headers.get('ETag') as string;
    expect(paul).toMatch(/^"etag-feeds\/podcast-en\.xml-[0-9a-f]{16}"$/);
    expect(paul).not.toBe(other);
    expect(paul).not.toContain('paul-fake-token');
    for (const value of [paul, `W/${paul}`, `"old", ${paul}`]) {
      const res = await get('paul-fake-token', { headers: { 'If-None-Match': value } });
      expect(res.status).toBe(304);
      expect(res.headers.get('Cache-Control')).toBe('private, no-cache');
      expect(res.headers.get('ETag')).toBe(paul);
      expect(await res.text()).toBe('');
    }
    expect((await get('paul-fake-token', { headers: { 'If-None-Match': other } })).status).toBe(200);
    expect((await get('paul-fake-token', { headers: { 'If-Match': other } })).status).toBe(412);
    expect((await get('paul-fake-token', { headers: { 'If-Match': paul } })).status).toBe(200);
  });

  test('If-Modified-Since alone is honoured, and loses to If-None-Match', async () => {
    const later = 'Sat, 21 Nov 2026 00:00:00 GMT';
    const earlier = 'Thu, 19 Nov 2026 00:00:00 GMT';
    expect((await get('paul-fake-token', { headers: { 'If-Modified-Since': later } })).status).toBe(304);
    expect((await get('paul-fake-token', { headers: { 'If-Modified-Since': earlier } })).status).toBe(200);
    expect(
      (await get('paul-fake-token', { headers: { 'If-Modified-Since': later, 'If-None-Match': '"old"' } })).status,
    ).toBe(200);
  });

  test('ranges apply to the filled-in bytes', async () => {
    const whole = filled('paul-fake-token');
    const part = await get('paul-fake-token', { headers: { Range: 'bytes=0-9' } });
    expect(part.status).toBe(206);
    expect(part.headers.get('Content-Range')).toBe(`bytes 0-9/${whole.length}`);
    expect(await part.text()).toBe(whole.slice(0, 10));
    const tail = await get('paul-fake-token', { headers: { Range: 'bytes=-6' } });
    expect(await tail.text()).toBe('</rss>');
    expect((await get('paul-fake-token', { headers: { Range: 'bytes=9999-' } })).status).toBe(416);
    const stale = await get('paul-fake-token', { headers: { Range: 'bytes=0-9', 'If-Range': '"old"' } });
    expect(stale.status).toBe(200);
  });

  test('a missing feed is 404, and a storage failure a 500', async () => {
    expect((await handler(req('/pub/paul-fake-token/feeds/nope.xml'), feedEnv())).status).toBe(404);
    const bucket = new ThrowingBucket();
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect((await get('paul-fake-token', {}, env(bucket, { PODCAST_TOKENS: TOKENS }))).status).toBe(500);
    } finally {
      quiet.mockRestore();
    }
  });

  test('wrong, empty and name-instead-of-token paths are 404', async () => {
    for (const token of ['paul', 'paul-fake-toke', 'paul-fake-tokenx', 'null', '']) {
      expect((await get(token)).status).toBe(404);
    }
  });

  test('a malformed PODCAST_TOKENS admits nobody, never logs the value, and PODCAST_TOKEN still works', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      for (const value of ['secret-a,secret-b', '["secret-a"]', '"secret-a"', 'null', '{"a":""}', '{"a":5}', '{bad']) {
        const e = feedEnv({ PODCAST_TOKENS: value });
        for (const token of ['secret-a', 'a', '5', value]) {
          expect((await get(encodeURIComponent(token), {}, e)).status).toBe(404);
        }
        expect((await get(PODCAST_TOKEN, {}, e)).status).toBe(200);
      }
      expect(quiet.mock.calls.flat().join(' ')).not.toContain('secret-a');
    } finally {
      quiet.mockRestore();
    }
  });

  test('PODCAST_TOKENS alone works; with neither secret nothing does', async () => {
    const only = feedEnv({ PODCAST_TOKEN: undefined });
    expect((await get('paul-fake-token', {}, only)).status).toBe(200);
    const none = feedEnv({ PODCAST_TOKEN: undefined, PODCAST_TOKENS: undefined });
    expect((await get('paul-fake-token', {}, none)).status).toBe(404);
    expect(listenerTokens(none)).toEqual([]);
  });

  test('there is no gated feed: a signed-in reader gets 404 for the stored template', async () => {
    const headers = { 'Cf-Access-Jwt-Assertion': await accessJwt() };
    for (const path of ['/feeds/reading.xml', '/feeds/podcast-en.xml', '/feeds', '/%66eeds/reading.xml']) {
      expect((await handler(req(path, { headers }), feedEnv())).status).toBe(404);
    }
  });
});

describe('token route paths', () => {
  /** The URL exactly as workerd delivers it: Node's Request would normalize some of these first. */
  const rawGet = (path: string, e: SiteEnv) =>
    handler({ url: `https://site.example${path}`, method: 'GET', headers: new Headers() } as unknown as Request, e);

  test('a token containing a slash works when sent encoded, and only whole', async () => {
    const e = env(seededBucket(), { PODCAST_TOKENS: JSON.stringify({ a: 'left/right' }) });
    expect((await rawGet('/pub/left%2Fright/audio/2026-11-27.mp3', e)).status).toBe(200);
    const feed = await rawGet('/pub/left%2Fright/feeds/reading.xml', e);
    expect(feed.status).toBe(200);
    expect((await rawGet('/pub/left/right/audio/2026-11-27.mp3', e)).status).toBe(404);
    expect((await rawGet('/pub/left/audio/2026-11-27.mp3', e)).status).toBe(404);
  });

  test('traversal and malformed shapes reach nothing outside feeds/ and audio/', async () => {
    const e = env(seededBucket());
    const t = PODCAST_TOKEN;
    for (const path of [
      `/pub/${t}/audio/%2e%2e/index.html`,
      `/pub/${t}/audio/..%2Findex.html`,
      `/pub/${t}/feeds/%2E%2E%2Feditions%2F2026-11-27.json`,
      `/pub/${t}/%2e%2e/index.html`,
      `/pub/${t}%2Faudio%2F2026-11-27.mp3`,
      `/pub%2F${t}/audio/2026-11-27.mp3`,
      `/pub//${t}/audio/2026-11-27.mp3`,
      `/pub/${t}//audio/2026-11-27.mp3`,
      `/pub/${t}/editions/2026-11-27.json`,
      `/pub/${t}/audio/`,
      `/pub/${t}/feeds`,
      `/pub/${t}`,
      '/pub/%E0%A4%A/audio/a.mp3',
    ]) {
      expect((await rawGet(path, e)).status, path).toBe(404);
    }
  });
});

describe('cache headers by kind of key', () => {
  test('only hashed assets and MP3s are immutable', async () => {
    const headers = { 'Cf-Access-Jwt-Assertion': await accessJwt() };
    const forever = 'public, max-age=31536000, immutable';
    for (const [path, expected] of [
      ['/', 'no-cache'],
      ['/editions/2026-11-27/', 'no-cache'],
      ['/editions/2026-11-27.json', 'no-cache'],
      ['/pub/static/robots.txt', 'no-cache'],
      ['/assets/app-abc123.js', forever],
      ['/audio/2026-11-27.mp3', forever],
      [`/pub/${PODCAST_TOKEN}/feeds/reading.xml`, 'private, no-cache'],
    ] as const) {
      const res = await handler(req(path, { headers }), env(seededBucket()));
      expect(res.status, path).toBe(200);
      expect(res.headers.get('Cache-Control'), path).toBe(expected);
    }
  });
});

describe('error answers are never cached', () => {
  test('a right-token miss on an MP3 is no-cache, like a wrong-token miss', async () => {
    const missing = await handler(req(`/pub/${PODCAST_TOKEN}/audio/2026-12-01.mp3`), env(seededBucket()));
    const wrongToken = await handler(req('/pub/wrong-token/audio/2026-12-01.mp3'), env(seededBucket()));
    expect(missing.status).toBe(404);
    expect(wrongToken.status).toBe(404);
    expect(missing.headers.get('Cache-Control')).toBe('no-cache');
    expect([...missing.headers]).toEqual([...wrongToken.headers]);
  });

  test('412 and 416 on an MP3 are no-cache', async () => {
    const token = await accessJwt();
    const failedIfMatch = await handler(
      req('/audio/2026-11-27.mp3', { headers: { 'Cf-Access-Jwt-Assertion': token, 'If-Match': '"nope"' } }),
      env(seededBucket()),
    );
    expect(failedIfMatch.status).toBe(412);
    expect(failedIfMatch.headers.get('Cache-Control')).toBe('no-cache');
    const unsatisfiable = await handler(
      req('/audio/2026-11-27.mp3', { headers: { 'Cf-Access-Jwt-Assertion': token, Range: 'bytes=1000-2000' } }),
      env(seededBucket()),
    );
    expect(unsatisfiable.status).toBe(416);
    expect(unsatisfiable.headers.get('Cache-Control')).toBe('no-cache');
  });
});

/** A bucket whose get always throws, as real R2 does for an unsatisfiable range — or on an internal failure. */
class ThrowingBucket extends FakeBucket {
  override async get(): Promise<R2ObjectBody | R2Object | null> {
    throw new Error('R2 get failed');
  }
}

describe('when R2 get throws', () => {
  const audio = async (range?: string) => {
    const bucket = new ThrowingBucket();
    bucket.put('audio/2026-11-27.mp3', '0123456789abcdef', 'audio/mpeg');
    const headers: Record<string, string> = { 'Cf-Access-Jwt-Assertion': await accessJwt() };
    if (range) headers.Range = range;
    return handler(req('/audio/2026-11-27.mp3', { headers }), env(bucket));
  };

  test('an unsatisfiable range is a 416 with the size', async () => {
    const res = await audio('bytes=1000-2000');
    expect(res.status).toBe(416);
    expect(res.headers.get('Content-Range')).toBe('bytes */16');
  });

  test('anything else is a 500, never a 416 a podcast client would read as end-of-file', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect((await audio()).status).toBe(500);
      expect((await audio('bytes=0-3')).status).toBe(500);
      expect((await audio('bytes=abc')).status).toBe(500);
    } finally {
      quiet.mockRestore();
    }
  });
});

describe('the answer never depends on how R2 reports the range it served', () => {
  for (const report of ['r2', 'served', 'whole'] as const) {
    test(`${report}: a whole-file request is a 200 without Content-Range; a range is a 206 with its exact bytes`, async () => {
      const token = await accessJwt();
      const ask = (path: string, extra: Record<string, string> = {}, method = 'GET') =>
        handler(
          req(path, { method, headers: { 'Cf-Access-Jwt-Assertion': token, ...extra } }),
          env(seededBucket(report)),
        );

      for (const path of ['/audio/2026-11-27.mp3', '/pub/static/robots.txt', '/editions/2026-11-27/']) {
        for (const method of ['GET', 'HEAD']) {
          const whole = await ask(path, {}, method);
          expect(whole.status, `${method} ${path}`).toBe(200);
          expect(whole.headers.get('Content-Range'), `${method} ${path}`).toBeNull();
        }
      }
      const whole = await ask('/audio/2026-11-27.mp3');
      expect(whole.headers.get('Content-Length')).toBe('16');
      expect(await whole.text()).toBe('0123456789abcdef');

      for (const [range, contentRange, body] of [
        ['bytes=0-1', 'bytes 0-1/16', '01'],
        ['bytes=10-', 'bytes 10-15/16', 'abcdef'],
        ['bytes=-4', 'bytes 12-15/16', 'cdef'],
        ['bytes=4-99', 'bytes 4-15/16', '456789abcdef'],
        ['bytes=-99', 'bytes 0-15/16', '0123456789abcdef'],
      ] as const) {
        const part = await ask('/audio/2026-11-27.mp3', { Range: range });
        expect(part.status, range).toBe(206);
        expect(part.headers.get('Content-Range'), range).toBe(contentRange);
        expect(part.headers.get('Content-Length'), range).toBe(String(body.length));
        expect(await part.text(), range).toBe(body);
      }

      // The boundaries live R2 refuses (it throws): a first byte at the size, and an empty suffix.
      for (const range of ['bytes=16-', 'bytes=-0']) {
        const none = await ask('/audio/2026-11-27.mp3', { Range: range });
        expect(none.status, range).toBe(416);
        expect(none.headers.get('Content-Range'), range).toBe('bytes */16');
      }
    });
  }
});
