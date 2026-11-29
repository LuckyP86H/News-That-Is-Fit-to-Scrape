import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { describe, expect, test, vi } from 'vitest';
import { createSiteHandler, PODCAST_TOKEN_PLACEHOLDER, type SiteEnv } from '../src/index.ts';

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

/** In-memory R2Bucket emulation, faithful to the documented get semantics for the cases under test. */
class FakeBucket {
  private objects = new Map<string, StoredObject>();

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
    let range: { offset?: number; length?: number; suffix?: number } | undefined;
    const rangeHeader = rangeHeaders?.get('Range');
    if (rangeHeader) {
      const parsed = parseRangeHeader(rangeHeader, stored.body.length);
      if (parsed === 'unsatisfiable') {
        // Emulated as a range-less full object carrying no range: the
        // handler maps "Range requested but no range served" to 416.
        // (Real R2 may instead throw; the handler handles both.)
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
      range,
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

function seededBucket(): FakeBucket {
  const bucket = new FakeBucket();
  bucket.put('index.html', '<h1>Editions</h1>');
  bucket.put('editions/2026-11-27/index.html', '<h1>Edition 2026-11-27</h1>');
  bucket.put('editions/2026-11-27.json', '{"date":"2026-11-27"}', 'application/json');
  bucket.put('episodes/2026-11-27-en.json', '{"editionDate":"2026-11-27","language":"en"}', 'application/json');
  bucket.put('episodes/2026-11-27-zh.json', '{"editionDate":"2026-11-27","language":"zh"}', 'application/json');
  bucket.put('audio/2026-11-27.mp3', '0123456789abcdef', 'audio/mpeg');
  bucket.put('feeds/reading.xml', '<rss/>', 'application/rss+xml');
  bucket.put(
    'feeds/podcast-en.xml',
    `<rss><channel><title>AI 新闻</title><link>https://site.example/pub/${PODCAST_TOKEN_PLACEHOLDER}/feeds/podcast-en.xml</link><item><enclosure url="https://site.example/pub/${PODCAST_TOKEN_PLACEHOLDER}/audio/2026-11-27.mp3"/></item></channel></rss>`,
    'application/rss+xml; charset=utf-8',
  );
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

  test('episode metadata routes (/episodes/<date>-<lang>.json): 403 without JWT, 200 with JWT, 404 when malformed', async () => {
    const bucket = seededBucket();
    expect((await handler(req('/episodes/2026-11-27-en.json'), env(bucket))).status).toBe(403);
    expect((await handler(req('/episodes/2026-11-27-zh.json'), env(bucket))).status).toBe(403);

    const headers = { 'Cf-Access-Jwt-Assertion': await accessJwt() };
    const enRes = await handler(req('/episodes/2026-11-27-en.json', { headers }), env(bucket));
    expect(enRes.status).toBe(200);
    expect(await enRes.json()).toEqual({ editionDate: '2026-11-27', language: 'en' });

    const zhRes = await handler(req('/episodes/2026-11-27-zh.json', { headers }), env(bucket));
    expect(zhRes.status).toBe(200);
    expect(await zhRes.json()).toEqual({ editionDate: '2026-11-27', language: 'zh' });

    expect((await handler(req('/episodes/2026-11-27-fr.json', { headers }), env(bucket))).status).toBe(404);
    expect((await handler(req('/episodes/bad', { headers }), env(bucket))).status).toBe(404);
    expect((await handler(req('/episodes/', { headers }), env(bucket))).status).toBe(404);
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
    expect(res.headers.get('Cache-Control')).toBe('no-cache');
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

  test('PODCAST_TOKENS multi-token feed rewriting, accurate GET/HEAD Content-Length, and zero-reupload revocation', async () => {
    const bucket = seededBucket();
    const multiEnv = env(bucket, { PODCAST_TOKEN: undefined, PODCAST_TOKENS: 'friend-alice, friend-bob' });

    const aliceGet = await handler(req('/pub/friend-alice/feeds/podcast-en.xml'), multiEnv);
    expect(aliceGet.status).toBe(200);
    expect(aliceGet.headers.get('Cache-Control')).toBe('no-cache');
    const aliceXml = await aliceGet.text();
    expect(aliceXml).not.toContain(PODCAST_TOKEN_PLACEHOLDER);
    expect(aliceXml).toContain('https://site.example/pub/friend-alice/feeds/podcast-en.xml');
    expect(aliceXml).toContain('https://site.example/pub/friend-alice/audio/2026-11-27.mp3');
    const expectedAliceBytes = new TextEncoder().encode(aliceXml).byteLength;
    expect(aliceGet.headers.get('Content-Length')).toBe(String(expectedAliceBytes));

    const aliceHead = await handler(req('/pub/friend-alice/feeds/podcast-en.xml', { method: 'HEAD' }), multiEnv);
    expect(aliceHead.status).toBe(200);
    expect(aliceHead.headers.get('Content-Length')).toBe(String(expectedAliceBytes));
    expect(await aliceHead.text()).toBe('');

    const bobFeed = await handler(req('/pub/friend-bob/feeds/podcast-en.xml'), multiEnv);
    expect(bobFeed.status).toBe(200);
    const bobXml = await bobFeed.text();
    expect(bobXml).not.toContain(PODCAST_TOKEN_PLACEHOLDER);
    expect(bobXml).toContain('https://site.example/pub/friend-bob/feeds/podcast-en.xml');
    expect(bobXml).toContain('https://site.example/pub/friend-bob/audio/2026-11-27.mp3');
    const expectedBobBytes = new TextEncoder().encode(bobXml).byteLength;
    expect(bobFeed.headers.get('Content-Length')).toBe(String(expectedBobBytes));

    const bobHead = await handler(req('/pub/friend-bob/feeds/podcast-en.xml', { method: 'HEAD' }), multiEnv);
    expect(bobHead.status).toBe(200);
    expect(bobHead.headers.get('Content-Length')).toBe(String(expectedBobBytes));
    expect(await bobHead.text()).toBe('');

    const bobAudio = await handler(req('/pub/friend-bob/audio/2026-11-27.mp3'), multiEnv);
    expect(bobAudio.status).toBe(200);
    expect(await bobAudio.text()).toBe('0123456789abcdef');

    // Conditional 304 on feeds/*.xml and 206 Range on audio/* stay intact.
    const notModified = await handler(
      req('/pub/friend-alice/feeds/podcast-en.xml', {
        headers: { 'If-None-Match': '"etag-feeds/podcast-en.xml"' },
      }),
      multiEnv,
    );
    expect(notModified.status).toBe(304);
    const audioRange = await handler(
      req('/pub/friend-bob/audio/2026-11-27.mp3', { headers: { Range: 'bytes=0-3' } }),
      multiEnv,
    );
    expect(audioRange.status).toBe(206);
    expect(await audioRange.text()).toBe('0123');

    // Revoke friend-bob without touching R2: Bob immediately gets 404 (no-cache), Alice stays 200.
    const revokedEnv = env(bucket, { PODCAST_TOKEN: undefined, PODCAST_TOKENS: 'friend-alice' });
    const bobRevokedFeed = await handler(req('/pub/friend-bob/feeds/podcast-en.xml'), revokedEnv);
    expect(bobRevokedFeed.status).toBe(404);
    expect(bobRevokedFeed.headers.get('Cache-Control')).toBe('no-cache');
    const bobRevokedAudio = await handler(req('/pub/friend-bob/audio/2026-11-27.mp3'), revokedEnv);
    expect(bobRevokedAudio.status).toBe(404);
    expect(bobRevokedAudio.headers.get('Cache-Control')).toBe('no-cache');

    const aliceStillOk = await handler(req('/pub/friend-alice/feeds/podcast-en.xml'), revokedEnv);
    expect(aliceStillOk.status).toBe(200);
    expect(await aliceStillOk.text()).toBe(aliceXml);
  });

  test('unsafe token config entries (empty, spaces, XML characters) are ignored and never match', async () => {
    const bucket = seededBucket();
    const badConfigEnv = env(bucket, {
      PODCAST_TOKEN: '<script>alert(1)</script>',
      PODCAST_TOKENS: ' ,   , has space, <bad>&"tok", safe-token_1.ok~2 ',
    });

    expect((await handler(req('/pub//feeds/podcast-en.xml'), badConfigEnv)).status).toBe(404);
    expect((await handler(req('/pub/%20%20%20/feeds/podcast-en.xml'), badConfigEnv)).status).toBe(404);
    expect((await handler(req('/pub/has%20space/feeds/podcast-en.xml'), badConfigEnv)).status).toBe(404);
    expect(
      (await handler(req(`/pub/${encodeURIComponent('<script>alert(1)</script>')}/feeds/podcast-en.xml`), badConfigEnv))
        .status,
    ).toBe(404);
    expect(
      (await handler(req(`/pub/${encodeURIComponent('<bad>&"tok"')}/feeds/podcast-en.xml`), badConfigEnv)).status,
    ).toBe(404);

    const safeRes = await handler(req('/pub/safe-token_1.ok~2/feeds/podcast-en.xml'), badConfigEnv);
    expect(safeRes.status).toBe(200);
    expect(await safeRes.text()).toContain('/pub/safe-token_1.ok~2/audio/2026-11-27.mp3');

    // If all configured entries are malformed, fail closed with 404.
    const allUnsafeEnv = env(bucket, { PODCAST_TOKEN: 'bad token', PODCAST_TOKENS: ', <xml>, ' });
    expect((await handler(req('/pub/bad%20token/feeds/podcast-en.xml'), allUnsafeEnv)).status).toBe(404);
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
