// Page-excerpt extraction: HTML in, a capped plain-text excerpt out. Pure
// and synchronous. Production runs it in a worker thread (page-extract-worker.ts)
// so a pathological page cannot block the activity worker's event loop;
// tests call it directly on fixture HTML.
//
// Library: @mozilla/readability (Firefox Reader View's extraction algorithm,
// zero runtime dependencies) over linkedom (a small DOM, far lighter than
// jsdom). Only a capped excerpt is ever returned — never the article itself.
import { Readability } from '@mozilla/readability';
import { parseHTML } from 'linkedom';

/**
 * The stored excerpt's cap. 600 characters (the feed cap) left the writer too
 * little to find a specific detail; 2000 is the opening of an article, still
 * never the whole of a long one. It is stored in the local database and is
 * part of the model prompts, so it goes to a hosted provider when one is in a
 * chain (config/newsroom.json); NEWSROOM_LOCAL_ONLY=1 keeps it on this machine.
 */
export const PAGE_EXCERPT_CHARS = 2000;
/** Extracted text shorter than this is not usable source material (a cookie wall, a JS shell). */
export const MIN_USABLE_CHARS = 120;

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
