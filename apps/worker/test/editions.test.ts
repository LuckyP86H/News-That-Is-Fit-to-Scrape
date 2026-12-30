import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROMPT_VERSION } from '@newsroom/core';
import { schema } from '@newsroom/core/db';
import { describe, expect, test } from 'vitest';
import { createActivities } from '../src/activities/index.ts';
import { NOW, testDeps } from './helpers.ts';

describe('renderEdition and publishEdition', () => {
  test('render writes Markdown/JSON/RSS as a draft; publish happens once; render after publish changes nothing', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    await acts.listSources();
    const article = deps.db
      .insert(schema.articles)
      .values({
        sourceId: 'verge-ai',
        canonicalUrl: 'https://theverge.com/x',
        title: 'T',
        firstSeenAt: NOW.toISOString(),
      })
      .returning({ id: schema.articles.id })
      .get();
    const story = deps.db.insert(schema.stories).values({ editionDate: '2026-11-22', headline: 'T' }).returning().get();
    deps.db.insert(schema.storyArticles).values({ storyId: story.id, articleId: article.id }).run();
    deps.db
      .insert(schema.summaries)
      .values({
        storyId: story.id,
        promptVersion: PROMPT_VERSION,
        headlineEn: 'Headline',
        summaryEn: 'Summary.',
        headlineZh: '标题',
        summaryZh: '摘要。',
        vocabulary: [
          { term: 'revenue', definitionEn: 'Money earned by a company', glossZh: '营收' },
          { term: 'demand', definitionEn: 'Desire to buy', glossZh: '需求' },
          { term: 'quarterly', definitionEn: 'Every three months', glossZh: '每季度的' },
        ],
        model: 'mock',
        vocabularyState: 'legacy', // stored before the vocabulary check: shown as stored
      })
      .run();

    const rendered = await acts.renderEdition({ editionDate: '2026-11-22', missingSources: ['qbitai'] });
    expect(rendered).toMatchObject({ storyCount: 1, alreadyPublished: false });
    expect(readFileSync(rendered.markdownPath, 'utf8')).toContain('[The Verge AI](https://theverge.com/x)');
    expect(readFileSync(rendered.markdownPath, 'utf8')).toContain('- **revenue** — Money earned by a company · 营收');
    const json = JSON.parse(readFileSync(join(deps.dataDir, 'editions', '2026-11-22.json'), 'utf8')) as {
      stories: { vocabulary: { term: string }[] }[];
    };
    expect(json.stories[0]?.vocabulary.map((v) => v.term)).toEqual(['revenue', 'demand', 'quarterly']);
    expect(existsSync(join(deps.dataDir, 'editions', '2026-11-22.xml'))).toBe(true);

    expect(await acts.publishEdition({ editionDate: '2026-11-22' })).toEqual({ alreadyPublished: false });
    expect(await acts.publishEdition({ editionDate: '2026-11-22' })).toEqual({ alreadyPublished: true });
    expect(existsSync(join(deps.dataDir, 'published', '2026-11-22.md'))).toBe(true);
    expect(await acts.renderEdition({ editionDate: '2026-11-22' })).toMatchObject({ alreadyPublished: true });

    const [edition] = deps.db.select().from(schema.editions).all();
    expect(edition).toMatchObject({ status: 'published', missingSources: ['qbitai'], storyCount: 1 });
  });

  test('refreshPublishedEdition keeps an old v1 edition v1 (story:backfill adds a story, not a contents block)', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    const addStory = (headline: string) => {
      const story = deps.db.insert(schema.stories).values({ editionDate: '2026-11-22', headline }).returning().get();
      deps.db
        .insert(schema.summaries)
        .values({
          storyId: story.id,
          promptVersion: PROMPT_VERSION,
          headlineEn: headline,
          summaryEn: 'Summary.',
          headlineZh: '标题',
          summaryZh: '摘要。',
          model: 'mock',
        })
        .run();
      return story;
    };
    addStory('First headline');
    // No layout named: the pre-v2 layout, as an old edition was published.
    await acts.renderEdition({ editionDate: '2026-11-22' });
    await acts.publishEdition({ editionDate: '2026-11-22' });
    expect(readFileSync(join(deps.dataDir, 'published', '2026-11-22.md'), 'utf8')).not.toContain('## Contents');

    addStory('Backfilled headline');
    expect(await acts.refreshPublishedEdition({ editionDate: '2026-11-22' })).toEqual({ storyCount: 2 });
    const published = readFileSync(join(deps.dataDir, 'published', '2026-11-22.md'), 'utf8');
    expect(published).toContain('Backfilled headline');
    expect(published).not.toContain('## Contents');
  });

  test('publishing an edition that was never rendered fails non-retryably', async () => {
    const acts = createActivities(testDeps());
    await expect(acts.publishEdition({ editionDate: '2026-01-01' })).rejects.toMatchObject({
      type: 'EditionNotRendered',
      nonRetryable: true,
    });
  });

  test('resolveEditionDate uses the edition time zone (Toronto is still on the previous day at 03:00 UTC)', async () => {
    const acts = createActivities(testDeps({ now: () => new Date('2026-11-23T03:00:00Z') }));
    expect(await acts.resolveEditionDate()).toBe('2026-11-22');
  });

  test('resolveEditionDate with a scheduled start time editions the slot, not now (Step 6)', async () => {
    // "Now" is 2026-11-24; the scheduled slot is 06:30 EST on 2026-11-20.
    const acts = createActivities(testDeps({ now: () => new Date('2026-11-24T15:00:00Z') }));
    expect(await acts.resolveEditionDate({ scheduledStartTime: '2026-11-20T11:30:00.000Z' })).toBe('2026-11-20');
    // An empty/absent scheduled time keeps the today-in-Toronto fallback.
    expect(await acts.resolveEditionDate({})).toBe('2026-11-24');
    expect(await acts.resolveEditionDate()).toBe('2026-11-24');
  });
});

describe('markEditionRejected (Step 5 fix round: rejections are persisted)', () => {
  function seedEdition(
    deps: ReturnType<typeof testDeps>,
    status: 'draft' | 'published' | 'rejected',
    rejectionReason: string | null = null,
  ) {
    deps.db
      .insert(schema.editions)
      .values({ date: '2026-11-22', status, missingSources: [], storyCount: 3, rejectionReason })
      .run();
  }
  const row = (deps: ReturnType<typeof testDeps>) => deps.db.select().from(schema.editions).all()[0];

  test('a draft edition becomes rejected with its reason stored', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    seedEdition(deps, 'draft');
    expect(await acts.markEditionRejected({ editionDate: '2026-11-22', reason: 'not today' })).toEqual({
      alreadyRejected: false,
    });
    expect(row(deps)).toMatchObject({ status: 'rejected', rejectionReason: 'not today' });
  });

  test('idempotent: the same rejection twice changes nothing; a new reason supersedes', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    seedEdition(deps, 'draft');
    await acts.markEditionRejected({ editionDate: '2026-11-22', reason: 'first' });
    expect(await acts.markEditionRejected({ editionDate: '2026-11-22', reason: 'first' })).toEqual({
      alreadyRejected: true,
    });
    expect(row(deps)).toMatchObject({ status: 'rejected', rejectionReason: 'first' });
    expect(await acts.markEditionRejected({ editionDate: '2026-11-22', reason: 'second' })).toEqual({
      alreadyRejected: false,
    });
    expect(row(deps)).toMatchObject({ status: 'rejected', rejectionReason: 'second' });
  });

  test('rejecting an edition that was never rendered fails non-retryably', async () => {
    const acts = createActivities(testDeps());
    await expect(acts.markEditionRejected({ editionDate: '2026-01-01', reason: 'x' })).rejects.toMatchObject({
      type: 'EditionNotRendered',
      nonRetryable: true,
    });
  });

  test('a published edition can never be flipped to rejected', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    seedEdition(deps, 'published');
    await expect(acts.markEditionRejected({ editionDate: '2026-11-22', reason: 'too late' })).rejects.toMatchObject({
      type: 'EditionAlreadyPublished',
      nonRetryable: true,
    });
    expect(row(deps)).toMatchObject({ status: 'published', rejectionReason: null });
  });

  test('re-rendering a rejected edition keeps the rejection; publishing it later clears the reason', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    seedEdition(deps, 'rejected', 'weak issue');
    const rendered = await acts.renderEdition({ editionDate: '2026-11-22' });
    expect(rendered.alreadyPublished).toBe(false);
    expect(row(deps)).toMatchObject({ status: 'rejected', rejectionReason: 'weak issue' });
    expect(await acts.publishEdition({ editionDate: '2026-11-22' })).toEqual({ alreadyPublished: false });
    expect(row(deps)).toMatchObject({ status: 'published', rejectionReason: null });
  });
});
