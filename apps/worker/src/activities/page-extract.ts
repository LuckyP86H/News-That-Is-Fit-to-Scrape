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

const MAX_WORD_BACKTRACK = 40;
const TOKEN_CHAR = /^(?!\p{Script=Han})[\p{L}\p{N}%‰°]/u;
const MID_TOKEN_PUNCT = /^[.,:'’\-/$€£¥₹]/;
const TOKEN_ALNUM = /^(?!\p{Script=Han})[\p{L}\p{N}]/u;

function cutsMidToken(t: string, cut: number): boolean {
  const prev = t[cut - 1] ?? '';
  const next = t[cut] ?? '';
  if (prev === '' || next === '' || /[\s\p{Script=Han}]/u.test(prev)) return false;
  if (TOKEN_CHAR.test(next)) return true;
  return MID_TOKEN_PUNCT.test(next) && TOKEN_ALNUM.test(t[cut + 1] ?? '');
}

/**
 * Collapses whitespace within each line, preserves single newline boundaries
 * between extracted blocks/paragraphs, and caps length without slicing a word,
 * number, version, currency amount, or UTF-16 surrogate pair mid-token
 * ("reporter Alex…").
 */
export function capText(text: string, max: number = PAGE_EXCERPT_CHARS): string {
  const t = text
    .split(/\r\n|\r|\n|\u2028|\u2029/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
  if (t.length <= max) return t;
  let cut = Math.max(0, max - 1);
  if (cutsMidToken(t, cut)) {
    // Backtrack to the start of the token containing the cut, not only to
    // whitespace: spaceless CJK prose embeds Latin/number tokens with no
    // space in range ("数字增长了50%而且" must not cap to "…增长了5…").
    let start = cut;
    while (
      start > 0 &&
      cut - start <= MAX_WORD_BACKTRACK &&
      (TOKEN_CHAR.test(t[start - 1] ?? '') || MID_TOKEN_PUNCT.test(t[start - 1] ?? ''))
    ) {
      start--;
    }
    if (start < cut && cut - start <= MAX_WORD_BACKTRACK) cut = start;
  }
  if (cut > 0) {
    const code = t.charCodeAt(cut - 1);
    if (code >= 0xd800 && code <= 0xdbff) cut--;
  }
  return `${t.slice(0, cut).trimEnd()}…`;
}

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;
const COMMENT_NODE = 8;

const SKIP_TAGS = new Set(['script', 'style', 'noscript', 'template', 'svg']);
/** Inline tags commonly laid out as separate flex/grid items without HTML whitespace between siblings. */
const INLINE_ITEM_TAGS = new Set([
  'span',
  'a',
  'button',
  'label',
  'time',
  'strong',
  'em',
  'b',
  'i',
  'code',
  'kbd',
  'small',
  'mark',
  'abbr',
  'cite',
  'q',
  'data',
  'output',
  'sub',
  'sup',
  'u',
  's',
]);

/** Inline item or custom element (`<model-card>`), laid out without HTML whitespace. */
function isInlineItem(tag: string): boolean {
  return INLINE_ITEM_TAGS.has(tag) || tag.includes('-');
}
const BLOCK_TAGS = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'caption',
  'dd',
  'details',
  'dialog',
  'div',
  'dl',
  'dt',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'form',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hgroup',
  'li',
  'main',
  'nav',
  'ol',
  'p',
  'pre',
  'section',
  'summary',
  'table',
  'tbody',
  'tfoot',
  'thead',
  'tr',
  'ul',
]);

const NO_SPACE_AFTER = /[\s([{"'“‘/—–\-$€£¥₹，。、：；！？（【《「『）】》」』]$/;
const PREFIX_SYMBOL = /(?:^|[\s([{"'“‘（【《「『])[#+~−]$/;
const NO_SPACE_BEFORE = /^[\s.,:;!?)\]}"'”’%‰°，。、：；！？（【《「『）】》」』]/;
const SPLIT_NUMBER_BEFORE = /\d[.,]$/;
const COMPACT_UNIT = /^(?:[kKmMbBtT]|bn|x|ms|s|GB|MB|TB|KB)\b/;
const DROP_CAP = /(?:^|\s)[A-Z]$/;
const HAN_END = /\p{Script=Han}$/u;
const HAN_START = /^\p{Script=Han}/u;

/** True when two adjacent inline items need a synthetic space to prevent token gluing. */
function needsInlineSpace(prev: string, next: string): boolean {
  if (prev === '' || next === '') return false;
  if (NO_SPACE_AFTER.test(prev) || PREFIX_SYMBOL.test(prev) || NO_SPACE_BEFORE.test(next)) return false;
  if (SPLIT_NUMBER_BEFORE.test(prev) && /^\d/.test(next)) return false;
  if (/\d$/.test(prev) && COMPACT_UNIT.test(next)) return false;
  if (HAN_END.test(prev) && HAN_START.test(next)) return false;
  if (DROP_CAP.test(prev) && /^[a-z]/.test(next)) return false;
  return true;
}

/**
 * Walks Readability's cleaned DOM tree into plain text while keeping block
 * elements (headings, paragraphs, cards, list items, table rows) on separate
 * lines and separating table cells with spaces. Readability's `.textContent`
 * relies on `linkedom`'s raw DOM text concatenation, which glues adjacent
 * elements with zero whitespace ("0%Model B ... $1.32$0.33", 2026-12-29
 * story-520) and erases section boundaries (2026-12-30 story-544).
 */
function nodeToStructuredText(root: Node): string {
  const parts: string[] = [];

  const walk = (node: Node, inPre: boolean, inCode: boolean, inCell: boolean) => {
    if (node.nodeType !== ELEMENT_NODE) return;
    const tag = node.nodeName.toLowerCase();
    if (SKIP_TAGS.has(tag)) return;
    if (tag === 'br' || tag === 'hr') {
      parts.push(inCell ? ' ' : '\n');
      return;
    }

    const isBlock = BLOCK_TAGS.has(tag);
    const isCell = tag === 'td' || tag === 'th';
    const childInPre = inPre || tag === 'pre';
    const childInCode = inCode || tag === 'code';
    const childInCell = inCell || isCell;
    const sep = isBlock ? (inCell ? ' ' : '\n') : isCell ? ' ' : '';
    if (sep) parts.push(sep);

    let prevTag = '';
    for (const child of node.childNodes) {
      if (child.nodeType === COMMENT_NODE) continue;
      if (child.nodeType === TEXT_NODE) {
        const raw = child.nodeValue ?? '';
        const text = childInPre ? raw : raw.replace(/\s+/g, ' ');
        if (text !== '') {
          parts.push(text);
          prevTag = '';
        }
        continue;
      }
      if (child.nodeType !== ELEMENT_NODE) continue;

      const childTag = child.nodeName.toLowerCase();
      const before = parts.length;
      const last = parts.at(-1) ?? '';
      const beforeLast = parts.at(-2) ?? '';
      walk(child, childInPre, childInCode, childInCell);
      if (parts.length === before) continue;

      // Modern CSS flex/grid rows put sibling `<span>`/`<a>` columns back-to-back with no
      // whitespace node (`<p><span>01 / 03</span><a>Model</a><span>#1 ranked</span></p>`).
      if (!childInPre && !childInCode && isInlineItem(prevTag) && isInlineItem(childTag)) {
        const prev = last.length >= 2 ? last : beforeLast.slice(-2) + last;
        let next = parts[before] ?? '';
        for (let i = before + 1; i < parts.length && next.length < 4; i++) next += parts[i];
        if (needsInlineSpace(prev, next)) parts.splice(before, 0, ' ');
      }
      prevTag = childTag;
    }

    if (sep) parts.push(sep);
  };

  walk(root, false, false, false);
  return parts.join('');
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
 * Runs linkedom + Readability under a narrow `try-catch` so malformed HTML
 * parser crashes return `null` without swallowing bugs in our own walker.
 */
function parseArticle(html: string, url: string) {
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
    return new Readability(document as unknown as Document, {
      charThreshold: 200,
      serializer: (node: Node) => node,
    }).parse();
  } catch {
    return null;
  }
}

/**
 * Extracts a capped plain-text excerpt from one HTML page. Pure, so it is
 * unit-tested on fixture HTML. A page marked not-free, or a short text that
 * reads like a subscription prompt, is a paywall; text too short to be
 * source material is `no-text`. Readability's own fallback (the page's meta
 * description) is accepted when the article body cannot be found.
 */
export function extractExcerpt(html: string, url: string): ExtractResult {
  if (markedNotFree(html)) return { outcome: 'paywall' };
  const article = parseArticle(html, url);
  if (!article) return { outcome: 'no-text' };
  let text = cleanText(article.content ? nodeToStructuredText(article.content) : (article.textContent ?? ''));
  if (text.length < MIN_USABLE_CHARS) text = cleanText(article.excerpt ?? '');
  if (text.length < 4 * MIN_USABLE_CHARS && PAYWALL_PHRASES.test(text)) return { outcome: 'paywall' };
  if (text.length < MIN_USABLE_CHARS) return { outcome: 'no-text' };
  return { outcome: 'enriched', excerpt: capText(text) };
}
