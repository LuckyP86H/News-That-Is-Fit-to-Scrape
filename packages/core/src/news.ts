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

/** Rank groups: more distinct sources first, then most recent. */
export function rankGroups<A extends GroupableArticle>(groups: ArticleGroup<A>[], limit: number): ArticleGroup<A>[] {
  // ISO timestamps compare correctly as strings; Math.max would coerce them to NaN.
  // biome-ignore lint/complexity/useMathMinMax: string comparison, not numeric
  const latest = (g: ArticleGroup<A>) => g.articles.reduce((m, a) => (a.seenAt > m ? a.seenAt : m), '');
  const sourceCount = (g: ArticleGroup<A>) => new Set(g.articles.map((a) => a.sourceId)).size;
  return [...groups]
    .sort((x, y) => sourceCount(y) - sourceCount(x) || latest(y).localeCompare(latest(x)))
    .slice(0, limit);
}
