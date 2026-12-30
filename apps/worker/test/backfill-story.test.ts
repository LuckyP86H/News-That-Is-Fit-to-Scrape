// backfillStory's state handling, with fake run/refresh/export steps and an
// in-memory database (the real storyWorkflow path is story-backfill.test.ts).
// The cases here are the ones a summary landing is not the end of: a refresh
// that fails after the summary is stored, an edition already rendered as a
// draft, one rejected while the story ran, and a story whose only summary is
// from an older prompt version.
import { openDb, schema } from '@newsroom/core/db';
import { eq } from 'drizzle-orm';
import { describe, expect, test } from 'vitest';
import { type BackfillStoryDeps, backfillStory, backfillStoryReport } from '../src/backfill-story.ts';

const DATE = '2026-12-29';

function setup(status?: 'draft' | 'published' | 'rejected') {
  const db = openDb(':memory:');
  db.insert(schema.stories).values({ id: 520, editionDate: DATE, headline: 'Synthetic story' }).run();
  if (status) db.insert(schema.editions).values({ date: DATE, status, storyCount: 19 }).run();
  const calls = { run: 0, refresh: 0, render: 0, export: 0 };
  const summarize = (promptVersion = 'v6') =>
    db
      .insert(schema.summaries)
      .values({
        storyId: 520,
        promptVersion,
        headlineEn: 'Headline',
        summaryEn: 'Summary.',
        headlineZh: '标题',
        summaryZh: '摘要。',
        model: 'mock',
      })
      .run();
  const deps: BackfillStoryDeps = {
    db,
    runStory: async () => {
      calls.run++;
      summarize();
    },
    refreshPublishedEdition: async () => {
      calls.refresh++;
      return { storyCount: 20 };
    },
    renderEdition: async () => {
      calls.render++;
      return { storyCount: 20, alreadyPublished: false };
    },
    exportEdition: async () => {
      calls.export++;
      return { keys: ['a', 'b'] };
    },
  };
  const setStatus = (next: 'draft' | 'published' | 'rejected') =>
    db.update(schema.editions).set({ status: next }).where(eq(schema.editions.date, DATE)).run();
  return { db, deps, calls, summarize, setStatus };
}

describe('backfillStory after the summary lands', () => {
  test('a failed refresh is reported with a retry, and re-running refreshes without re-running the story', async () => {
    const { deps, calls } = setup('published');
    deps.refreshPublishedEdition = async () => {
      calls.refresh++;
      throw new Error('disk full');
    };
    const failed = await backfillStory(deps, 520);
    expect(failed).toMatchObject({ kind: 'refresh-failed', editionDate: DATE, cause: 'disk full' });
    expect(backfillStoryReport(520, failed)).toMatchObject({ ok: false });
    expect(backfillStoryReport(520, failed).text).toContain('pnpm story:backfill 520');

    // The summary is stored now; the retry must finish the job, not refuse
    // with "already has a summary, so it is in the edition".
    deps.refreshPublishedEdition = async () => {
      calls.refresh++;
      return { storyCount: 20 };
    };
    const retried = await backfillStory(deps, 520);
    expect(retried).toMatchObject({ kind: 'republished', storyCount: 20, alreadySummarized: true });
    expect(calls.run).toBe(1);
    expect(calls.export).toBe(1);
  });

  test('an already-summarized story in a published edition is refreshed and exported, not refused', async () => {
    const { deps, calls, summarize } = setup('published');
    summarize();
    const outcome = await backfillStory(deps, 520);
    expect(outcome).toMatchObject({ kind: 'republished', alreadySummarized: true });
    expect(calls).toMatchObject({ run: 0, refresh: 1, export: 1 });
  });

  test('a summary from an older prompt version already counts as in the edition', async () => {
    const { deps, calls, summarize } = setup('published');
    summarize('v5');
    const outcome = await backfillStory(deps, 520);
    expect(outcome).toMatchObject({ kind: 'republished', alreadySummarized: true });
    expect(calls.run).toBe(0);
  });

  test('a draft edition is re-rendered with the story, since publishing only copies the draft', async () => {
    const { deps, calls } = setup('draft');
    const outcome = await backfillStory(deps, 520);
    expect(outcome).toMatchObject({ kind: 'summarized', draftRendered: true, alreadySummarized: false });
    expect(calls).toMatchObject({ run: 1, render: 1, refresh: 0, export: 0 });
    expect(backfillStoryReport(520, outcome).text).toContain('draft now includes it');
  });

  test('an edition rejected while the story ran does not get the story, and says so', async () => {
    const { deps, calls, summarize, setStatus } = setup('draft');
    deps.runStory = async () => {
      calls.run++;
      summarize();
      setStatus('rejected');
    };
    const outcome = await backfillStory(deps, 520);
    expect(outcome).toMatchObject({ kind: 'edition-rejected', editionDate: DATE });
    expect(calls).toMatchObject({ render: 0, refresh: 0, export: 0 });
    expect(backfillStoryReport(520, outcome)).toMatchObject({ ok: false });
  });

  test('an edition published while the story ran is refreshed and exported', async () => {
    const { deps, calls, summarize, setStatus } = setup('draft');
    deps.runStory = async () => {
      calls.run++;
      summarize();
      setStatus('published');
    };
    const outcome = await backfillStory(deps, 520);
    expect(outcome).toMatchObject({ kind: 'republished', alreadySummarized: false });
    expect(calls).toMatchObject({ refresh: 1, export: 1 });
  });

  test('no edition row yet: the summary waits for the edition run to render it', async () => {
    const { deps, calls } = setup();
    const outcome = await backfillStory(deps, 520);
    expect(outcome).toMatchObject({ kind: 'summarized', draftRendered: false });
    expect(calls).toMatchObject({ render: 0, refresh: 0, export: 0 });
  });

  test('a rejected edition refuses before anything runs, even with a summary stored', async () => {
    const { deps, calls, summarize } = setup('rejected');
    summarize();
    expect(await backfillStory(deps, 520)).toMatchObject({ kind: 'refused' });
    expect(calls).toMatchObject({ run: 0, render: 0, refresh: 0, export: 0 });
  });
});
