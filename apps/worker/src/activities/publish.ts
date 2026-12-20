// Step 12: exportEdition — uploads a published edition to R2 (the
// newsroom-editions bucket) through the S3 API, for the site Worker to
// serve. The rendering itself is pure functions in @newsroom/core
// (publish.ts) and ../reading-feed.ts; this module is the I/O: load the
// editions and their episodes, refuse unless published, render, PUT the
// static files and hashed assets first, then the pages, and the archive
// index last (so nothing links to a missing object). Idempotent: the same
// database gives the same objects, so it can be run again when an episode
// becomes ready.
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import {
  episodeJsonKey,
  PODCAST_LANGUAGES,
  type PublishedIndexEntry,
  parseEditionDate,
  readerStories,
  renderPublishedArchiveHtml,
  renderPublishedEditionHtml,
  renderPublishedEditionJson,
  renderPublishedIndexHtml,
  renderPublishedIndexJson,
  SITE_ASSETS,
  type SiteFile,
  siteStaticFiles,
} from '@newsroom/core';
import { getEditionStories, getReadyEpisodes, schema } from '@newsroom/core/db';
import { ApplicationFailure } from '@temporalio/activity';
import { asc, eq } from 'drizzle-orm';
import { SECRETS_FILE } from '../config.ts';
import { READING_FEED_KEY, renderReadingFeed } from '../reading-feed.ts';
import type { ActivityDeps } from './deps.ts';

export { SECRETS_FILE } from '../config.ts';

/** The R2 bucket the site Worker serves (wrangler.jsonc's EDITIONS binding points at the same bucket). */
export const R2_BUCKET = process.env.NEWSROOM_R2_BUCKET ?? 'newsroom-editions';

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

/**
 * Writes objects under a local directory instead of R2, for previews and dry
 * runs: set NEWSROOM_EXPORT_DIR, and nothing leaves the machine.
 */
export function createDirectoryUploader(root: string): EditionUploader {
  return {
    async put({ key, body }) {
      const path = resolve(root, key);
      if (!path.startsWith(`${resolve(root)}${sep}`)) throw new Error(`Refusing to write outside ${root}: ${key}`);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, body);
    },
  };
}

/** The uploader outside tests: a local directory when NEWSROOM_EXPORT_DIR is set, else R2. */
export function defaultUploader(): EditionUploader {
  const dir = process.env.NEWSROOM_EXPORT_DIR;
  return dir ? createDirectoryUploader(dir) : createS3Uploader(loadR2Config());
}

export function publishActivities(deps: Pick<ActivityDeps, 'db' | 'exportUploader'>) {
  const { db } = deps;
  const activities = {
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
    }: {
      editionDate: string;
      uploader?: EditionUploader;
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
      // Gate (2026-12-15/17/18: three 0-story editions overwrote the live index
      // with "No stories today"): an edition with nothing for a reader never
      // reaches the web, whichever path published it. Zero uploads, like the
      // refusals above.
      if (readerStories(getEditionStories(db, editionDate)).length === 0) {
        throw ApplicationFailure.nonRetryable(
          `Edition ${editionDate} has no stories; refusing to export an empty edition`,
          'EmptyEdition',
        );
      }

      const upload = uploader ?? deps.exportUploader ?? defaultUploader();

      // Every published edition, oldest first, including this one (its row is
      // already 'published'): the archive, the reading feed and the previous /
      // next links are regenerated from all of them, never patched.
      const published = db
        .select()
        .from(schema.editions)
        .where(eq(schema.editions.status, 'published'))
        .orderBy(asc(schema.editions.date))
        .all()
        .map((row) => {
          const stories = readerStories(getEditionStories(db, row.date));
          // The count a reader sees is the stories on the page, whatever the
          // stored row says (summaries can change after publish).
          return { ...row, stories, storyCount: stories.length };
        })
        // The EmptyEdition gate above refuses exporting an empty date, but an
        // empty published row between real ones must not enter the feed, the
        // archive or the front page either (2026-12-15/17/18 shape): the
        // neighbours link and load across it, with the gap note naming it.
        .filter((row) => row.stories.length > 0);
      const position = published.findIndex((row) => row.date === editionDate);

      /** One date's page, its JSON and its ready episodes' JSON (which the page's player loads). */
      const editionObjects = (index: number): SiteFile[] => {
        const row = published[index];
        if (!row) return [];
        const episodes = getReadyEpisodes(db, row.date);
        const input = {
          date: row.date,
          stories: row.stories,
          missingSources: row.missingSources,
          episodes,
          previousDate: published[index - 1]?.date,
          previousStoryCount: published[index - 1]?.storyCount,
          nextDate: published[index + 1]?.date,
        };
        const episodeFiles = PODCAST_LANGUAGES.flatMap((language) => {
          const meta = episodes[language];
          if (!meta) return [];
          return [
            {
              key: episodeJsonKey(meta.date, language),
              body: `${JSON.stringify(meta, null, 2)}\n`,
              contentType: 'application/json',
            },
          ];
        });
        // The transcript goes up before the page that asks for it.
        return [
          ...episodeFiles,
          {
            key: `editions/${row.date}/index.html`,
            body: renderPublishedEditionHtml(input),
            contentType: 'text/html; charset=utf-8',
          },
          {
            key: `editions/${row.date}.json`,
            body: renderPublishedEditionJson(input),
            contentType: 'application/json',
          },
        ];
      };

      const indexEntries: PublishedIndexEntry[] = published.map((row) => ({
        date: row.date,
        storyCount: row.storyCount,
        missingSources: row.missingSources,
        leadHeadlineEn: row.stories[0]?.headlineEn,
        leadHeadlineZh: row.stories[0]?.headlineZh,
      }));
      const newest = published.at(-1);
      const latest = newest
        ? {
            ...newest,
            episodes: getReadyEpisodes(db, newest.date),
            previousDate: published.at(-2)?.date,
            previousStoryCount: published.at(-2)?.storyCount,
          }
        : undefined;

      const objects: SiteFile[] = [
        // The open static objects (robots.txt, manifest, icons), then the
        // content-hashed assets, both before any page that names them.
        ...siteStaticFiles(),
        ...Object.values(SITE_ASSETS),
        ...editionObjects(position),
        // The neighbours: the one before links up to this edition ("Newer",
        // and no longer "Latest"), the one after loads it next in the feed.
        ...editionObjects(position - 1),
        ...editionObjects(position + 1),
        // Before the index, which links to it from the masthead.
        {
          key: 'archive.html',
          body: renderPublishedArchiveHtml(indexEntries),
          contentType: 'text/html; charset=utf-8',
        },
        {
          key: READING_FEED_KEY,
          body: renderReadingFeed(published),
          contentType: 'application/rss+xml; charset=utf-8',
        },
        {
          key: 'index.html',
          body: renderPublishedIndexHtml(indexEntries, latest),
          contentType: 'text/html; charset=utf-8',
        },
        { key: 'index.json', body: renderPublishedIndexJson(indexEntries), contentType: 'application/json' },
      ];
      // Sequential, in array order: nothing links to an object not yet uploaded.
      for (const object of objects) {
        await upload.put(object);
      }
      return { editionDate, keys: objects.map((o) => o.key) };
    },
  };
  // One export at a time in this worker. The two language episodes finish
  // independently and each re-exports the day's page; run together, the one that
  // read the database first could upload last and drop the other's player.
  let last: Promise<unknown> = Promise.resolve();
  return {
    exportEdition(input: Parameters<typeof activities.exportEdition>[0]) {
      const run = last.then(() => activities.exportEdition(input));
      last = run.catch(() => {});
      return run;
    },
  };
}
