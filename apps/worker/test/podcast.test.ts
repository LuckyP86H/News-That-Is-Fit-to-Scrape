// The podcast pipeline without any real speech or language API: the workflows
// run against stand-in podcast activities, and the audio activities run with
// the fake voice. Stories here are synthetic.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { type EpisodeScript, estimatedSeconds, scriptProblems, unsupportedNumbers } from '@newsroom/core';
import { schema } from '@newsroom/core/db';
import { ApplicationFailure } from '@temporalio/activity';
import { MockActivityEnvironment, TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createActivities } from '../src/activities/index.ts';
import { chunkTurns, quotaRetryDelayMs } from '../src/activities/podcast.ts';
import { loadNewsroomConfig } from '../src/config.ts';
import { applyLexicon, loadPodcastConfig, loadShowBible } from '../src/podcast/config.ts';
import { resolveFfmpeg } from '../src/podcast/ffmpeg.ts';
import { scriptVersionFor } from '../src/podcast/script.ts';
import { fakeVoice } from '../src/voice/fake.ts';
import type { DialogueVoice } from '../src/voice/port.ts';
import { dailyEditionWorkflow, episodeWorkflow } from '../src/workflows/index.ts';
import { aiSdkTestPlugin, NOW, recordingExportUploader, testDeps } from './helpers.ts';

const WORKFLOWS_PATH = fileURLToPath(new URL('../src/workflows/index.ts', import.meta.url));
const DATE = '2026-11-22';

const hasFfmpeg = (() => {
  try {
    execFileSync(resolveFfmpeg(process.env), ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

describe('episode workflows', () => {
  let env: TestWorkflowEnvironment;
  beforeAll(async () => {
    env = await TestWorkflowEnvironment.createTimeSkipping();
  });
  afterAll(async () => {
    await env?.teardown();
  });

  /** Stand-in podcast activities that record what the workflow asked for. */
  function standIns(options: { failCheck?: string[]; failExportEdition?: boolean } = {}) {
    const calls: string[] = [];
    const activities = {
      async writeEpisodeScript({ language, feedback }: { language: string; feedback?: string }) {
        calls.push(`${language}:write${feedback ? ':rewrite' : ''}`);
        return { scriptVersion: 'v-test', reused: false };
      },
      async checkEpisodeScript({ language }: { language: string }) {
        calls.push(`${language}:check`);
        return options.failCheck?.includes(language)
          ? { ok: false, problems: ['Turn 1: invented a number'] }
          : { ok: true, problems: [] };
      },
      async synthesizeEpisode({ language }: { language: string }) {
        calls.push(`${language}:synthesize`);
        return { durationSeconds: 500, bytes: 1, synthesized: 1, reused: 0 };
      },
      async exportEpisode({ language }: { language: string }) {
        calls.push(`${language}:export`);
        return { audioKey: `audio/${language}.mp3`, keys: [] };
      },
      async markEpisodeFailed({ language, reason }: { language: string; reason: string }) {
        calls.push(`${language}:failed:${reason.split(':')[0]}`);
      },
    };
    return { calls, activities };
  }

  async function withWorkers<T>(activities: object, run: () => Promise<T>): Promise<T> {
    const queues = ['newsroom', 'llm', 'audio'];
    const workers = await Promise.all(
      queues.map((taskQueue) =>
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
      return await run();
    } finally {
      for (const w of workers) w.shutdown();
      await running;
    }
  }

  test('the daily edition starts one child per language; one failing leaves the other and the edition intact', async () => {
    const deps = testDeps();
    const { calls, activities } = standIns({ failCheck: ['zh'] });
    const merged = { ...createActivities(deps), ...activities };
    await withWorkers(merged, async () => {
      const result = await env.client.workflow.execute(dailyEditionWorkflow, {
        taskQueue: 'newsroom',
        workflowId: 'podcast-daily',
        args: [{ editionDate: DATE, podcastLanguages: ['en', 'zh'] }],
      });
      expect(result.stage).toBe('published');
      expect(result.episodes).toEqual([
        { language: 'en', status: 'started' },
        { language: 'zh', status: 'started' },
      ]);
      const en = await env.client.workflow.getHandle(`episode-${DATE}-en`).result();
      expect(en).toMatchObject({ audioKey: 'audio/en.mp3', pageUpdated: true });
      await expect(env.client.workflow.getHandle(`episode-${DATE}-zh`).result()).rejects.toThrow();
    });
    // One rewrite with feedback, then no episode: never synthesized.
    expect(calls.filter((c) => c.startsWith('zh:'))).toEqual([
      'zh:write',
      'zh:check',
      'zh:write:rewrite',
      'zh:check',
      'zh:failed:ScriptCheckFailed',
    ]);
    expect(calls).toContain('en:export');
  });

  test('a speech budget refusal fails the episode without retrying', async () => {
    const { calls, activities } = standIns();
    const refusing = {
      ...activities,
      async synthesizeEpisode() {
        calls.push('en:synthesize');
        throw ApplicationFailure.nonRetryable('over the cap', 'TtsBudgetExceeded');
      },
      async exportEdition() {},
    };
    await withWorkers(refusing, async () => {
      await expect(
        env.client.workflow.execute(episodeWorkflow, {
          taskQueue: 'newsroom',
          workflowId: 'episode-budget',
          args: [{ editionDate: DATE, language: 'en' }],
        }),
      ).rejects.toThrow();
    });
    expect(calls.filter((c) => c === 'en:synthesize')).toHaveLength(1);
    expect(calls.at(-1)).toBe('en:failed:TtsBudgetExceeded');
  });
});

/** A published synthetic edition with a passed three-segment script. */
function seedScript(deps: ReturnType<typeof testDeps>): { scriptVersion: string; script: EpisodeScript } {
  deps.db.insert(schema.editions).values({ date: DATE, status: 'published', storyCount: 0 }).run();
  const line = 'Northwind moved its query cache onto the same machines that answer requests, which is the odd part.';
  const turn = (speaker: string, kind: 'greeting' | 'observe' | 'signoff') => ({ speaker, kind, text: line });
  const script: EpisodeScript = {
    language: 'en',
    date: DATE,
    title: 'A cache moves closer',
    description: 'Two hosts on one synthetic story.',
    segments: [
      { kind: 'open', title: 'Opening', turns: [turn('Mia', 'greeting'), turn('Leo', 'greeting')] },
      { kind: 'brief', title: 'In brief', turns: [turn('Leo', 'observe'), turn('Mia', 'observe')] },
      { kind: 'close', title: 'Closing', turns: [turn('Mia', 'signoff')] },
    ],
  };
  const scriptVersion = scriptVersionFor(loadShowBible('en').version);
  deps.db
    .insert(schema.episodeScripts)
    .values({ date: DATE, language: 'en', scriptVersion, script, verdict: 'passed', model: 'mock' })
    .run();
  return { scriptVersion, script };
}

describe.skipIf(!hasFfmpeg)('synthesis and export (fake voice)', () => {
  /** The fake voice, counting requests and failing the numbered ones. */
  function countingVoice(failOn: number[] = [], model?: string) {
    const base = fakeVoice(model ? { model } : {});
    let requests = 0;
    const voice: DialogueVoice = {
      ...base,
      async synthesize(req) {
        requests++;
        if (failOn.includes(requests)) throw new Error('the connection dropped');
        return base.synthesize(req);
      },
    };
    return { voice, requests: () => requests };
  }

  const config = (cap: number, price: number) => {
    const base = loadPodcastConfig();
    return {
      ...base,
      budget: { monthlyCapUsd: cap },
      prices: { 'fake-voice': { usdPerMillionInput: 0, usdPerMillionOutput: price } },
    };
  };

  test('a retry reuses finished segments, then the episode and its page are published', async () => {
    const counting = countingVoice([3]);
    const uploader = recordingExportUploader();
    const deps = testDeps({ podcastConfig: config(15, 0), voiceFor: () => counting.voice, exportUploader: uploader });
    const acts = createActivities(deps);
    const { scriptVersion, script } = seedScript(deps);
    const ref = { editionDate: DATE, language: 'en' as const, scriptVersion };

    await expect(new MockActivityEnvironment().run(acts.synthesizeEpisode, ref)).rejects.toThrow('dropped');
    const second = await new MockActivityEnvironment().run(acts.synthesizeEpisode, ref);

    expect(second).toMatchObject({ reused: 2, synthesized: 1 });
    // Two good segments, one failure, one retry of that segment only.
    expect(counting.requests()).toBe(4);
    const spoken = script.segments.flatMap((s) => s.turns).reduce((n, t) => n + estimatedSeconds(t.text, 'en'), 0);
    expect(second.durationSeconds).toBeGreaterThan(spoken);

    const { audioKey, keys } = await new MockActivityEnvironment().run(acts.exportEpisode, ref);
    expect(audioKey).toMatch(new RegExp(`^audio/${DATE}-en-[0-9a-f]+\\.mp3$`));
    expect(keys).toEqual(expect.arrayContaining([audioKey, `episodes/${DATE}-en.json`, 'feeds/podcast-en.xml']));
    const feed = uploader.puts.find((p) => p.key === 'feeds/podcast-en.xml')?.body ?? '';
    expect(feed).toContain(`__SITE_ORIGIN__/pub/__LISTENER_TOKEN__/${audioKey}`);
    expect(feed).toMatch(/<itunes:block>\s*[Yy]es\s*<\/itunes:block>/);

    await acts.exportEdition({ editionDate: DATE });
    const page = uploader.puts.findLast((p) => p.key === `editions/${DATE}/index.html`)?.body ?? '';
    expect(page).toContain(audioKey);
  });

  test('a paid voice over the monthly cap is refused before any request', async () => {
    const counting = countingVoice();
    const deps = testDeps({
      podcastConfig: config(0.000001, 1000),
      voiceFor: () => counting.voice,
      now: () => NOW,
    });
    const acts = createActivities(deps);
    const { scriptVersion } = seedScript(deps);

    await expect(
      new MockActivityEnvironment().run(acts.synthesizeEpisode, { editionDate: DATE, language: 'en', scriptVersion }),
    ).rejects.toMatchObject({ type: 'TtsBudgetExceeded' });
    expect(counting.requests()).toBe(0);
  });
});

describe('pure rules', () => {
  test('a number must be stated: no rounding, in English or Chinese', () => {
    expect(unsupportedNumbers('Query time fell thirty-one percent.', [31])).toEqual([]);
    expect(unsupportedNumbers('Query time fell about thirty percent.', [31])).not.toEqual([]);
    expect(unsupportedNumbers('一共 15136 份评审。', [15136])).toEqual([]);
    expect(unsupportedNumbers('一共一万五千份评审。', [15136])).not.toEqual([]);
    // Doubled numerals are idioms, not quantities.
    expect(unsupportedNumbers('这几个模数两两互素。', [])).toEqual([]);
  });

  test('the lexicon respells whole terms and leaves voice tags alone', () => {
    const lexicon = { version: 1, en: { 'llama.cpp': 'llama dot C P P', pause: 'paws' }, zh: {} };
    expect(applyLexicon('llama.cpp <short pause> then pause.', lexicon, 'en', 'fake')).toBe(
      'llama dot C P P <short pause> then paws.',
    );
  });

  test('long segments split on whole turns, and quota waits grow but stay bounded', () => {
    const turns = [{ text: 'a'.repeat(60) }, { text: 'b'.repeat(60) }, { text: 'c' }];
    expect(chunkTurns(turns, { maxTurns: 10, maxChars: 100 }).map((c) => c.length)).toEqual([1, 2]);
    expect(quotaRetryDelayMs(1, undefined)).toBe(5 * 60_000);
    expect(quotaRetryDelayMs(10, undefined)).toBe(60 * 60_000);
  });
});

test('the configured script checker is a model the checker chain actually contains', () => {
  const preferred = loadPodcastConfig().checkerModel;
  expect(loadNewsroomConfig().models.checker).toContain(`google:${preferred}`);
});

describe('Mandarin guards', () => {
  const problemsFor = (text: string, kind: 'observe' | 'reflect' = 'observe') => {
    const script: EpisodeScript = {
      language: 'zh',
      date: DATE,
      title: '测试',
      description: '测试',
      segments: [{ kind: 'open', title: '开场', turns: [{ speaker: '小雨', kind, text }] }],
    };
    const found = scriptProblems(script, {
      language: 'zh',
      date: DATE,
      hosts: ['小雨', '阿哲'],
      material: { date: DATE, stories: [], words: [], recentEpisodes: [], firstEpisode: false },
      shape: { deepStories: 0, briefStories: 0, targetMinutes: 1 },
    });
    // Structure findings are expected for a one-line script; keep the wording ones.
    return found.filter((p) => /资料本身|流行语|百分比|结尾回顾/.test(p));
  };

  test('the closing recap carries no multiples or percentages, though model names may have digits', () => {
    expect(problemsFor('今天聊了提速 83 倍的新算法。', 'reflect')).not.toEqual([]);
    expect(problemsFor('今天聊了 Fable 5.2 认出作者的事。', 'reflect')).toEqual([]);
  });

  test.each([
    '材料里可只有微基准测试。',
    '官方两天就滑跪撤回了。',
    '审稿人当场掉马甲。',
    '一个是 37%，一个是 22%，还有一个是 5%。',
  ])('rejects %s', (text) => {
    expect(problemsFor(text)).not.toEqual([]);
  });

  test.each(['他们研究的是电池材料，充电更快了。', '从 8% 提高到了 38%。', '模型认出了作者。'])(
    'accepts %s',
    (text) => {
      expect(problemsFor(text)).toEqual([]);
    },
  );
});
