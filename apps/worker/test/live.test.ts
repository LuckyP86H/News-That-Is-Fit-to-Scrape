// End-to-end check of every activity against the real world: live feeds and the local model.
// Skipped unless NEWSROOM_LIVE=1. Needs network access and Ollama with the newsroom-qwen model.
//   NEWSROOM_LIVE=1 pnpm test apps/worker/test/live.test.ts
import { readFileSync } from 'node:fs';
import { SOURCES } from '@newsroom/core';
import { schema } from '@newsroom/core/db';
import { MockActivityEnvironment } from '@temporalio/testing';
import { ollama } from 'ollama-ai-provider-v2';
import { expect, test } from 'vitest';
import { createActivities } from '../src/activities/index.ts';
import { testDeps } from './helpers.ts';

const STORIES_TO_SUMMARIZE = 2;

test.skipIf(process.env.NEWSROOM_LIVE !== '1')(
  'live: fetch real feeds, group, summarize with the local model, render and publish',
  async () => {
    const deps = testDeps({
      fetch: globalThis.fetch,
      now: () => new Date(),
      model: ollama('newsroom-qwen'),
      modelName: 'newsroom-qwen',
      maxItemAgeHours: 48,
    });
    const acts = createActivities(deps);

    const ids = await acts.listSources();
    const fetched = await Promise.allSettled(ids.map((sourceId) => acts.fetchFeed({ sourceId })));
    fetched.forEach((r, i) => {
      const line =
        r.status === 'fulfilled'
          ? `ok, ${r.value.inserted} new of ${r.value.itemsInFeed} in feed`
          : `FAILED ${String(r.reason).slice(0, 120)}`;
      console.log(`${ids[i]}: ${line}`);
    });
    const missing = ids.filter((_, i) => fetched[i]?.status === 'rejected');
    expect(missing.length).toBeLessThanOrEqual(2); // tolerate a couple of unreachable feeds
    expect(SOURCES.length - missing.length).toBeGreaterThan(0);

    const editionDate = await acts.resolveEditionDate();
    const storyIds = await acts.clusterStories({ editionDate });
    console.log(`${storyIds.length} stories for ${editionDate}`);
    expect(storyIds.length).toBeGreaterThan(0);

    const env = new MockActivityEnvironment();
    for (const storyId of storyIds.slice(0, STORIES_TO_SUMMARIZE)) {
      await env.run(acts.summarizeStory, { storyId });
    }
    const calls = deps.db.select().from(schema.llmCalls).all();
    console.log(
      calls.map((c) => `LLM call: ${c.ms} ms, ok=${c.ok}, tokens ${c.inputTokens}/${c.outputTokens}`).join('\n'),
    );
    expect(calls.every((c) => c.ok)).toBe(true);

    const rendered = await acts.renderEdition({ editionDate, missingSources: missing });
    expect(rendered.storyCount).toBe(Math.min(STORIES_TO_SUMMARIZE, storyIds.length));
    expect(await acts.publishEdition({ editionDate })).toEqual({ alreadyPublished: false });

    const markdown = readFileSync(rendered.markdownPath, 'utf8');
    console.log(markdown);
    expect(markdown).toMatch(/\p{Script=Han}/u);
  },
  300_000,
);
