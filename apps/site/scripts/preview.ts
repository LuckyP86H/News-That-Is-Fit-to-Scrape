// A local preview of an exported site, served by the real site Worker handler,
// so pages arrive with exactly the production headers (including the CSP):
//   NEWSROOM_EXPORT_DIR=<dir> pnpm export:edition <date>
//   pnpm preview:site <dir> [port]
// R2 is faked from the directory. The Access login is bypassed here only: the
// script signs its own JWT with a throwaway key that only its handler trusts.
// It listens on 127.0.0.1 and holds no real credential.
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { createSiteHandler, type SiteEnv } from '../src/index.ts';

const TEAM_DOMAIN = 'preview.invalid';
const POLICY_AUD = 'preview';
/** The listener token of the preview's private feed paths: /pub/preview/feeds/reading.xml */
const PREVIEW_TOKEN = 'preview';

const CONTENT_TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  json: 'application/json',
  webmanifest: 'application/manifest+json',
  xml: 'application/rss+xml; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  png: 'image/png',
  mp3: 'audio/mpeg',
};

/** The part of R2Bucket the Worker uses, over a directory: ranges, R2's range report and ETag preconditions included. */
export function directoryBucket(root: string): R2Bucket {
  const base = resolve(root);

  async function load(key: string) {
    const path = resolve(base, key);
    if (!path.startsWith(`${base}${sep}`)) return null;
    const info = await stat(path).catch(() => null);
    if (!info?.isFile()) return null;
    const bytes = new Uint8Array(await readFile(path));
    const etag = createHash('md5').update(bytes).digest('hex');
    const contentType = CONTENT_TYPES[key.slice(key.lastIndexOf('.') + 1)] ?? 'application/octet-stream';
    const metadata = {
      key,
      size: bytes.length,
      etag,
      httpEtag: `"${etag}"`,
      uploaded: info.mtime,
      writeHttpMetadata: (headers: Headers) => headers.set('Content-Type', contentType),
    };
    return { bytes, metadata };
  }

  const bucket = {
    async head(key: string) {
      return (await load(key))?.metadata ?? null;
    },
    async get(key: string, options: { range?: Headers; onlyIf?: Headers } = {}) {
      const found = await load(key);
      if (!found) return null;
      const { bytes, metadata } = found;
      const ifMatch = options.onlyIf?.get('If-Match');
      if (ifMatch && !ifMatch.includes(metadata.httpEtag)) return metadata;
      if (options.onlyIf?.get('If-None-Match')?.includes(metadata.httpEtag)) return metadata;
      let body = bytes;
      let range: { offset: number; length: number } | undefined;
      const asked = /^bytes=(\d*)-(\d*)$/.exec(options.range?.get('Range') ?? '');
      if (asked) {
        const [, first, last] = asked;
        const offset = first === '' ? Math.max(0, bytes.length - Number(last)) : Number(first);
        const end = first === '' || last === '' ? bytes.length - 1 : Math.min(Number(last), bytes.length - 1);
        if (offset <= end) {
          range = { offset, length: end - offset + 1 };
          body = bytes.subarray(offset, end + 1);
        }
      }
      return {
        ...metadata,
        // As real R2 reports it: on every object, ranged get or not, with its
        // unused fields present but undefined. The handler must not trust it.
        range: { offset: range?.offset, length: range?.length, suffix: undefined },
        body: Readable.toWeb(Readable.from([body])),
        text: async () => new TextDecoder().decode(body),
      };
    },
  };
  return bucket as unknown as R2Bucket;
}

export async function startPreview(directory: string, port: number) {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwks = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: 'preview' }] });
  const jwt = await new SignJWT({})
    .setProtectedHeader({ alg: 'RS256', kid: 'preview' })
    .setIssuer(`https://${TEAM_DOMAIN}`)
    .setAudience(POLICY_AUD)
    .setExpirationTime('30d')
    .sign(privateKey);
  const handler = createSiteHandler(() => jwks);
  const env: SiteEnv = {
    EDITIONS: directoryBucket(directory),
    TEAM_DOMAIN,
    POLICY_AUD,
    PODCAST_TOKEN: PREVIEW_TOKEN,
  };
  const server = createServer((incoming, outgoing) => {
    const headers = new Headers();
    for (const [name, value] of Object.entries(incoming.headers)) {
      if (typeof value === 'string') headers.set(name, value);
    }
    headers.set('Cf-Access-Jwt-Assertion', jwt);
    const request = new Request(`http://127.0.0.1:${port}${incoming.url ?? '/'}`, {
      method: incoming.method,
      headers,
    });
    handler(request, env)
      .then(async (response) => {
        outgoing.writeHead(response.status, Object.fromEntries(response.headers));
        outgoing.end(Buffer.from(await response.arrayBuffer()));
      })
      .catch((error: unknown) => {
        console.error(error);
        outgoing.writeHead(500).end();
      });
  });
  await new Promise<void>((done) => server.listen(port, '127.0.0.1', done));
  return server;
}

if (import.meta.main) {
  const [directory = process.env.NEWSROOM_EXPORT_DIR, port = '8788'] = process.argv.slice(2);
  if (!directory) {
    console.error('Usage: preview:site <export directory> [port]');
    process.exit(1);
  }
  await startPreview(directory, Number(port));
  console.log(`Previewing ${resolve(directory)} at http://127.0.0.1:${port}/`);
}
