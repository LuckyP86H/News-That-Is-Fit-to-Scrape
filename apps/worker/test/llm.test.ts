import { PROMPT_VERSION } from '@newsroom/core';
import { schema } from '@newsroom/core/db';
import { MockActivityEnvironment } from '@temporalio/testing';
import { describe, expect, test } from 'vitest';
import { createActivities } from '../src/activities/index.ts';
import { mockModel, NOW, testDeps } from './helpers.ts';

function seedStory(deps: ReturnType<typeof testDeps>): number {
  const article = deps.db
    .insert(schema.articles)
    .values({
      sourceId: 'verge-ai',
      canonicalUrl: 'https://a.test/nvidia',
      title: 'Nvidia reports record revenue',
      excerpt: 'Nvidia said quarterly revenue reached a record on AI chip demand.',
      firstSeenAt: NOW.toISOString(),
    })
    .returning({ id: schema.articles.id })
    .get();
  const story = deps.db
    .insert(schema.stories)
    .values({ editionDate: '2026-11-22', headline: 'Nvidia reports record revenue' })
    .returning({ id: schema.stories.id })
    .get();
  deps.db.insert(schema.storyArticles).values({ storyId: story.id, articleId: article.id }).run();
  return story.id;
}

describe('summarizeStory', () => {
  test('streams a schema-valid summary, heartbeats, records the call, and skips on a second run', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    await acts.listSources();
    const storyId = seedStory(deps);

    const env = new MockActivityEnvironment();
    const heartbeats: unknown[] = [];
    env.on('heartbeat', (d: unknown) => heartbeats.push(d));

    expect(await env.run(acts.summarizeStory, { storyId })).toEqual({ storyId, skipped: false });
    expect(heartbeats.length).toBeGreaterThan(1);

    const [summary] = deps.db.select().from(schema.summaries).all();
    expect(summary).toMatchObject({ storyId, promptVersion: PROMPT_VERSION, headlineZh: '英伟达营收创纪录' });
    expect(summary?.vocabulary).toHaveLength(3);
    expect(summary?.vocabulary[0]).toEqual({
      term: 'revenue',
      definitionEn: 'Money a company earns from its business',
      glossZh: '营收',
    });
    const [call] = deps.db.select().from(schema.llmCalls).all();
    expect(call).toMatchObject({ storyId, ok: true, inputTokens: 120, outputTokens: 60 });

    // Idempotent: a retry after a crash does not call the model again.
    const model = deps.model as ReturnType<typeof mockModel>;
    expect(await env.run(acts.summarizeStory, { storyId })).toEqual({ storyId, skipped: true });
    expect(model.doStreamCalls).toHaveLength(1);
  });

  test('output that does not match the schema throws (so Temporal retries) and is logged as a failed call', async () => {
    const deps = testDeps({ model: mockModel('{"headlineEn": "only this"}') });
    const acts = createActivities(deps);
    await acts.listSources();
    const storyId = seedStory(deps);

    await expect(new MockActivityEnvironment().run(acts.summarizeStory, { storyId })).rejects.toThrow();
    expect(deps.db.select().from(schema.summaries).all()).toHaveLength(0);
    expect(deps.db.select().from(schema.llmCalls).all()).toMatchObject([{ ok: false }]);
  });
});
