// Page excerpts (pre-summarize enrichment): for a clustered article whose feed
// excerpt is empty or near-empty, fetch its page and keep a short plain-text
// excerpt so the summarizer has source text, not just a title. Extraction
// lives in page-extract.ts (run in a worker thread), address rules in
// page-address.ts. Only a capped excerpt is ever stored — never the article.
import { Worker } from 'node:worker_threads';
import { schema } from '@newsroom/core/db';
import { ApplicationFailure } from '@temporalio/activity';
import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import { Agent, fetch as undiciFetch } from 'undici';
import { type ActivityDeps, USER_AGENT } from './deps.ts';
import {
  checkedLookup,
  type HostLookup,
  isLocalName,
  isSpecialAddress,
  normalizeHost,
  systemLookup,
} from './page-address.ts';
import { type ExtractResult, extractExcerpt } from './page-extract.ts';

export { checkedLookup, type HostLookup, isSpecialAddress, systemLookup } from './page-address.ts';
export {
  capText,
  type ExtractResult,
  extractExcerpt,
  MIN_USABLE_CHARS,
  PAGE_EXCERPT_CHARS,
} from './page-extract.ts';
export { inlineExtractor };

/**
 * A feed excerpt shorter than this many characters counts as "thin" and is worth
 * a page fetch. Most feeds give one or two sentences, which is enough to restate
 * a headline and not enough to say anything specific.
 */
export const THIN_EXCERPT_CHARS = 500;
/**
 * One deadline for a whole page: every hop's DNS check, the fetch, the body
 * and the extraction (PR #31 review, S3). 15 s because qbitai.com pages took
 * 4–10 s on 2026-11-28; it stays inside the workflow's 30 s activity timeout.
 */
export const PAGE_TIMEOUT_MS = 15_000;
/** Bytes read from a page at most. Past the cap the rest is not downloaded; the prefix is still parsed. */
export const PAGE_MAX_BYTES = 3_000_000;
const MAX_REDIRECTS = 5;

/**
 * Hosts that never serve readable HTML to a plain HTTP client (JS shells,
 * login walls). Skipped without a request: a fetch there only costs the
 * host a request and us a timeout.
 */
const UNSUPPORTED_HOSTS = new Set(['twitter.com', 'x.com', 'mobile.twitter.com', 'www.twitter.com', 'www.x.com']);

export type PageExcerptOutcome =
  | 'enriched' // a usable excerpt was stored
  | 'not-thin' // the stored excerpt is already long enough; nothing fetched
  | 'unsupported-host'
  | 'blocked-address' // not public http(s): loopback, private range, other scheme
  | 'http-error'
  | 'not-html'
  | 'paywall'
  | 'no-text'
  | 'timeout'
  | 'network-error';

export interface PageExcerptResult {
  articleId: number;
  outcome: PageExcerptOutcome;
  /** Characters stored (0 unless `enriched`). */
  chars: number;
}

/** Why a URL may not be fetched, judged from the URL alone, or null when it may. */
export function refuseUrl(raw: string): 'unsupported-host' | 'blocked-address' | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return 'blocked-address';
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return 'blocked-address';
  const host = normalizeHost(u.hostname);
  if (isLocalName(host)) return 'blocked-address';
  if (/^[\d.]+$|:/.test(host) && isSpecialAddress(host)) return 'blocked-address';
  if (UNSUPPORTED_HOSTS.has(host)) return 'unsupported-host';
  return null;
}

/** Rejects with the signal's reason when it aborts first. */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (v) => {
        signal.removeEventListener('abort', onAbort);
        resolve(v);
      },
      (e: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(e);
      },
    );
  });
}

/**
 * The pre-fetch address check for one hop, under the page deadline. Fails
 * closed: a host that does not resolve, resolves to nothing, or resolves to
 * any non-public address is refused. (In production the fetch's own
 * connection is pinned to checked addresses too; see `pinnedPageFetch`.)
 */
async function hostAllowed(hostname: string, lookup: HostLookup, signal: AbortSignal): Promise<boolean> {
  const host = normalizeHost(hostname);
  if (/^[\d.]+$|:/.test(host)) return !isSpecialAddress(host); // literal: refuseUrl's rule
  let addresses: string[];
  try {
    addresses = await untilAborted(lookup(host), signal);
  } catch (err) {
    if (signal.aborted) throw err;
    return false;
  }
  return addresses.length > 0 && !addresses.some(isSpecialAddress);
}

const DEFAULT_WORKER_URL = new URL('./page-extract-worker.ts', import.meta.url);

export class PageExtractWorkerError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'PageExtractWorkerError';
  }
}

/**
 * Runs `extractExcerpt` in a worker thread and terminates it if the page
 * deadline passes first (PR #31 review, S1): synchronous parsing cannot be
 * interrupted on the main thread, and both Temporal workers share it.
 * Unexpected worker crashes reject with `PageExtractWorkerError` instead of
 * masking an infra or walker bug as `no-text`.
 */
export function extractInWorker(
  html: string,
  url: string,
  signal: AbortSignal,
  workerUrl: URL = DEFAULT_WORKER_URL,
): Promise<ExtractResult> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<ExtractResult>((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(workerUrl, { workerData: { html, url } });
    } catch (err) {
      reject(
        new PageExtractWorkerError(
          `Page extractor worker failed to start: ${err instanceof Error ? err.message : String(err)}`,
          { cause: err },
        ),
      );
      return;
    }
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      fn();
    };
    const onAbort = () => {
      finish(() => reject(signal.reason));
      void worker.terminate();
    };
    signal.addEventListener('abort', onAbort, { once: true });
    worker.once('message', (result: ExtractResult) => {
      finish(() => resolve(result));
      void worker.terminate();
    });
    worker.on('error', (err) => {
      finish(() =>
        reject(
          signal.aborted
            ? signal.reason
            : new PageExtractWorkerError(
                `Page extractor worker failed: ${err instanceof Error ? err.message : String(err)}`,
                { cause: err },
              ),
        ),
      );
    });
    worker.once('exit', (code) => {
      finish(() => {
        if (signal.aborted) {
          reject(signal.reason);
        } else {
          reject(new PageExtractWorkerError(`Page extractor worker exited unexpectedly (code ${code})`));
        }
      });
    });
  });
}

/** How the extraction runs: in a worker thread in production; tests may run it inline. */
export type Extractor = (html: string, url: string, signal: AbortSignal) => Promise<ExtractResult>;
const inlineExtractor: Extractor = async (html, url) => extractExcerpt(html, url);

/**
 * The production page fetch: undici's fetch through a dispatcher whose DNS
 * lookup is `checkedLookup`, so the connection can only reach addresses
 * that passed the public-address check, from the same resolution — DNS
 * rebinding between check and connect is closed (PR #31 review, S2).
 */
export function pinnedPageFetch(resolve: HostLookup = systemLookup): typeof fetch {
  const dispatcher = new Agent({ connect: { lookup: checkedLookup(resolve) as never } });
  return ((input: string | URL | Request, init?: RequestInit) =>
    undiciFetch(input as never, { ...(init as object), dispatcher } as never)) as unknown as typeof fetch;
}

/** The charset a Content-Type header names, or one a <meta> in the first bytes names. */
function charsetOf(contentType: string, head: Uint8Array): string {
  const fromHeader = /charset=["']?([\w-]+)/i.exec(contentType)?.[1];
  if (fromHeader) return fromHeader;
  const sniff = new TextDecoder('latin1').decode(head.subarray(0, 2048));
  return /<meta[^>]+charset=["']?([\w-]+)/i.exec(sniff)?.[1] ?? 'utf-8';
}

function decode(bytes: Uint8Array, contentType: string): string {
  try {
    return new TextDecoder(charsetOf(contentType, bytes)).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes); // unknown charset label
  }
}

/** Reads at most `max` bytes of a body, then cancels the rest of the download. */
async function readCapped(res: Response, max: number): Promise<Uint8Array> {
  if (!res.body) return new Uint8Array();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < max) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  if (total >= max) await reader.cancel().catch(() => {});
  const out = new Uint8Array(Math.min(total, max));
  let offset = 0;
  for (const c of chunks) {
    const take = Math.min(c.byteLength, out.byteLength - offset);
    out.set(c.subarray(0, take), offset);
    offset += take;
    if (offset >= out.byteLength) break;
  }
  return out;
}

const looksLikeHtml = (bytes: Uint8Array) =>
  /^\s*(?:<!doctype html|<html|<head|<!--)/i.test(new TextDecoder('latin1').decode(bytes.subarray(0, 512)));

export type PageFetchResult =
  | { outcome: 'enriched'; excerpt: string }
  | { outcome: Exclude<PageExcerptOutcome, 'enriched' | 'not-thin'> };

/**
 * Fetches one page and extracts its excerpt. Expected page/network failures
 * are outcomes, not exceptions: the step is best-effort and a page that cannot
 * be read just leaves the feed excerpt as it was. Transient 429/5xx responses
 * and unexpected extractor crashes throw so Temporal retries or surfaces them.
 * Redirects are followed by hand so every hop passes `refuseUrl`.
 */
export async function fetchPageExcerpt(
  fetchFn: typeof fetch,
  startUrl: string,
  timeoutMs: number = PAGE_TIMEOUT_MS,
  /**
   * When given, every hop's host name is resolved under the page deadline
   * and refused unless all its addresses are public (fails closed).
   */
  lookup?: HostLookup,
  extract: Extractor = extractInWorker,
): Promise<PageFetchResult> {
  const signal = AbortSignal.timeout(timeoutMs);
  let url = startUrl;
  let html: string;
  try {
    for (let hop = 0; ; hop++) {
      const refused = refuseUrl(url);
      if (refused) return { outcome: refused };
      if (lookup && !(await hostAllowed(new URL(url).hostname, lookup, signal))) return { outcome: 'blocked-address' };
      const res = await fetchFn(url, {
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
          'Accept-Language': 'en,zh;q=0.8',
        },
        redirect: 'manual',
        signal,
      });
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        await res.body?.cancel().catch(() => {});
        if (hop >= MAX_REDIRECTS) return { outcome: 'http-error' };
        url = new URL(res.headers.get('location') ?? '', url).toString();
        continue;
      }
      if (res.status === 429 || res.status >= 500) {
        await res.body?.cancel().catch(() => {});
        throw new Error(`${url} returned HTTP ${res.status}`);
      }
      if (res.status === 401 || res.status === 402) {
        await res.body?.cancel().catch(() => {});
        return { outcome: 'paywall' };
      }
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        return { outcome: 'http-error' };
      }
      const contentType = res.headers.get('content-type') ?? '';
      const declaredHtml = /text\/html|application\/xhtml\+xml/i.test(contentType);
      if (contentType !== '' && !declaredHtml) {
        await res.body?.cancel().catch(() => {});
        return { outcome: 'not-html' };
      }
      const bytes = await readCapped(res, PAGE_MAX_BYTES);
      if (!declaredHtml && !looksLikeHtml(bytes)) return { outcome: 'not-html' };
      html = decode(bytes, contentType);
      break;
    }
  } catch (err) {
    if (signal.aborted) return { outcome: 'timeout' };
    if (err instanceof Error && /returned HTTP (?:429|5\d\d)$/.test(err.message)) throw err;
    return { outcome: 'network-error' };
  }
  try {
    return await extract(html, url, signal);
  } catch (err) {
    if (signal.aborted) return { outcome: 'timeout' };
    throw err;
  }
}

export function pageActivities(deps: ActivityDeps) {
  const { db } = deps;
  return {
    /**
     * IDs of the given stories' articles whose excerpt is thin (shorter than
     * `THIN_EXCERPT_CHARS`), in id order. Read-only; the edition workflow
     * calls `enrichArticleExcerpt` on each before summarizing.
     */
    async listThinExcerptArticleIds({ storyIds }: { storyIds: number[] }): Promise<number[]> {
      if (storyIds.length === 0) return [];
      return db
        .select({ id: schema.articles.id })
        .from(schema.articles)
        .innerJoin(schema.storyArticles, eq(schema.storyArticles.articleId, schema.articles.id))
        .where(
          and(
            inArray(schema.storyArticles.storyId, storyIds),
            lt(sql`length(${schema.articles.excerpt})`, THIN_EXCERPT_CHARS),
          ),
        )
        .orderBy(schema.articles.id)
        .all()
        .map((r) => r.id);
    },

    /**
     * Fetches one article's page and, if it yields usable text longer than
     * the stored excerpt, replaces the excerpt with a capped plain-text one.
     * Idempotent: once enriched the excerpt is no longer thin, so a retry or
     * a re-run fetches nothing (`not-thin`). Expected failures (paywall,
     * non-HTML, timeout, 4xx) are returned as outcomes; 429/5xx and
     * unexpected extractor crashes throw so Temporal retries or surfaces them.
     */
    async enrichArticleExcerpt({ articleId }: { articleId: number }): Promise<PageExcerptResult> {
      const article = db
        .select({ url: schema.articles.canonicalUrl, excerpt: schema.articles.excerpt })
        .from(schema.articles)
        .where(eq(schema.articles.id, articleId))
        .get();
      if (!article) throw ApplicationFailure.nonRetryable(`Unknown article ${articleId}`, 'ArticleNotFound');
      if (article.excerpt.length >= THIN_EXCERPT_CHARS) return { articleId, outcome: 'not-thin', chars: 0 };
      const result = await fetchPageExcerpt(
        deps.pageFetch ?? deps.fetch,
        article.url,
        PAGE_TIMEOUT_MS,
        deps.lookupHost ?? systemLookup,
      );
      if (result.outcome !== 'enriched' || result.excerpt.length <= article.excerpt.length) {
        return { articleId, outcome: result.outcome === 'enriched' ? 'no-text' : result.outcome, chars: 0 };
      }
      db.update(schema.articles).set({ excerpt: result.excerpt }).where(eq(schema.articles.id, articleId)).run();
      return { articleId, outcome: 'enriched', chars: result.excerpt.length };
    },
  };
}
