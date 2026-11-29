// Step 12: exportEdition — uploads a published edition to R2 (the
// newsroom-editions bucket) through the S3 API, for the site Worker to
// serve. The rendering itself is pure functions in @newsroom/core
// (publish.ts); this module is the I/O: load the edition, refuse unless
// published, render, PUT robots.txt and the edition's objects first and
// the archive index last (so the index never links to a missing page).
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import {
  escapeHtml,
  getPublishedStaticAssets,
  isSafeLinkUrl,
  type PodcastLanguage,
  PUBLISHED_ROBOTS_TXT,
  type PublishedEditionInput,
  type PublishedEpisodeMeta,
  type PublishedIndexEntry,
  parseEditionDate,
  type RenderedStory,
  renderPublishedEditionHtml,
  renderPublishedEditionJson,
  renderPublishedIndexHtml,
  renderPublishedIndexJson,
} from '@newsroom/core';
import { getEditionStories, schema } from '@newsroom/core/db';
import { ApplicationFailure } from '@temporalio/activity';
import { asc, eq } from 'drizzle-orm';
import { generateRssFeed } from 'feedsmith';
import type { ActivityDeps } from './deps.ts';

/** The R2 bucket the site Worker serves (wrangler.jsonc's EDITIONS binding points at the same bucket). */
export const R2_BUCKET = process.env.NEWSROOM_R2_BUCKET ?? 'newsroom-editions';

/** Decision #8's secrets file: outside the repo, mode 600, only on the owner's Mac. */
export const SECRETS_FILE = join(homedir(), 'Library', 'Application Support', 'newsroom', 'secrets.env');

/** The minimal S3 surface exportEdition uses — the injectable seam tests fake. */
export interface EditionUploader {
  put(input: { key: string; body: string | Uint8Array; contentType: string }): Promise<void>;
}

export interface R2Config {
  accessKeyId: string;
  secretAccessKey: string;
  endpoint: string;
  bucket: string;
}

/**
 * Loads the R2 credentials: the secrets file first (when it exists —
 * `process.loadEnvFile` throws on a missing file, so the call is guarded
 * by an existence check; on any other machine the file is simply absent
 * and the environment alone is consulted), then exactly the three
 * R2_* variables from process.env. Missing values are a non-retryable
 * configuration error: retrying cannot conjure credentials. Two more
 * configuration failures are classified the same way: a secrets file
 * that cannot be read, and one whose permissions expose it to other
 * users (the plan's mode-600 premise — group/other must have no access;
 * the owner's 700 also passes).
 */
export function loadR2Config(envFile: string = SECRETS_FILE): R2Config {
  if (existsSync(envFile)) {
    if ((statSync(envFile).mode & 0o077) !== 0) {
      throw ApplicationFailure.nonRetryable(
        `exportEdition is not configured: ${envFile} is accessible by group/other users; chmod 600 it`,
        'ExportNotConfigured',
      );
    }
    try {
      process.loadEnvFile(envFile);
    } catch (err) {
      throw ApplicationFailure.nonRetryable(
        `exportEdition is not configured: could not load ${envFile} (${err instanceof Error ? err.message : String(err)})`,
        'ExportNotConfigured',
      );
    }
  }
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  const endpoint = process.env.R2_ENDPOINT;
  const missing = [
    ...(accessKeyId ? [] : ['R2_ACCESS_KEY_ID']),
    ...(secretAccessKey ? [] : ['R2_SECRET_ACCESS_KEY']),
    ...(endpoint ? [] : ['R2_ENDPOINT']),
  ];
  if (missing.length > 0 || !accessKeyId || !secretAccessKey || !endpoint) {
    throw ApplicationFailure.nonRetryable(
      `exportEdition is not configured: missing ${missing.join(', ')} (expected in ${envFile} or the environment)`,
      'ExportNotConfigured',
    );
  }
  return { accessKeyId, secretAccessKey, endpoint, bucket: R2_BUCKET };
}

/** The production uploader: one S3 client for the R2 endpoint, plain PutObject per key. */
export function createS3Uploader(config: R2Config): EditionUploader {
  const client = new S3Client({
    region: 'auto',
    endpoint: config.endpoint,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
  });
  return {
    async put({ key, body, contentType }) {
      await client.send(
        new PutObjectCommand({ Bucket: config.bucket, Key: key, Body: body, ContentType: contentType }),
      );
    },
  };
}

function rssSourceLink(source: { name: string; url: string }): string {
  const name = escapeHtml(source.name);
  if (!isSafeLinkUrl(source.url)) return name;
  return `<a href="${escapeHtml(source.url)}">${name}</a>`;
}

function renderReadingRssDescription(ed: { date: string; stories: RenderedStory[]; missingSources: string[] }): string {
  const lines: string[] = [];
  if (ed.stories.length === 0) {
    lines.push('<p><em>No stories today. 今天没有新闻。</em></p>');
  } else {
    ed.stories.forEach((s, i) => {
      lines.push(
        `<h3>${i + 1}. ${escapeHtml(s.headlineEn)}</h3>`,
        `<p lang="en">${escapeHtml(s.summaryEn)}</p>`,
        `<h4 lang="zh-Hans">${escapeHtml(s.headlineZh)}</h4>`,
        `<p lang="zh-Hans">${escapeHtml(s.summaryZh)}</p>`,
      );
      if (s.sources.length > 0) {
        lines.push(`<p>Sources: ${s.sources.map(rssSourceLink).join(' · ')}</p>`);
      }
    });
  }
  if (ed.missingSources.length > 0) {
    lines.push(`<p><em>Unavailable today: ${ed.missingSources.map(escapeHtml).join(', ')}</em></p>`);
  }
  return lines.join('\n');
}

/**
 * Builds the cumulative deterministic RSS 2.0 feed served behind Access at
 * `/feeds/reading.xml`. Uses `ed.date` (never wall-clock `new Date()`) so
 * re-exports are byte-identical, and escapes all untrusted model/feed strings.
 */
export function buildReadingRssFeed(
  editions: { date: string; stories: RenderedStory[]; missingSources: string[] }[],
  siteBaseUrl?: string,
): string {
  const baseUrl = (siteBaseUrl ?? process.env.NEWSROOM_SITE_URL ?? 'https://news.internal').replace(/\/+$/, '');
  const byDate = new Map<string, { date: string; stories: RenderedStory[]; missingSources: string[] }>();
  for (const ed of editions) {
    if (!byDate.has(ed.date)) byDate.set(ed.date, ed);
  }
  const sorted = [...byDate.values()].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)).slice(0, 30);

  const xml = generateRssFeed({
    title: 'AI News · AI 新闻',
    link: `${baseUrl}/`,
    description: 'Daily bilingual AI news briefing — curated summaries & verified glossary.',
    language: 'en',
    items: sorted.map((ed) => ({
      title: `AI News · AI 新闻 — ${ed.date} (${ed.stories.length} ${ed.stories.length === 1 ? 'story' : 'stories'})`,
      link: `${baseUrl}/editions/${ed.date}/`,
      guid: { value: `newsroom-edition-${ed.date}`, isPermaLink: false },
      pubDate: new Date(`${ed.date}T12:00:00Z`),
      description: renderReadingRssDescription(ed),
    })),
  });
  return xml.endsWith('\n') ? xml : `${xml}\n`;
}

function loadEpisodesFromDir(
  episodesDir: string,
  editionDate: string,
): Partial<Record<PodcastLanguage, PublishedEpisodeMeta>> | undefined {
  const loaded: Partial<Record<PodcastLanguage, PublishedEpisodeMeta>> = {};
  for (const lang of ['en', 'zh'] as const) {
    const filePath = join(episodesDir, `${editionDate}-${lang}.json`);
    if (existsSync(filePath)) {
      loaded[lang] = JSON.parse(readFileSync(filePath, 'utf8')) as PublishedEpisodeMeta;
    }
  }
  return loaded.en || loaded.zh ? loaded : undefined;
}

export function publishActivities(deps: ActivityDeps) {
  const { db } = deps;
  return {
    /**
     * Exports one published edition to R2. Refuses — non-retryably, with
     * zero uploads — unless the edition row's status is exactly
     * 'published': a 'rejected' or 'draft' row must never reach the web
     * (plan Step 12 item 3; the exact-match test is load-bearing).
     *
     * `uploader` is the test seam: production callers omit it and get the
     * real S3 client built from the secrets-file configuration; tests
     * pass a fake that records PUTs and never touches the network.
     */
    async exportEdition({
      editionDate,
      uploader,
      episodes: episodesInput,
      episodesDir,
    }: {
      editionDate: string;
      uploader?: EditionUploader;
      episodes?: Partial<Record<PodcastLanguage, PublishedEpisodeMeta>>;
      episodesDir?: string;
    }): Promise<{ editionDate: string; keys: string[] }> {
      // The date becomes R2 key material; validate its shape here too,
      // not only in the CLI and the workflow's input validation, so the
      // activity is safe to call on its own.
      try {
        parseEditionDate(editionDate);
      } catch {
        throw ApplicationFailure.nonRetryable(
          `Edition date ${editionDate} is not a YYYY-MM-DD date; refusing to export`,
          'InvalidEditionDate',
        );
      }
      const edition = db.select().from(schema.editions).where(eq(schema.editions.date, editionDate)).get();
      if (edition?.status !== 'published') {
        throw ApplicationFailure.nonRetryable(
          `Edition ${editionDate} is not published (status: ${edition ? edition.status : 'no edition row'}); refusing to export`,
          'EditionNotPublished',
        );
      }

      const upload = uploader ?? deps.exportUploader ?? createS3Uploader(loadR2Config());

      const publishedRows = db
        .select()
        .from(schema.editions)
        .where(eq(schema.editions.status, 'published'))
        .orderBy(asc(schema.editions.date))
        .all();

      const currentIdx = publishedRows.findIndex((row) => row.date === editionDate);
      const prevDate = currentIdx > 0 ? publishedRows[currentIdx - 1]?.date : undefined;
      const nextDate =
        currentIdx >= 0 && currentIdx < publishedRows.length - 1 ? publishedRows[currentIdx + 1]?.date : undefined;

      const episodes = episodesInput ?? (episodesDir ? loadEpisodesFromDir(episodesDir, editionDate) : undefined);

      const storiesByDate = new Map<string, RenderedStory[]>();
      for (const row of publishedRows) {
        storiesByDate.set(row.date, getEditionStories(db, row.date));
      }
      const stories = storiesByDate.get(editionDate) ?? getEditionStories(db, editionDate);

      const editionInput: PublishedEditionInput = {
        date: editionDate,
        stories,
        missingSources: edition.missingSources,
        ...(prevDate !== undefined ? { prevDate } : {}),
        ...(nextDate !== undefined ? { nextDate } : {}),
        ...(episodes !== undefined ? { episodes } : {}),
      };

      // The archive index is regenerated from ALL published editions,
      // including this one (its row is already 'published').
      const indexEntries: PublishedIndexEntry[] = publishedRows.map((row) => {
        const rowStories = storiesByDate.get(row.date) ?? [];
        const lead = rowStories[0];
        const rowEpisodes =
          row.date === editionDate ? episodes : episodesDir ? loadEpisodesFromDir(episodesDir, row.date) : undefined;
        return {
          date: row.date,
          storyCount: row.storyCount,
          missingSources: row.missingSources,
          ...(lead ? { leadHeadlines: { en: lead.headlineEn, zh: lead.headlineZh } } : {}),
          ...(rowEpisodes?.en?.status === 'ready' ? { hasPodcastEn: true } : {}),
          ...(rowEpisodes?.zh?.status === 'ready' ? { hasPodcastZh: true } : {}),
        };
      });

      const feedEditions = publishedRows.slice(-30).map((row) => ({
        date: row.date,
        stories: storiesByDate.get(row.date) ?? [],
        missingSources: row.missingSources,
      }));

      const objects: { key: string; body: string; contentType: string }[] = [
        // The one open static object (plan Step 12's robots.txt verify item),
        // followed by static app assets, cumulative reading RSS, the edition's
        // objects, and finally index.html + index.json last so the index never
        // references a missing asset or page.
        { key: 'pub/static/robots.txt', body: PUBLISHED_ROBOTS_TXT, contentType: 'text/plain; charset=utf-8' },
        ...getPublishedStaticAssets(),
        {
          key: 'feeds/reading.xml',
          body: buildReadingRssFeed(feedEditions),
          contentType: 'application/rss+xml; charset=utf-8',
        },
        {
          key: `editions/${editionDate}/index.html`,
          body: renderPublishedEditionHtml(editionInput),
          contentType: 'text/html; charset=utf-8',
        },
        {
          key: `editions/${editionDate}.json`,
          body: renderPublishedEditionJson(editionInput),
          contentType: 'application/json',
        },
        { key: 'index.html', body: renderPublishedIndexHtml(indexEntries), contentType: 'text/html; charset=utf-8' },
        { key: 'index.json', body: renderPublishedIndexJson(indexEntries), contentType: 'application/json' },
      ];
      // robots.txt, static assets, feed, and edition objects first; index last — sequential, in array order.
      for (const object of objects) {
        await upload.put(object);
      }
      return { editionDate, keys: objects.map((o) => o.key) };
    },
  };
}
