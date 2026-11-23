import { canonicalizeUrl, SOURCES } from '@newsroom/core';
import { schema } from '@newsroom/core/db';
import { ApplicationFailure } from '@temporalio/activity';
import { eq, notInArray } from 'drizzle-orm';
import { parseFeed } from 'feedsmith';
import { type ActivityDeps, USER_AGENT } from './deps.ts';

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

export function feedActivities(deps: ActivityDeps) {
  const { db } = deps;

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
  };
}
