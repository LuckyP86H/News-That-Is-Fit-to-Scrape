// Page excerpts (pre-summarize enrichment): for a clustered article whose feed
// excerpt is empty or near-empty, fetch its page and keep a short plain-text
// excerpt so the summarizer has source text, not just a title.
//
// Library: @mozilla/readability (Firefox Reader View's extraction algorithm,
// zero runtime dependencies) over linkedom (a small DOM, far lighter than
// jsdom). Only a capped excerpt is ever stored — never the article itself.

import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { Readability } from '@mozilla/readability';
import { schema } from '@newsroom/core/db';
import { ApplicationFailure } from '@temporalio/activity';
import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import { parseHTML } from 'linkedom';
import { type ActivityDeps, USER_AGENT } from './deps.ts';

/** A feed excerpt shorter than this many characters counts as "thin" and is worth a page fetch. */
export const THIN_EXCERPT_CHARS = 80;
/** The stored excerpt's cap — the same 600 characters `normalizeFeed` keeps from a feed. */
export const PAGE_EXCERPT_CHARS = 600;
/** Extracted text shorter than this is not usable source material (a cookie wall, a JS shell). */
export const MIN_USABLE_CHARS = 120;
// 15 s: qbitai.com pages took 4–10 s on 2026-11-28; still well inside the 30 s activity timeout.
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

/** Collapses whitespace and caps the text the way the feed excerpts are capped. */
export function capText(text: string, max: number = PAGE_EXCERPT_CHARS): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

const PAYWALL_PHRASES =
  /subscribe to (?:continue|read)|subscribers? only|to continue reading|already a subscriber|sign in to (?:continue|read)|create a free account to|this (?:article|content) is (?:for|available to) (?:paid )?subscribers|订阅后|付费阅读|登录后(?:查看|阅读)/i;

/** True when the page's JSON-LD marks it as not free to read (Google's paywalled-content markup). */
function markedNotFree(html: string): boolean {
  return /"isAccessibleForFree"\s*:\s*(?:false|"false")/i.test(html);
}

/** Inline styles that hide an element: display:none, visibility:hidden, or zero width and height. */
const HIDDEN_STYLE =
  /display\s*:\s*none|visibility\s*:\s*hidden|^(?=.*(?:^|;)\s*width\s*:\s*0(?:px)?\s*(?:;|$))(?=.*(?:^|;)\s*height\s*:\s*0(?:px)?\s*(?:;|$))/i;

/** A broken tag that parsed as text ("< img src=...>"). Named tags only, so "x < y and z > w" survives. */
const MARKUP_LEFTOVER =
  /<\s*\/?\s*(?:img|a|p|div|span|br|hr|script|style|iframe|video|audio|source|figure|picture|svg|input|meta|link)\b[^<>]*>/gi;

/**
 * Byline boilerplate that Readability keeps at the top of an article body
 * and that tells the summarizer nothing. qbitai.com (verified on all nine
 * 2026-11-27 articles): a "2026-11-27 15:39:18 来源：量子位" date-and-source
 * line and an "<author> 发自 凹非寺 量子位 | 公众号 QbitAI" dateline.
 */
const BOILERPLATE: RegExp[] = [
  /\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(?::\d{2})?\s+来源[：:]\s*量子位/g,
  /(?:[\p{Script=Han}A-Za-z·]{1,12}\s+)?发自\s+凹非寺\s*量子位\s*[|｜]\s*公众号\s*QbitAI/giu,
];

/** Plain text with markup-shaped leftovers (broken tags that parsed as text) removed, whitespace collapsed. */
function cleanText(text: string): string {
  let t = text.replace(MARKUP_LEFTOVER, ' ');
  for (const pattern of BOILERPLATE) t = t.replace(pattern, ' ');
  return capText(t, 4 * PAGE_EXCERPT_CHARS);
}

export type ExtractResult = { outcome: 'enriched'; excerpt: string } | { outcome: 'paywall' | 'no-text' };

/**
 * Extracts a capped plain-text excerpt from one HTML page. Pure, so it is
 * unit-tested on fixture HTML. A page marked not-free, or a short text that
 * reads like a subscription prompt, is a paywall; text too short to be
 * source material is `no-text`. Readability's own fallback (the page's meta
 * description) is accepted when the article body cannot be found.
 */
export function extractExcerpt(html: string, url: string): ExtractResult {
  if (markedNotFree(html)) return { outcome: 'paywall' };
  let text = '';
  try {
    // Content after </body> or </html> belongs in the body (the HTML parsing
    // spec moves it there; browsers do). linkedom keeps it outside, and
    // Readability then crashes walking up to <body> — seen on devnull.land,
    // whose <main> follows </html>. Dropping the two closing tags matches
    // what a browser builds.
    const { document } = parseHTML(html.replace(/<\/(?:body|html)\s*>/gi, ''));
    // Readability resolves relative links against the document's URL; linkedom has none, so set a base.
    const head = document.querySelector('head');
    if (head && !document.querySelector('base')) {
      const base = document.createElement('base');
      base.setAttribute('href', url);
      head.prepend(base);
    }
    // Hidden elements are not article text. qbitai.com, for one, puts a
    // zero-size div holding a malformed "< img ...>" (text, not a tag) at the
    // top of every article body, and Readability keeps it.
    for (const el of document.querySelectorAll('[hidden], [aria-hidden="true"], [style]')) {
      if (
        el.hasAttribute('hidden') ||
        el.getAttribute('aria-hidden') === 'true' ||
        HIDDEN_STYLE.test(el.getAttribute('style') ?? '')
      ) {
        el.remove();
      }
    }
    const article = new Readability(document as unknown as Document, { charThreshold: 200 }).parse();
    text = cleanText(article?.textContent ?? '');
    if (text.length < MIN_USABLE_CHARS) text = cleanText(article?.excerpt ?? '');
  } catch {
    return { outcome: 'no-text' };
  }
  if (text.length < 4 * MIN_USABLE_CHARS && PAYWALL_PHRASES.test(text)) return { outcome: 'paywall' };
  if (text.length < MIN_USABLE_CHARS) return { outcome: 'no-text' };
  return { outcome: 'enriched', excerpt: capText(text) };
}

/** Literal loopback, private, link-local and unspecified addresses, plus localhost names. */
function isPrivateHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  if (h.includes(':'))
    return (
      h === '::' ||
      h === '::1' ||
      h.startsWith('fc') ||
      h.startsWith('fd') ||
      h.startsWith('fe80') ||
      h.startsWith('::ffff:')
    );
  return false;
}

/** Resolves a host name to its addresses (injected so tests never touch DNS). */
export type HostLookup = (hostname: string) => Promise<string[]>;

/** The production lookup: every A/AAAA address the system resolver returns. */
export const systemLookup: HostLookup = async (hostname) =>
  (await dnsLookup(hostname, { all: true })).map((a) => a.address);

/**
 * True when a host name resolves to any loopback, private or link-local
 * address, so a public-looking name pointing inside the owner's network is
 * refused like a literal private address. A host that does not resolve is
 * not refused here; the fetch then fails as a network error. This checks
 * the resolution before the fetch, not the fetch's own connection (a DNS
 * rebinding race is not covered).
 */
async function resolvesPrivate(hostname: string, lookup: HostLookup): Promise<boolean> {
  const h = hostname.replace(/^\[|\]$/g, '');
  if (isIP(h)) return false; // literal addresses are refuseUrl's job
  let addresses: string[];
  try {
    addresses = await lookup(h);
  } catch {
    return false;
  }
  return addresses.some(isPrivateHost);
}

/** Why a URL may not be fetched, or null when it may. */
export function refuseUrl(raw: string): 'unsupported-host' | 'blocked-address' | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return 'blocked-address';
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return 'blocked-address';
  if (isPrivateHost(u.hostname)) return 'blocked-address';
  if (UNSUPPORTED_HOSTS.has(u.hostname.toLowerCase())) return 'unsupported-host';
  return null;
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
 * Fetches one page and extracts its excerpt. Every expected failure is an
 * outcome, not an exception: the step is best-effort and a page that cannot
 * be read just leaves the feed excerpt as it was. Only 429 and 5xx throw
 * (retryable), so Temporal retries a transiently failing site once more.
 * Redirects are followed by hand so every hop passes `refuseUrl`.
 */
export async function fetchPageExcerpt(
  fetchFn: typeof fetch,
  startUrl: string,
  timeoutMs: number = PAGE_TIMEOUT_MS,
  /** When given, every hop's host name is resolved and refused if it points at a private address. */
  lookup?: HostLookup,
): Promise<PageFetchResult> {
  const signal = AbortSignal.timeout(timeoutMs);
  let url = startUrl;
  try {
    for (let hop = 0; ; hop++) {
      const refused = refuseUrl(url);
      if (refused) return { outcome: refused };
      if (lookup && (await resolvesPrivate(new URL(url).hostname, lookup))) return { outcome: 'blocked-address' };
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
      return extractExcerpt(decode(bytes, contentType), url);
    }
  } catch (err) {
    if (signal.aborted) return { outcome: 'timeout' };
    if (err instanceof Error && /returned HTTP (?:429|5\d\d)$/.test(err.message)) throw err;
    return { outcome: 'network-error' };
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
     * non-HTML, timeout, 4xx) are returned as outcomes; 429/5xx throw so
     * Temporal retries.
     */
    async enrichArticleExcerpt({ articleId }: { articleId: number }): Promise<PageExcerptResult> {
      const article = db
        .select({ url: schema.articles.canonicalUrl, excerpt: schema.articles.excerpt })
        .from(schema.articles)
        .where(eq(schema.articles.id, articleId))
        .get();
      if (!article) throw ApplicationFailure.nonRetryable(`Unknown article ${articleId}`, 'ArticleNotFound');
      if (article.excerpt.length >= THIN_EXCERPT_CHARS) return { articleId, outcome: 'not-thin', chars: 0 };
      const result = await fetchPageExcerpt(deps.fetch, article.url, PAGE_TIMEOUT_MS, deps.lookupHost ?? systemLookup);
      if (result.outcome !== 'enriched' || result.excerpt.length <= article.excerpt.length) {
        return { articleId, outcome: result.outcome === 'enriched' ? 'no-text' : result.outcome, chars: 0 };
      }
      db.update(schema.articles).set({ excerpt: result.excerpt }).where(eq(schema.articles.id, articleId)).run();
      return { articleId, outcome: 'enriched', chars: result.excerpt.length };
    },
  };
}
