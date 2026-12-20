// The weekly show (plan Next 3): the week's material, the guards on a weekly
// or on-demand make, the prompts' wording, and the workflow that dates a week.
// Stories here are synthetic; no speech or language API is called.
import { fileURLToPath } from 'node:url';
import { PROMPT_VERSION } from '@newsroom/core';
import { getReadyEpisodes, schema, weeklyEpisodePage } from '@newsroom/core/db';
import { MockActivityEnvironment, TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createActivities } from '../src/activities/index.ts';
import { loadPodcastConfig } from '../src/podcast/config.ts';
import { loadEpisodeMaterial, WEEKLY_CANDIDATES } from '../src/podcast/material.ts';
import { producerPrompt, storyBlock } from '../src/podcast/prompts.ts';
import { scriptVersionFor, showContext } from '../src/podcast/script.ts';
import { addDays, localDate, weeklyEpisodeId } from '../src/workflows/episode.ts';
import { episodeWorkflow, weeklyEpisodeWorkflow } from '../src/workflows/index.ts';
import { aiSdkTestPlugin, testDeps } from './helpers.ts';

const WORKFLOWS_PATH = fileURLToPath(new URL('../src/workflows/index.ts', import.meta.url));
const FROM = '2026-11-23';
const TO = '2026-11-29';

type Db = ReturnType<typeof testDeps>['db'];

/** One story with a summary of the given importance in an edition of the given status. */
function seedStory(db: Db, editionDate: string, importance: number, status: 'published' | 'draft' = 'published') {
  db.insert(schema.editions).values({ date: editionDate, status }).onConflictDoNothing().run();
  const story = db
    .insert(schema.stories)
    .values({ editionDate, headline: `H ${editionDate}` })
    .returning()
    .get();
  db.insert(schema.summaries)
    .values({
      storyId: story.id,
      promptVersion: PROMPT_VERSION,
      headlineEn: `Story ${story.id} on ${editionDate}`,
      summaryEn: 'Summary.',
      headlineZh: '标题',
      summaryZh: '摘要。',
      importance,
      model: 'mock',
    })
    .run();
  return story.id;
}

describe('the week’s material', () => {
  test('stories from published editions in the week only, most important first, capped, each with its day', () => {
    const { db } = testDeps();
    const top = seedStory(db, '2026-11-24', 5);
    seedStory(db, '2026-11-22', 5); // the day before the week
    seedStory(db, '2026-11-30', 5); // the day after it
    seedStory(db, '2026-11-26', 5, 'draft'); // never published
    for (let i = 0; i < WEEKLY_CANDIDATES + 3; i++) seedStory(db, addDays(FROM, i % 7), 2);

    const material = loadEpisodeMaterial(db, TO, 'en', FROM);
    expect(material).toMatchObject({ date: TO, fromDate: FROM });
    expect(material.stories).toHaveLength(WEEKLY_CANDIDATES);
    expect(material.stories[0]).toMatchObject({ storyId: top, importance: 5, editionDate: '2026-11-24' });
    for (const s of material.stories) {
      const day = s.editionDate ?? '';
      expect(day >= FROM && day <= TO).toBe(true);
      expect(s.editionDate).not.toBe('2026-11-26');
    }
  });

  test('equal stories spread over the week instead of all coming from the latest day', () => {
    const { db } = testDeps();
    for (const day of [FROM, '2026-11-25', '2026-11-27', TO]) for (let i = 0; i < 6; i++) seedStory(db, day, 3);
    const days = loadEpisodeMaterial(db, TO, 'en', FROM).stories.map((s) => s.editionDate);
    expect(new Set(days).size).toBe(4);
    expect(days.filter((d) => d === TO)).toHaveLength(3);
  });

  test('a one-day episode is unchanged: no week, no edition line', () => {
    const { db } = testDeps();
    seedStory(db, TO, 3);
    const material = loadEpisodeMaterial(db, TO, 'en');
    expect(material.fromDate).toBeUndefined();
    expect(material.stories[0]?.editionDate).toBeUndefined();
  });

  test('the prompts say week, not today, and give each story its day', () => {
    const { db } = testDeps();
    for (const day of [FROM, '2026-11-25', TO]) seedStory(db, day, 3);
    const config = loadPodcastConfig();
    const weekly = showContext(db, config, TO, 'en', FROM);
    const prompt = producerPrompt(weekly);
    expect(prompt).toContain('weekly two-host');
    expect(prompt).toContain('the week to Sunday, November 29');
    expect(prompt).not.toContain('Today’s material');
    const first = weekly.material.stories[0];
    expect(first && storyBlock(first, 'en')).toMatch(/^edition: 2026-11-\d\d \(\w+day, November \d+\)$/m);
    // A different week is a different script.
    const daily = showContext(db, config, TO, 'en');
    expect(scriptVersionFor(config, weekly, '8')).not.toBe(scriptVersionFor(config, daily, '8'));
  });
});

describe('who may make an episode', () => {
  test('a weekly episode needs three published editions in a week of at most seven days', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    const run = (ref: object) => new MockActivityEnvironment().run(acts.writeEpisodeScript, ref as never);
    seedStory(deps.db, FROM, 3);
    seedStory(deps.db, '2026-11-25', 3);
    await expect(run({ editionDate: TO, fromDate: FROM, language: 'en' })).rejects.toMatchObject({
      type: 'EditionNotPublished',
      nonRetryable: true,
    });
    await expect(run({ editionDate: TO, fromDate: '2026-11-20', language: 'en' })).rejects.toMatchObject({
      type: 'InvalidWeek',
    });
  });

  test('a language switched off for schedules still gets past the switch when made by hand', async () => {
    // An explicit config, not the shipped one: whether zh is on there is a setting, not this behaviour.
    const file = loadPodcastConfig();
    const off = { ...file, languages: { ...file.languages, zh: { ...file.languages.zh, enabled: false } } };
    const acts = createActivities({ ...testDeps(), podcastConfig: off });
    const run = (ref: object) => new MockActivityEnvironment().run(acts.writeEpisodeScript, ref as never);
    await expect(run({ editionDate: TO, language: 'zh' })).rejects.toMatchObject({
      type: 'PodcastLanguageDisabled',
    });
    // Past the switch, it stops at the next lock: nothing is published.
    await expect(run({ editionDate: TO, language: 'zh', onDemand: true })).rejects.toMatchObject({
      type: 'EditionNotPublished',
    });
  });
});

describe('the weekly workflow', () => {
  let env: TestWorkflowEnvironment;
  beforeAll(async () => {
    env = await TestWorkflowEnvironment.createTimeSkipping();
  });
  afterAll(async () => {
    await env?.teardown();
  });

  test('one episode per language over the 7 days ending on the week’s last day; one failing leaves the other', async () => {
    const asked: { language: string; editionDate: string; fromDate?: string }[] = [];
    const exportedPages: string[] = [];
    const activities = {
      async checkSustainableWake() {
        return { sustainable: true, reason: 'awake' as const };
      },
      async writeEpisodeScript(ref: { language: string; editionDate: string; fromDate?: string }) {
        asked.push({ language: ref.language, editionDate: ref.editionDate, fromDate: ref.fromDate });
        if (ref.language === 'zh') throw new Error('no zh today');
        return { scriptVersion: 'v-test', reused: false };
      },
      async checkEpisodeScript() {
        return { ok: true, problems: [] };
      },
      async synthesizeEpisode() {
        return { durationSeconds: 540, bytes: 1, synthesized: 1, reused: 0 };
      },
      async exportEpisode({ language }: { language: string }) {
        return { audioKey: `audio/week-${language}.mp3`, keys: [], pageDate: '2026-11-27' };
      },
      async markEpisodeFailed() {},
      async exportEdition({ editionDate }: { editionDate: string }) {
        exportedPages.push(editionDate);
        return {};
      },
    };
    const workers = await Promise.all(
      ['newsroom', 'llm', 'audio'].map((taskQueue) =>
        Worker.create({
          connection: env.nativeConnection,
          taskQueue,
          activities,
          ...(taskQueue === 'newsroom' ? { workflowsPath: WORKFLOWS_PATH, plugins: [aiSdkTestPlugin()] } : {}),
        }),
      ),
    );
    const running = Promise.all(workers.map((w) => w.run()));
    try {
      const result = await env.client.workflow.execute(weeklyEpisodeWorkflow, {
        taskQueue: 'newsroom',
        workflowId: 'weekly-test',
        args: [{ languages: ['en', 'zh'], toDate: TO }],
      });
      expect(result.toDate).toBe(TO);
      expect(result.made).toEqual(['en']);
      expect(result.failed).toHaveLength(1);
      expect(result.failed[0]?.language).toBe('zh');
      expect(asked).toContainEqual({ language: 'en', editionDate: TO, fromDate: FROM });
      expect(exportedPages).toEqual(['2026-11-27']);
      const en = await env.client.workflow.getHandle(weeklyEpisodeId(TO, 'en')).result();
      expect(en).toMatchObject({ audioKey: 'audio/week-en.mp3', pageUpdated: true });
    } finally {
      for (const w of workers) w.shutdown();
      await running;
    }
  }, 120_000);

  test('fails visibly with WeeklyEpisodeFailed when every requested language fails', async () => {
    const activities = {
      // Registered so the episode's wake check (once the edition-resilience change lands) passes and
      // writeEpisodeScript is what fails; otherwise the test would pass for the wrong reason.
      async checkSustainableWake() {
        return { sustainable: true, reason: 'awake' as const };
      },
      async writeEpisodeScript() {
        throw new Error('speech provider timed out');
      },
      async checkEpisodeScript() {
        return { ok: true, problems: [] };
      },
      async synthesizeEpisode() {
        return { durationSeconds: 540, bytes: 1, synthesized: 1, reused: 0 };
      },
      async exportEpisode() {
        return { audioKey: 'audio/week-en.mp3', keys: [] };
      },
      async markEpisodeFailed() {},
      async exportEdition() {
        return {};
      },
    };
    const workers = await Promise.all(
      ['newsroom', 'llm', 'audio'].map((taskQueue) =>
        Worker.create({
          connection: env.nativeConnection,
          taskQueue,
          activities,
          ...(taskQueue === 'newsroom' ? { workflowsPath: WORKFLOWS_PATH, plugins: [aiSdkTestPlugin()] } : {}),
        }),
      ),
    );
    const running = Promise.all(workers.map((w) => w.run()));
    try {
      await expect(
        env.client.workflow.execute(weeklyEpisodeWorkflow, {
          taskQueue: 'newsroom',
          workflowId: 'weekly-all-failed-test',
          args: [{ languages: ['en'], toDate: '2026-12-05' }],
        }),
      ).rejects.toMatchObject({
        cause: expect.objectContaining({
          type: 'WeeklyEpisodeFailed',
          message: expect.stringMatching(/Weekly episode .* failed for all languages/),
        }),
      });
    } finally {
      for (const w of workers) w.shutdown();
      await running;
    }
  }, 120_000);

  /** Stand-in episode activities: `zh` fails at its script; every script written is counted. */
  function standIns() {
    const written: string[] = [];
    const activities = {
      async checkSustainableWake() {
        return { sustainable: true, reason: 'awake' as const };
      },
      async writeEpisodeScript(ref: { language: string }) {
        written.push(ref.language);
        if (ref.language === 'zh') throw new Error('no zh today');
        return { scriptVersion: 'v-test', reused: false };
      },
      async checkEpisodeScript() {
        return { ok: true, problems: [] };
      },
      async synthesizeEpisode() {
        return { durationSeconds: 540, bytes: 1, synthesized: 1, reused: 0 };
      },
      async exportEpisode({ language }: { language: string }) {
        return { audioKey: `audio/week-${language}.mp3`, keys: [], pageDate: '2026-11-27' };
      },
      async markEpisodeFailed() {},
      async exportEdition() {
        return {};
      },
    };
    return { written, activities };
  }

  async function withWorkers(activities: object, run: () => Promise<void>) {
    const workers = await Promise.all(
      ['newsroom', 'llm', 'audio'].map((taskQueue) =>
        Worker.create({
          connection: env.nativeConnection,
          taskQueue,
          activities,
          ...(taskQueue === 'newsroom' ? { workflowsPath: WORKFLOWS_PATH, plugins: [aiSdkTestPlugin()] } : {}),
        }),
      ),
    );
    const running = Promise.all(workers.map((w) => w.run()));
    try {
      await run();
    } finally {
      for (const w of workers) w.shutdown();
      await running;
    }
  }

  test('a week already made by hand is neither made again nor reported failed (podcast:make --week, then the schedule)', async () => {
    const week = '2026-12-12';
    const { written, activities } = standIns();
    await withWorkers(activities, async () => {
      // `pnpm podcast:make 2026-12-12 en --week` starts the one-episode workflow under the week's ID.
      await env.client.workflow.execute(episodeWorkflow, {
        taskQueue: 'newsroom',
        workflowId: weeklyEpisodeId(week, 'en'),
        args: [{ editionDate: week, fromDate: addDays(week, -6), language: 'en', onDemand: true }],
      });
      const result = await env.client.workflow.execute(weeklyEpisodeWorkflow, {
        taskQueue: 'newsroom',
        workflowId: 'weekly-made-by-hand',
        args: [{ languages: ['en'], toDate: week }],
      });
      expect(result).toMatchObject({ made: [], failed: [], madeElsewhere: ['en'] });
    });
    expect(written).toEqual(['en']);
  }, 120_000);

  test('a re-run after en was made and zh failed retries zh only, and is not WeeklyEpisodeFailed when zh fails again', async () => {
    const week = '2026-12-19';
    const { written, activities } = standIns();
    let triedBefore = 0;
    await withWorkers(activities, async () => {
      const first = await env.client.workflow.execute(weeklyEpisodeWorkflow, {
        taskQueue: 'newsroom',
        workflowId: 'weekly-partial-1',
        args: [{ languages: ['en', 'zh'], toDate: week }],
      });
      expect(first).toMatchObject({ made: ['en'], failed: [{ language: 'zh' }] });
      triedBefore = written.filter((l) => l === 'zh').length;
      const again = await env.client.workflow.execute(weeklyEpisodeWorkflow, {
        taskQueue: 'newsroom',
        workflowId: 'weekly-partial-2',
        args: [{ languages: ['en', 'zh'], toDate: week }],
      });
      expect(again).toMatchObject({ made: [], madeElsewhere: ['en'], failed: [{ language: 'zh' }] });
    });
    // en's script was written once; zh, which failed, was tried again.
    expect(written.filter((l) => l === 'en')).toHaveLength(1);
    expect(written.filter((l) => l === 'zh').length).toBeGreaterThan(triedBefore);
  }, 120_000);
});

test('a Saturday weekly episode with no Saturday edition attaches to Friday’s page and index.html', async () => {
  const deps = testDeps();
  const { db } = deps;
  for (const day of ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27']) {
    seedStory(db, day, 3);
  }
  const weeklyMeta = {
    schemaVersion: 1 as const,
    date: '2026-11-28',
    fromDate: '2026-11-22',
    language: 'en' as const,
    title: 'Weekly AI roundup',
    description: 'The week’s top stories.',
    hosts: ['Mia', 'Leo'],
    audioKey: 'audio/week-2026-11-28-en-abc1234567890def.mp3',
    bytes: 12345,
    durationSeconds: 510,
    publishedAt: '2026-11-28T13:00:00.000Z',
    chapters: [],
    transcript: [],
    transcriptTiming: 'estimated' as const,
  };
  db.insert(schema.episodes)
    .values({
      date: '2026-11-28',
      language: 'en',
      status: 'ready',
      reason: '',
      meta: weeklyMeta,
      adapter: 'minimax',
      model: 'speech-2.8-turbo',
      costUsd: 0.24,
    })
    .run();

  expect(getReadyEpisodes(db, '2026-11-26')).toEqual({});
  expect(getReadyEpisodes(db, '2026-11-27')).toEqual({ en: weeklyMeta });

  const uploaded = new Map<string, string>();
  const acts = createActivities(deps);
  await acts.exportEdition({
    editionDate: '2026-11-27',
    uploader: {
      async put({ key, body }) {
        uploaded.set(key, typeof body === 'string' ? body : '');
      },
    },
  });
  expect(uploaded.has('episodes/2026-11-28-en.json')).toBe(true);
  expect(uploaded.get('editions/2026-11-27/index.html')).toContain('data-json="/episodes/2026-11-28-en.json"');
  expect(uploaded.get('editions/2026-11-27/index.html')).toContain(weeklyMeta.audioKey);
  expect(uploaded.get('index.html')).toContain('data-json="/episodes/2026-11-28-en.json"');
});

test('a weekly episode skips an empty Friday edition and goes on Wednesday’s page (2026-12-18: the Friday edition went live with no stories)', () => {
  const { db } = testDeps();
  for (const day of ['2026-12-14', '2026-12-15', '2026-12-16']) seedStory(db, day, 3);
  // Thursday's only story says nothing, so a reader sees no story there either.
  const thursday = seedStory(db, '2026-12-17', 3);
  db.update(schema.summaries)
    .set({ headlineEn: 'No specific story details were provided', headlineZh: '无具体故事细节' })
    .where(eq(schema.summaries.storyId, thursday))
    .run();
  db.insert(schema.editions).values({ date: '2026-12-18', status: 'published', storyCount: 0 }).run();
  const meta = {
    schemaVersion: 1 as const,
    date: '2026-12-19',
    fromDate: '2026-12-13',
    language: 'en' as const,
    title: 'Weekly AI roundup',
    description: 'The week’s top stories.',
    hosts: ['Mia', 'Leo'],
    audioKey: 'audio/week-2026-12-19-en-0123456789abcdef.mp3',
    bytes: 12345,
    durationSeconds: 510,
    publishedAt: '2026-12-19T13:00:00.000Z',
    chapters: [],
    transcript: [],
    transcriptTiming: 'estimated' as const,
  };
  db.insert(schema.episodes)
    .values({
      date: '2026-12-19',
      language: 'en',
      status: 'ready',
      reason: '',
      meta,
      adapter: 'minimax',
      model: 'm',
      costUsd: 0.24,
    })
    .run();

  expect(weeklyEpisodePage(db, '2026-12-13', '2026-12-19')).toBe('2026-12-16');
  expect(getReadyEpisodes(db, '2026-12-18')).toEqual({});
  expect(getReadyEpisodes(db, '2026-12-17')).toEqual({});
  expect(getReadyEpisodes(db, '2026-12-16')).toEqual({ en: meta });
});

test('dates: a week back and the local day in Toronto', () => {
  expect(addDays(TO, -6)).toBe(FROM);
  expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  // 08:00 Saturday in Toronto is 13:00Z; 03:00Z Sunday is still Saturday there.
  expect(localDate(new Date('2026-11-28T13:00:00Z'), 'America/Toronto')).toBe('2026-11-28');
  expect(localDate(new Date('2026-11-29T03:00:00Z'), 'America/Toronto')).toBe('2026-11-28');
});
