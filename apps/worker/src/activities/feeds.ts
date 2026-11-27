import { canonicalizeUrl, hackerNewsItemUrl, SOURCES } from '@newsroom/core';
import { schema } from '@newsroom/core/db';
import { ApplicationFailure } from '@temporalio/activity';
import { and, eq, gte, isNull, notInArray } from 'drizzle-orm';
import { parseFeed } from 'feedsmith';
import { type ActivityDeps, USER_AGENT } from './deps.ts';
import { CANDIDATE_WINDOW_HOURS } from './stories.ts';

export interface FeedItem {
  url: string;
  title: string;
  excerpt: string;
  publishedAt: string | null;
}

export interface FetchFeedResult {
  sourceId: string;
  notModified: boolean;
  itemsInFeed: number;
  itemsRecent: number;
  inserted: number;
}

type Loose = Record<string, unknown>;
const isObj = (v: unknown): v is Loose => typeof v === 'object' && v !== null;

/** Feed text fields are strings (RSS, JSON Feed) or { value } objects (Atom). */
function textOf(v: unknown): string {
  if (typeof v === 'string') return v;
  if (isObj(v) && typeof v.value === 'string') return v.value;
  return '';
}

/** Decodes numeric character references (&#8212; and &#x2014;); invalid code points are left as they are. */
function decodeNumeric(text: string): string {
  return text.replace(/&#(?:x([0-9a-f]+)|(\d+));/gi, (match, hex: string | undefined, dec: string | undefined) => {
    const code = hex ? Number.parseInt(hex, 16) : Number(dec);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });
}

function plainText(html: string, max: number): string {
  const text = decodeNumeric(html.replace(/<[^>]+>/g, ' '))
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function toIso(v: unknown): string | null {
  const s = textOf(v);
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

function linkOf(item: Loose): string {
  if (typeof item.link === 'string') return item.link;
  if (typeof item.url === 'string') return item.url; // JSON Feed
  if (Array.isArray(item.links)) {
    const links = item.links.filter(isObj);
    const alt = links.find((l) => l.rel === 'alternate' || l.rel === undefined) ?? links[0];
    if (alt && typeof alt.href === 'string') return alt.href;
  }
  return '';
}

/** Normalizes RSS, Atom, RDF and JSON Feed items into one shape. Items without a usable link or title are dropped. */
export function normalizeFeed(xml: string): FeedItem[] {
  const parsed = parseFeed(xml);
  const feed = parsed.feed as unknown as Loose;
  const raw = (Array.isArray(feed.items) ? feed.items : Array.isArray(feed.entries) ? feed.entries : []).filter(isObj);
  const items: FeedItem[] = [];
  for (const item of raw) {
    const title = plainText(textOf(item.title), 300);
    const link = linkOf(item);
    if (!title || !link) continue;
    let url: string;
    try {
      url = canonicalizeUrl(link);
    } catch {
      continue;
    }
    const dc = isObj(item.dc) ? item.dc : {};
    const excerpt = plainText(
      textOf(item.description) || textOf(item.summary) || textOf(item.content_text) || textOf(item.contentText),
      600,
    );
    const publishedAt =
      toIso(item.pubDate) ??
      toIso(item.published) ??
      toIso(item.updated) ??
      toIso(item.date_published) ??
      toIso(item.datePublished) ??
      toIso(dc.date);
    items.push({ url, title, excerpt, publishedAt });
  }
  return items;
}

/** Parses the Hacker News top-stories response (a JSON array of item IDs). Non-numeric entries are dropped. */
export function parseHackerNewsTopStories(text: string): number[] {
  const parsed: unknown = JSON.parse(text);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
}

/**
 * Normalizes one Hacker News API item into a feed item (Step 10). Only live
 * stories with a title survive: jobs, comments, deleted and dead items are
 * dropped. An item without its own URL links to its Hacker News page.
 */
export function normalizeHackerNewsItem(raw: unknown): FeedItem | null {
  if (!isObj(raw)) return null;
  if (raw.deleted === true || raw.dead === true) return null;
  if (raw.type !== undefined && raw.type !== 'story') return null;
  const title = plainText(typeof raw.title === 'string' ? raw.title : '', 300);
  if (!title) return null;
  const id = typeof raw.id === 'number' ? raw.id : 0;
  const link = typeof raw.url === 'string' && raw.url !== '' ? raw.url : `https://news.ycombinator.com/item?id=${id}`;
  let url: string;
  try {
    url = canonicalizeUrl(link);
  } catch {
    return null;
  }
  const excerpt = plainText(typeof raw.text === 'string' ? raw.text : '', 600);
  const publishedAt =
    typeof raw.time === 'number' && Number.isFinite(raw.time) ? new Date(raw.time * 1000).toISOString() : null;
  return { url, title, excerpt, publishedAt };
}

export function feedActivities(deps: ActivityDeps) {
  const { db } = deps;

  /**
   * The Hacker News branch of `fetchFeed` (Step 10), following the feed
   * branch's discipline: same result shape, same recency window and per-source
   * cap, articles inserted once per canonical URL, 404/410 non-retryable and
   * 429/5xx retryable. The API has no ETag contract worth honouring here, and
   * an item that fails to load is skipped, not fatal — the top list churns.
   * Relevance ("is this about AI?") is NOT decided here: these articles are
   * candidates until the llm queue's `checkHackerNewsArticle` has run, which
   * the edition workflow does before clustering (see workflows/index.ts).
   */
  async function fetchHackerNews(sourceId: string, feedUrl: string): Promise<FetchFeedResult> {
    const res = await deps.fetch(feedUrl, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(20_000),
    });
    const fetchedAt = deps.now().toISOString();
    if (res.status === 404 || res.status === 410) {
      throw ApplicationFailure.nonRetryable(`${feedUrl} returned HTTP ${res.status}`, 'FeedNotFound');
    }
    if (res.status === 429 || res.status >= 500) {
      throw new Error(`${feedUrl} returned HTTP ${res.status}`);
    }
    if (!res.ok) {
      throw ApplicationFailure.nonRetryable(`${feedUrl} returned HTTP ${res.status}`, 'FeedRejected');
    }
    let ids: number[];
    try {
      ids = parseHackerNewsTopStories(await res.text());
    } catch (err) {
      throw ApplicationFailure.nonRetryable(`Could not parse ${feedUrl}: ${String(err)}`, 'FeedParseError');
    }
    // The RSS branch's discipline, in its order: the recency filter applies
    // BEFORE the per-source cap, so the cap counts recent items only.
    // Items are walked in the API's ranked order and the walk stops once
    // the cap is filled — a stale item at the top of the list can no longer
    // crowd out a recent one below it. `itemsInFeed` counts the top-stories
    // list itself, the analogue of the RSS branch's parsed-item count.
    const cutoff = deps.now().getTime() - deps.maxItemAgeHours * 3_600_000;
    const recent: FeedItem[] = [];
    for (const id of ids) {
      if (recent.length >= deps.maxItemsPerFeed) break;
      try {
        const itemRes = await deps.fetch(hackerNewsItemUrl(id), {
          headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
          signal: AbortSignal.timeout(20_000),
        });
        if (!itemRes.ok) continue;
        const item = normalizeHackerNewsItem(await itemRes.json());
        if (!item) continue;
        if (item.publishedAt !== null && Date.parse(item.publishedAt) < cutoff) continue;
        recent.push(item);
      } catch {}
    }
    let inserted = 0;
    db.transaction((tx) => {
      for (const item of recent) {
        const r = tx
          .insert(schema.articles)
          .values({
            sourceId,
            canonicalUrl: item.url,
            title: item.title,
            excerpt: item.excerpt,
            publishedAt: item.publishedAt,
            firstSeenAt: fetchedAt,
          })
          .onConflictDoNothing({ target: schema.articles.canonicalUrl })
          .run();
        inserted += r.changes;
      }
      tx.update(schema.sources).set({ lastFetchedAt: fetchedAt }).where(eq(schema.sources.id, sourceId)).run();
    });
    return { sourceId, notModified: false, itemsInFeed: ids.length, itemsRecent: recent.length, inserted };
  }

  return {
    /**
     * Syncs the code-defined source list into the database and returns the active source IDs.
     * The code list is the source of truth: listed sources are (re)activated, sources dropped from it are deactivated.
     */
    async listSources(): Promise<string[]> {
      for (const s of SOURCES) {
        db.insert(schema.sources)
          .values({ id: s.id, name: s.name, feedUrl: s.feedUrl, language: s.language, active: true })
          .onConflictDoUpdate({
            target: schema.sources.id,
            set: { name: s.name, feedUrl: s.feedUrl, language: s.language, active: true },
          })
          .run();
      }
      db.update(schema.sources)
        .set({ active: false })
        .where(
          notInArray(
            schema.sources.id,
            SOURCES.map((s) => s.id),
          ),
        )
        .run();
      return db
        .select({ id: schema.sources.id })
        .from(schema.sources)
        .where(eq(schema.sources.active, true))
        .all()
        .map((r) => r.id);
    },

    /**
     * Fetches one feed and stores its recent items. Safe to run twice: articles are unique by canonical URL.
     * Network errors, 429 and 5xx throw ordinary errors (Temporal retries them);
     * 404/410, other 4xx and unparseable feeds fail non-retryably.
     */
    async fetchFeed({ sourceId }: { sourceId: string }): Promise<FetchFeedResult> {
      const source = db.select().from(schema.sources).where(eq(schema.sources.id, sourceId)).get();
      if (!source) throw ApplicationFailure.nonRetryable(`Unknown source "${sourceId}"`, 'FeedNotFound');
      // Step 10: Hacker News is an API, not a feed — it has its own branch below.
      if (SOURCES.find((s) => s.id === sourceId)?.kind === 'hackernews') {
        return fetchHackerNews(sourceId, source.feedUrl);
      }

      const headers: Record<string, string> = {
        'User-Agent': USER_AGENT,
        Accept:
          'application/rss+xml, application/atom+xml, application/xml, text/xml, application/feed+json;q=0.9, */*;q=0.5',
      };
      if (source.etag) headers['If-None-Match'] = source.etag;
      if (source.lastModified) headers['If-Modified-Since'] = source.lastModified;

      const res = await deps.fetch(source.feedUrl, { headers, signal: AbortSignal.timeout(20_000) });
      const fetchedAt = deps.now().toISOString();

      if (res.status === 304) {
        db.update(schema.sources).set({ lastFetchedAt: fetchedAt }).where(eq(schema.sources.id, sourceId)).run();
        return { sourceId, notModified: true, itemsInFeed: 0, itemsRecent: 0, inserted: 0 };
      }
      if (res.status === 404 || res.status === 410) {
        throw ApplicationFailure.nonRetryable(`${source.feedUrl} returned HTTP ${res.status}`, 'FeedNotFound');
      }
      if (res.status === 429 || res.status >= 500) {
        throw new Error(`${source.feedUrl} returned HTTP ${res.status}`); // transient: retried by Temporal
      }
      if (!res.ok) {
        throw ApplicationFailure.nonRetryable(`${source.feedUrl} returned HTTP ${res.status}`, 'FeedRejected');
      }

      let items: FeedItem[];
      try {
        items = normalizeFeed(await res.text());
      } catch (err) {
        throw ApplicationFailure.nonRetryable(`Could not parse ${source.feedUrl}: ${String(err)}`, 'FeedParseError');
      }

      const cutoff = deps.now().getTime() - deps.maxItemAgeHours * 3_600_000;
      const recent = items
        .filter((i) => i.publishedAt === null || Date.parse(i.publishedAt) >= cutoff)
        .slice(0, deps.maxItemsPerFeed);

      let inserted = 0;
      db.transaction((tx) => {
        for (const item of recent) {
          // First-party takeover (Step 10 verdicts redesign): if Hacker News
          // inserted this URL first, its row is only a candidate — this
          // feed's item replaces it wholesale (owner, title, excerpt, dates),
          // so the first-party article deterministically owns the URL and no
          // HN relevance verdict can ever gate it. If the existing row is
          // already first-party-owned, the setWhere makes the update a
          // no-op, exactly like the old onConflictDoNothing. `inserted`
          // counts sqlite changes, so a takeover counts once, like an insert.
          const r = tx
            .insert(schema.articles)
            .values({
              sourceId,
              canonicalUrl: item.url,
              title: item.title,
              excerpt: item.excerpt,
              publishedAt: item.publishedAt,
              firstSeenAt: fetchedAt,
            })
            .onConflictDoUpdate({
              target: schema.articles.canonicalUrl,
              set: {
                sourceId,
                title: item.title,
                excerpt: item.excerpt,
                publishedAt: item.publishedAt,
                firstSeenAt: fetchedAt,
              },
              setWhere: eq(schema.articles.sourceId, 'hackernews'),
            })
            .run();
          inserted += r.changes;
        }
        tx.update(schema.sources)
          .set({
            etag: res.headers.get('etag'),
            lastModified: res.headers.get('last-modified'),
            lastFetchedAt: fetchedAt,
          })
          .where(eq(schema.sources.id, sourceId))
          .run();
      });

      return { sourceId, notModified: false, itemsInFeed: items.length, itemsRecent: recent.length, inserted };
    },

    /**
     * IDs of Hacker News candidate articles that are not in any story yet
     * and have no recorded relevance verdict (Step 10). The edition workflow
     * runs the llm relevance check on each of these before clustering; the
     * check records its verdict in `hn_verdicts` and deletes nothing, so an
     * article offered here is unchecked by construction — a rejected item
     * still sitting on the top list is never re-checked, and an article
     * whose check failed outright (no verdict recorded) is offered again on
     * the next edition. The list uses the same first-seen window as
     * clustering: an HN article checked by an earlier edition but never
     * grouped (for example, crowded out by the story cap) stops being a
     * candidate once clustering would no longer consider it.
     */
    async listHackerNewsArticleIds(): Promise<number[]> {
      const since = new Date(deps.now().getTime() - CANDIDATE_WINDOW_HOURS * 3_600_000).toISOString();
      return db
        .select({ id: schema.articles.id })
        .from(schema.articles)
        .leftJoin(schema.storyArticles, eq(schema.storyArticles.articleId, schema.articles.id))
        .leftJoin(schema.hnVerdicts, eq(schema.hnVerdicts.canonicalUrl, schema.articles.canonicalUrl))
        .where(
          and(
            eq(schema.articles.sourceId, 'hackernews'),
            isNull(schema.storyArticles.articleId),
            isNull(schema.hnVerdicts.canonicalUrl),
            gte(schema.articles.firstSeenAt, since),
          ),
        )
        .all()
        .map((r) => r.id);
    },
  };
}
