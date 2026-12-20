// Pure news helpers: no I/O, safe anywhere (activities, tests, even workflow code).

const TRACKING_PARAMS = /^(utm_|fbclid$|gclid$|mc_cid$|mc_eid$|ref$|ref_src$|cmpid$|guccounter$)/i;

/** Canonical form of an article URL, used as its unique key: https, no fragment, no tracking params, no trailing slash. */
export function canonicalizeUrl(raw: string): string {
  const url = new URL(raw.trim());
  url.protocol = 'https:';
  url.hash = '';
  url.hostname = url.hostname.toLowerCase().replace(/^www\./, '');
  for (const key of [...url.searchParams.keys()]) {
    if (TRACKING_PARAMS.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, '');
  return url.toString();
}

const STOPWORDS = new Set(
  'a an and are as at be by for from has have in is it its new of on or the to with how what why who will says say its this that after over into than more about up out your you we our'.split(
    ' ',
  ),
);
const HAN = /\p{Script=Han}/u;

/** Words of a title (Latin) plus character bigrams (Chinese), lowercased, stopwords removed. */
export function titleTokens(title: string): Set<string> {
  const tokens = new Set<string>();
  const normalized = title.toLowerCase().normalize('NFKC');
  for (const word of normalized.split(/[^\p{L}\p{N}]+/u)) {
    if (!word) continue;
    if (HAN.test(word)) {
      const chars = [...word];
      chars.slice(1).forEach((next, i) => {
        tokens.add(`${chars[i]}${next}`);
      });
      if (chars.length === 1) tokens.add(word);
    } else if (!STOPWORDS.has(word) && word.length > 1) {
      tokens.add(word);
    }
  }
  return tokens;
}

/**
 * The verdict of the Step 10 Hacker News relevance check ("is this about AI?").
 * The model is asked for exactly one word; anything that is not a clear yes or
 * no — extra prose, an empty answer, a refusal — is 'ambiguous'. Callers treat
 * 'ambiguous' as NOT AI (fail closed): the filter's job is to keep the edition
 * AI-only, and an unreadable verdict is recorded in `llm_calls` either way.
 */
export type AiRelevanceVerdict = 'yes' | 'no' | 'ambiguous';

export function parseAiRelevance(text: string): AiRelevanceVerdict {
  const first =
    text
      .trim()
      .toLowerCase()
      .replace(/[^a-z]/g, ' ')
      .trim()
      .split(/\s+/)[0] ?? '';
  if (first === 'yes') return 'yes';
  if (first === 'no') return 'no';
  return 'ambiguous';
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return inter / (a.size + b.size - inter);
}

export interface GroupableArticle {
  id: number;
  title: string;
  sourceId: string;
  /** ISO time used for the "same window" check and ranking. */
  seenAt: string;
  /** Optional feed language ('en' | 'zh') for cross-timezone bilingual diversity quotas. */
  language?: 'en' | 'zh';
}

export interface ArticleGroup<A extends GroupableArticle> {
  articles: A[];
  /** Headline of the group: the earliest article's title. */
  headline: string;
}

/**
 * Greedy title grouping: each article joins the first group containing a similar title
 * (Jaccard >= threshold) within `windowHours`; otherwise it starts a new group.
 */
export function groupArticles<A extends GroupableArticle>(
  input: readonly A[],
  { threshold = 0.5, windowHours = 36 }: { threshold?: number; windowHours?: number } = {},
): ArticleGroup<A>[] {
  type Member = { article: A; tokens: Set<string>; time: number };
  const sorted = [...input].sort((x, y) => x.seenAt.localeCompare(y.seenAt));
  const groups: { headline: string; members: Member[] }[] = [];
  const windowMs = windowHours * 3_600_000;
  for (const article of sorted) {
    const member: Member = { article, tokens: titleTokens(article.title), time: Date.parse(article.seenAt) };
    const home = groups.find((g) =>
      g.members.some(
        (other) => Math.abs(other.time - member.time) <= windowMs && jaccard(member.tokens, other.tokens) >= threshold,
      ),
    );
    if (home) home.members.push(member);
    else groups.push({ headline: article.title, members: [member] });
  }
  return groups.map((g) => ({ headline: g.headline, articles: g.members.map((m) => m.article) }));
}

export interface RankGroupsOptions {
  /** Minimum slots reserved for groups containing a Chinese (`zh`) source when available. */
  minZh?: number;
  /** Soft ceiling on single-source groups from the same `sourceId` (relaxed only if needed to fill `limit`). */
  maxPerSource?: number;
  /** Per-additional-story timestamp decay within one single-source feed so prolific outlets don't starve earlier timezones. */
  sourceDecayHours?: number;
  /**
   * Single-source stories per `sourceId` that are already in the edition (or were chosen from a
   * better tier): they count against `maxPerSource`, so a later call cannot exceed the cap again.
   */
  sourceCounts?: ReadonlyMap<string, number>;
}

/**
 * Rank groups: more distinct sources first, then most recent — with optional
 * per-source diminishing returns, single-source ceiling, and bilingual (`zh`) floor.
 */
export function rankGroups<A extends GroupableArticle>(
  groups: ArticleGroup<A>[],
  limit: number,
  options?: RankGroupsOptions,
): ArticleGroup<A>[] {
  if (limit <= 0 || groups.length === 0) return [];
  // ISO timestamps compare correctly as strings; Math.max would coerce them to NaN.
  // biome-ignore lint/complexity/useMathMinMax: string comparison, not numeric
  const latest = (g: ArticleGroup<A>) => g.articles.reduce((m, a) => (a.seenAt > m ? a.seenAt : m), '');
  const sourceCount = (g: ArticleGroup<A>) => new Set(g.articles.map((a) => a.sourceId)).size;
  if (!options) {
    return [...groups]
      .sort((x, y) => sourceCount(y) - sourceCount(x) || latest(y).localeCompare(latest(x)))
      .slice(0, limit);
  }

  const decayMs = (options.sourceDecayHours ?? 0) * 3_600_000;
  const bySource = new Map<string, ArticleGroup<A>[]>();
  for (const g of groups) {
    if (sourceCount(g) === 1 && g.articles[0]) {
      const sid = g.articles[0].sourceId;
      bySource.set(sid, [...(bySource.get(sid) ?? []), g]);
    }
  }
  const localRank = new Map<ArticleGroup<A>, number>();
  for (const list of bySource.values()) {
    list
      .sort((x, y) => latest(y).localeCompare(latest(x)))
      .forEach((g, idx) => {
        localRank.set(g, idx);
      });
  }
  const effectiveScore = (g: ArticleGroup<A>): number => {
    const parsed = Date.parse(latest(g));
    const base = Number.isNaN(parsed) ? 0 : parsed;
    return base - (localRank.get(g) ?? 0) * decayMs;
  };

  const sorted = [...groups].sort(
    (x, y) =>
      sourceCount(y) - sourceCount(x) || effectiveScore(y) - effectiveScore(x) || latest(y).localeCompare(latest(x)),
  );

  const isZh = (g: ArticleGroup<A>) => g.articles.some((a) => a.language === 'zh');
  const maxPerSource = options.maxPerSource ?? Number.POSITIVE_INFINITY;
  const zhFloor = Math.min(options.minZh ?? 0, limit, sorted.filter(isZh).length);

  const selected = new Set<ArticleGroup<A>>();
  const sourceUsed = new Map<string, number>(options.sourceCounts ?? []);
  const canTake = (g: ArticleGroup<A>): boolean => {
    if (sourceCount(g) > 1 || !g.articles[0]) return true;
    return (sourceUsed.get(g.articles[0].sourceId) ?? 0) < maxPerSource;
  };
  const take = (g: ArticleGroup<A>) => {
    selected.add(g);
    if (sourceCount(g) === 1 && g.articles[0]) {
      const sid = g.articles[0].sourceId;
      sourceUsed.set(sid, (sourceUsed.get(sid) ?? 0) + 1);
    }
  };

  // Reserve the bilingual floor first (in rank order, respecting maxPerSource when possible).
  for (const g of sorted) {
    if (selected.size >= zhFloor) break;
    if (isZh(g) && canTake(g)) take(g);
  }
  for (const g of sorted) {
    if (selected.size >= zhFloor) break;
    if (isZh(g) && !selected.has(g)) take(g);
  }

  // Fill remaining slots in decayed rank order respecting maxPerSource.
  for (const g of sorted) {
    if (selected.size >= limit) break;
    if (!selected.has(g) && canTake(g)) take(g);
  }
  // If caps left room because other feeds were quiet, relax maxPerSource to fill up to limit.
  for (const g of sorted) {
    if (selected.size >= limit) break;
    if (!selected.has(g)) take(g);
  }

  return sorted.filter((g) => selected.has(g));
}

const HAN_GLOBAL = /\p{Script=Han}/gu;
const HAN_RUN = /(\p{Script=Han}+)/gu;

/**
 * Minimum Han-weighted excerpt length that can ground a summary (proposal 2.1 minimum body
 * gate). Below it a candidate is a last resort for the edition, and the writer gets the strict
 * one-sentence brief.
 */
export const MIN_EFFECTIVE_EXCERPT_CHARS = 150;

/**
 * Overlap tokens for the teaser rule: Han runs are split from Latin and digit runs first, so a
 * name glued to Chinese text ("前Halcyon团队") yields the same "halcyon" token as the headline's
 * "Halcyon V1" — `titleTokens` alone turns a glued run into character bigrams ("ha", "al", …),
 * which made an on-topic qbitai excerpt share nothing with its own headline.
 */
const overlapTokens = (text: string) => titleTokens(text.replace(HAN_RUN, ' $1 '));

/** Han-weighted effective character count of source excerpts (Chinese carries ~2.5x density per char). */
export function effectiveExcerptChars(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  const han = (trimmed.match(HAN_GLOBAL) ?? []).length;
  return Math.round(trimmed.length + han * 1.5);
}

/**
 * The distinct excerpts of a group, in order. Two feeds carrying the same wire
 * teaser give the writer one piece of text, not two: counting it twice would
 * let an 80-character stub pass the 150-character minimum body gate (and skip
 * the strict thin-source brief) purely by being syndicated.
 */
export function uniqueExcerpts(excerpts: readonly string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const excerpt of excerpts) {
    const trimmed = excerpt.trim();
    if (!trimmed) continue;
    const key = trimmed.replace(/\s+/g, ' ').toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(trimmed);
  }
  return unique;
}

/** Effective characters of a group's distinct excerpts combined (see `uniqueExcerpts`). */
export function combinedExcerptChars(excerpts: readonly string[]): number {
  return effectiveExcerptChars(uniqueExcerpts(excerpts).join('\n'));
}

export type GroupSufficiency = { ok: true } | { ok: false; reason: 'empty-or-too-short' | 'off-topic-teaser' };

const TRUNCATED_EXCERPT_END = /(?:\[\u2026\]|\[\.\.\.\]|…|\.\.\.)\s*$/u;

/**
 * Post-enrichment input-sufficiency check for a candidate story group:
 * - Rejects zero-body / ultra-short stubs (`< minEffectiveChars`, default 150) that force title fabrication.
 * - Rejects un-enriched short RSS anecdote hooks (`< thinChars`, default 500) that either share zero
 *   content tokens with the headline, or are ellipsis-truncated teaser hooks (`[…]` / `…` / `...`) sharing
 *   at most one incidental token and `< 25%` of the headline (e.g. a paywalled 337-char 1916 Piggly Wiggly
 *   grocery anecdote ending in `[…]` that shares only `"shopping"` with `"AI shopping is glitchy..."`).
 */
export function assessGroupSufficiency(
  articles: readonly { title: string; excerpt: string }[],
  {
    minEffectiveChars = MIN_EFFECTIVE_EXCERPT_CHARS,
    thinChars = 500,
  }: { minEffectiveChars?: number; thinChars?: number } = {},
): GroupSufficiency {
  const combinedExcerpt = uniqueExcerpts(articles.map((a) => a.excerpt)).join('\n');
  if (effectiveExcerptChars(combinedExcerpt) < minEffectiveChars) {
    return { ok: false, reason: 'empty-or-too-short' };
  }
  const longestRaw = articles.reduce((max, a) => Math.max(max, a.excerpt.trim().length), 0);
  if (longestRaw < thinChars) {
    const rawTitles = articles.map((a) => a.title).join(' ');
    const headlineToks = overlapTokens(rawTitles);
    const excerptToks = overlapTokens(combinedExcerpt);
    const matched: string[] = [];
    for (const t of headlineToks) if (excerptToks.has(t)) matched.push(t);
    if (headlineToks.size >= 2 && excerptToks.size >= 5 && matched.length === 0) {
      return { ok: false, reason: 'off-topic-teaser' };
    }
    const onlyMatch = matched[0] ?? '';
    if (
      TRUNCATED_EXCERPT_END.test(combinedExcerpt) &&
      headlineToks.size >= 4 &&
      excerptToks.size >= 15 &&
      matched.length === 1 &&
      1 / headlineToks.size < 0.25 &&
      /^[a-z0-9]+$/.test(onlyMatch) &&
      new RegExp(`\\b${onlyMatch}\\b`).test(rawTitles)
    ) {
      return { ok: false, reason: 'off-topic-teaser' };
    }
  }
  return { ok: true };
}
