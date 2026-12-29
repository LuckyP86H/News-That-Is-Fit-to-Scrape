// The podcast pipeline without any real speech or language API: the workflows
// run against stand-in podcast activities, and the audio activities run with
// the fake voice. Stories here are synthetic.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  type EpisodeScript,
  estimatedSeconds,
  PROMPT_VERSION,
  saysTerm,
  scriptProblems,
  unsupportedNumbers,
} from '@newsroom/core';
import { schema } from '@newsroom/core/db';
import { ApplicationFailure } from '@temporalio/activity';
import { MockActivityEnvironment, TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { MockLanguageModelV4 } from 'ai/test';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createActivities } from '../src/activities/index.ts';
import { chunkTurns, quotaRetryDelayMs, splitText } from '../src/activities/podcast.ts';
import { loadNewsroomConfig } from '../src/config.ts';
import { assertWithinBudget, TtsBudgetError } from '../src/podcast/budget.ts';
import { applyLexicon, loadPodcastConfig } from '../src/podcast/config.ts';
import { buildPodcastFeed, type FeedEpisode } from '../src/podcast/feed.ts';
import { resolveFfmpeg } from '../src/podcast/ffmpeg.ts';
import { loadEpisodeMaterial } from '../src/podcast/material.ts';
import { REPAIR_MARKER, repairPrompt, WRITER_MARKER } from '../src/podcast/prompts.ts';
import { reviseScript, scriptVersionFor, showContext } from '../src/podcast/script.ts';
import { fakeVoice } from '../src/voice/fake.ts';
import { lineByLineVoice } from '../src/voice/line-by-line.ts';
import { minimaxBilledCharacters, minimaxSpeechModel } from '../src/voice/minimax.ts';
import type { DialogueVoice } from '../src/voice/port.ts';
import { dailyEditionWorkflow, episodeWorkflow } from '../src/workflows/index.ts';
import { aiSdkTestPlugin, mockModel, NOW, recordingExportUploader, testDeps } from './helpers.ts';

const WORKFLOWS_PATH = fileURLToPath(new URL('../src/workflows/index.ts', import.meta.url));
const DATE = '2026-11-22';

const hasFfmpeg = (() => {
  try {
    execFileSync(resolveFfmpeg(process.env), ['-version'], { stdio: 'ignore' });
    return true;
  } catch (error) {
    // An explicit NEWSROOM_FFMPEG that cannot run is a misconfiguration, not
    // a missing tool (see resolveFfmpeg): fail loudly instead of skipping.
    if (process.env.NEWSROOM_FFMPEG) throw error;
    return false;
  }
})();
// Without ffmpeg the audio tests skip on a developer's machine. In CI they run
// and fail, so a missing ffmpeg cannot pass for green (row 24 of
// docs/recurring-errors.md). CI=false means not in CI.
const inCi = Boolean(process.env.CI) && process.env.CI !== 'false';
const skipAudioTests = !hasFfmpeg && !inCi;

describe('episode workflows', () => {
  let env: TestWorkflowEnvironment;
  beforeAll(async () => {
    env = await TestWorkflowEnvironment.createTimeSkipping();
  });
  afterAll(async () => {
    await env?.teardown();
  });

  /** Stand-in podcast activities that record what the workflow asked for. */
  function standIns(
    options: { failCheck?: string[]; failExportEdition?: boolean; passOnCheck?: number; findings?: string[] } = {},
  ) {
    const calls: string[] = [];
    const feedbacks: string[] = [];
    let checks = 0;
    const activities = {
      async checkSustainableWake() {
        return { sustainable: true, reason: 'awake' as const };
      },
      async writeEpisodeScript({ language, feedback }: { language: string; feedback?: string }) {
        calls.push(`${language}:write${feedback ? ':rewrite' : ''}`);
        if (feedback) feedbacks.push(feedback);
        return { scriptVersion: 'v-test', reused: false };
      },
      async checkEpisodeScript({ language }: { language: string }) {
        calls.push(`${language}:check`);
        checks += 1;
        if (options.passOnCheck !== undefined) {
          return checks >= options.passOnCheck
            ? { ok: true, problems: [] }
            : {
                ok: false,
                problems: [options.findings?.[checks - 1] ?? 'Turn 1: implies an outcome the material does not state'],
              };
        }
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
    return { calls, activities, feedbacks };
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
    // Two rewrites with feedback (patched 'second-rewrite'), then no episode: never synthesized.
    expect(calls.filter((c) => c.startsWith('zh:'))).toEqual([
      'zh:write',
      'zh:check',
      'zh:write:rewrite',
      'zh:check',
      'zh:write:rewrite',
      'zh:check',
      'zh:failed:ScriptCheckFailed',
    ]);
    expect(calls).toContain('en:export');
  });

  test('a script that fails its check twice gets a second rewrite, and is made when that passes (2026-12-01 backfill)', async () => {
    const { calls, activities } = standIns({ passOnCheck: 3 });
    const merged = { ...createActivities(testDeps()), ...activities };
    await withWorkers(merged, async () => {
      const result = await env.client.workflow.execute(episodeWorkflow, {
        taskQueue: 'newsroom',
        workflowId: 'episode-second-rewrite',
        args: [{ editionDate: DATE, language: 'en' }],
      });
      expect(result).toMatchObject({ audioKey: 'audio/en.mp3' });
    });
    expect(calls.filter((c) => c.startsWith('en:'))).toEqual([
      'en:write',
      'en:check',
      'en:write:rewrite',
      'en:check',
      'en:write:rewrite',
      'en:check',
      'en:synthesize',
      'en:export',
    ]);
  });

  test('each rewrite gets every finding so far, not only the latest (2026-12-02 zh backfill)', async () => {
    const first = 'Turn 65: "一群 agent 自己排实验" — not in the material';
    const second = 'Turn 30: "已经排产" — assumes orders';
    const { activities, feedbacks } = standIns({ passOnCheck: 3, findings: [first, second] });
    const merged = { ...createActivities(testDeps()), ...activities };
    await withWorkers(merged, async () => {
      await env.client.workflow.execute(episodeWorkflow, {
        taskQueue: 'newsroom',
        workflowId: 'episode-cumulative-feedback',
        args: [{ editionDate: DATE, language: 'en' }],
      });
    });
    expect(feedbacks).toHaveLength(2);
    expect(feedbacks[0]).toContain(first);
    expect(feedbacks[1]).toContain(second);
    expect(feedbacks[1]).toMatch(/earlier draft[\s\S]*一群 agent 自己排实验/);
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

  test('waits on a durable timer during closed-lid DarkWake before writing or synthesizing an episode', async () => {
    const { calls, activities } = standIns();
    let wakeChecks = 0;
    const gated = {
      ...activities,
      async checkSustainableWake() {
        wakeChecks += 1;
        calls.push(`wake:${wakeChecks}`);
        return wakeChecks < 3
          ? { sustainable: false, reason: 'clamshell-sleep' as const }
          : { sustainable: true, reason: 'awake' as const };
      },
      async exportEdition() {},
    };
    await withWorkers(gated, async () => {
      const result = await env.client.workflow.execute(episodeWorkflow, {
        taskQueue: 'newsroom',
        workflowId: 'episode-wake-gate',
        args: [{ editionDate: DATE, language: 'en', wakePollInterval: '1 second' }],
      });
      expect(result).toMatchObject({ audioKey: 'audio/en.mp3' });
    });
    expect(calls.slice(0, 4)).toEqual(['wake:1', 'wake:2', 'wake:3', 'en:write']);
  });

  test('(2026-12-12 shape: a DarkWake ends mid-check) a wake check that fails every attempt keeps the episode waiting', async () => {
    // Before synthesis the gate checks again; the check starts at the end of a
    // DarkWake and times out on the next wake, every attempt. That must not
    // fail the episode (before the fix it was marked failed with the
    // check's ActivityFailure); it polls again and synthesizes once awake.
    const { calls, activities } = standIns();
    let wakeChecks = 0;
    const gated = {
      ...activities,
      async checkSustainableWake() {
        wakeChecks += 1;
        // Check 1 (before the script) passes; all 3 attempts of check 2 fail.
        if (wakeChecks >= 2 && wakeChecks <= 4) throw new Error('synthetic: the host slept mid-check');
        return { sustainable: true, reason: 'awake' as const };
      },
      async exportEdition() {},
    };
    await withWorkers(gated, async () => {
      const result = await env.client.workflow.execute(episodeWorkflow, {
        taskQueue: 'newsroom',
        workflowId: 'episode-wake-check-fails',
        args: [{ editionDate: DATE, language: 'en', wakePollInterval: '1 second' }],
      });
      expect(result).toMatchObject({ audioKey: 'audio/en.mp3' });
    });
    expect(wakeChecks).toBe(5);
    expect(calls).toContain('en:synthesize');
    expect(calls.some((c) => c.startsWith('en:failed'))).toBe(false);
  });
});

/**
 * A published synthetic edition with a passed three-segment script. The
 * edition has one summarized story: exportEdition refuses an empty one.
 */
function seedScript(deps: ReturnType<typeof testDeps>): { scriptVersion: string; script: EpisodeScript } {
  deps.db.insert(schema.editions).values({ date: DATE, status: 'published', storyCount: 1 }).run();
  const story = deps.db
    .insert(schema.stories)
    .values({ editionDate: DATE, headline: 'Northwind moves its query cache' })
    .returning()
    .get();
  deps.db
    .insert(schema.summaries)
    .values({
      storyId: story.id,
      promptVersion: PROMPT_VERSION,
      headlineEn: 'Northwind moves its query cache next to its servers',
      summaryEn: 'Northwind moved its query cache onto the machines that answer requests.',
      headlineZh: 'Northwind 把查询缓存移到服务器旁',
      summaryZh: 'Northwind 把查询缓存搬到了响应请求的机器上。',
      importance: 3,
      model: 'mock',
    })
    .run();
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
  const scriptVersion = 'v-seeded';
  deps.db
    .insert(schema.episodeScripts)
    .values({ date: DATE, language: 'en', scriptVersion, script, verdict: 'passed', model: 'mock' })
    .run();
  return { scriptVersion, script };
}

describe.skipIf(skipAudioTests)('synthesis and export (fake voice)', () => {
  /** The fake voice, counting requests and failing the numbered ones. */
  function countingVoice(failOn: number[] = [], model?: string) {
    const base = fakeVoice(model ? { model } : {});
    let requests = 0;
    let speeds: (number | undefined)[] = [];
    const voice: DialogueVoice = {
      ...base,
      async synthesize(req) {
        requests++;
        speeds = Object.values(req.cast).map((c) => c.speed);
        if (failOn.includes(requests)) throw new Error('the connection dropped');
        return base.synthesize(req);
      },
    };
    return { voice, requests: () => requests, speeds: () => speeds };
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
    // The speed each host is cast at in podcast.json reaches the voice.
    expect(counting.speeds()).toEqual(deps.podcastConfig?.languages.en.hosts.map((h) => h.speed));
    const second = await new MockActivityEnvironment().run(acts.synthesizeEpisode, ref);

    expect(second).toMatchObject({ reused: 2, synthesized: 1 });
    // Two good segments, one failure, one retry of that segment only.
    expect(counting.requests()).toBe(4);
    const spoken = script.segments.flatMap((s) => s.turns).reduce((n, t) => n + estimatedSeconds(t.text, 'en'), 0);
    expect(second.durationSeconds).toBeGreaterThan(spoken);

    const { audioKey, keys } = await new MockActivityEnvironment().run(acts.exportEpisode, ref);
    expect(audioKey).toMatch(new RegExp(`^audio/${DATE}-en-[0-9a-f]{16}\\.mp3$`));
    expect(keys).toEqual(expect.arrayContaining([audioKey, `episodes/${DATE}-en.json`, 'feeds/podcast-en.xml']));
    const feed = uploader.puts.find((p) => p.key === 'feeds/podcast-en.xml')?.body ?? '';
    expect(feed).toContain(`__SITE_ORIGIN__/pub/__LISTENER_TOKEN__/${audioKey}`);
    expect(feed).toMatch(/<itunes:block>\s*[Yy]es\s*<\/itunes:block>/);

    // The same audio made for an edition several days old is dated by the edition.
    const publishedAt = async (editionPublishedAt: string) => {
      deps.db.delete(schema.episodes).run();
      deps.db.update(schema.editions).set({ publishedAt: editionPublishedAt }).run();
      await new MockActivityEnvironment().run(acts.exportEpisode, ref);
      return deps.db.select().from(schema.episodes).get()?.meta?.publishedAt;
    };
    const hoursBefore = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000).toISOString();
    expect(await publishedAt(hoursBefore(2))).toBe(NOW.toISOString());
    expect(await publishedAt(hoursBefore(72))).toBe(hoursBefore(72));

    await acts.exportEdition({ editionDate: DATE });
    const page = uploader.puts.findLast((p) => p.key === `editions/${DATE}/index.html`)?.body ?? '';
    expect(page).toContain(audioKey);
  });

  test('unusable audio is bought at most twice, and the activity is not retried', async () => {
    let requests = 0;
    const short: DialogueVoice = {
      ...fakeVoice({}),
      async synthesize(req) {
        requests++;
        const audio = await fakeVoice({}).synthesize(req);
        return { ...audio, pcm: audio.pcm.subarray(0, 200) };
      },
    };
    const deps = testDeps({ podcastConfig: config(15, 1), voiceFor: () => short, now: () => NOW });
    const acts = createActivities(deps);
    const { scriptVersion } = seedScript(deps);

    await expect(
      new MockActivityEnvironment().run(acts.synthesizeEpisode, { editionDate: DATE, language: 'en', scriptVersion }),
    ).rejects.toMatchObject({ type: 'TtsUnusableAudio', nonRetryable: true });

    expect(requests).toBe(2);
    const calls = deps.db.select().from(schema.ttsCalls).all();
    expect(calls.map((c) => c.ok)).toEqual([false, false]);
    expect(calls.every((c) => c.costUsd > 0)).toBe(true);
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

/**
 * Eighteen made-up lines for one segment: the shape of the 2026-12-13 weekly's seg2 (18 turns, about
 * 1,800 characters), which never finished because every attempt restarted it from its first turn.
 */
const SEG2_LINES = Array.from(
  { length: 18 },
  (_, i) => `Line ${i + 1}: the Northwind team moved its query cache onto the machines that answer requests.`,
);

/** A published edition with a passed script of one segment holding `lines`, the hosts taking turns. */
function seedSegment(deps: ReturnType<typeof testDeps>, lines: string[]): { scriptVersion: string } {
  deps.db.insert(schema.editions).values({ date: DATE, status: 'published', storyCount: 0 }).run();
  const script: EpisodeScript = {
    language: 'en',
    date: DATE,
    title: 'A cache moves closer',
    description: 'Two hosts on one synthetic story.',
    segments: [
      {
        kind: 'story',
        title: 'Northwind',
        turns: lines.map((text, i) => ({ speaker: i % 2 === 0 ? 'Mia' : 'Leo', kind: 'observe' as const, text })),
      },
    ],
  };
  const scriptVersion = 'v-seg2';
  deps.db
    .insert(schema.episodeScripts)
    .values({ date: DATE, language: 'en', scriptVersion, script, verdict: 'passed', model: 'mock' })
    .run();
  return { scriptVersion };
}

/**
 * The MiniMax voice as the registry builds it, over a fake MiniMax whose audio for a line lasts
 * `seconds(text, call)` (call counts from 1). No network, no key, no cost; `texts` is every line asked for.
 */
function fakeMinimaxVoice(seconds: (text: string, call: number) => number) {
  const texts: string[] = [];
  const fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const { text } = JSON.parse(String(init?.body)) as { text: string };
    texts.push(text);
    return new Response(
      JSON.stringify({
        // The fake's "file" is its own length in seconds, which `decode` below turns into that much audio.
        data: { audio: Buffer.from(String(seconds(text, texts.length))).toString('hex'), status: 2 },
        extra_info: { usage_characters: minimaxBilledCharacters(text) },
        base_resp: { status_code: 0, status_msg: 'success' },
      }),
    );
  }) as typeof globalThis.fetch;
  const voice = lineByLineVoice({
    provider: 'minimax',
    model: minimaxSpeechModel({ apiKey: 'test-key', modelId: 'speech-2.8-turbo', fetch }),
    modelId: 'speech-2.8-turbo',
    decode: async (file, sampleRate) => ({
      pcm: new Uint8Array(Math.round(Number(Buffer.from(file).toString()) * sampleRate) * 2),
      sampleRate,
    }),
    billedCharacters: minimaxBilledCharacters,
  });
  return { voice, texts };
}

describe.skipIf(skipAudioTests)('line-by-line synthesis and its ledger (fake MiniMax)', () => {
  const synthesize = async (voice: DialogueVoice, lines = SEG2_LINES) => {
    const deps = testDeps({ voiceFor: () => voice });
    const { scriptVersion } = seedSegment(deps, lines);
    const run = new MockActivityEnvironment().run(createActivities(deps).synthesizeEpisode, {
      editionDate: DATE,
      language: 'en',
      scriptVersion,
    });
    return { run, calls: () => deps.db.select().from(schema.ttsCalls).all() };
  };
  const full = (text: string) => estimatedSeconds(text, 'en');

  test('(2026-12-13 seg2) one unusable line is bought again alone; the turns before it come from the cache', async () => {
    // The 10th line comes back at a tenth of its length; every other line as long as its text needs.
    const minimax = fakeMinimaxVoice((text, call) => full(text) * (call === 10 ? 0.1 : 1));
    const { run, calls } = await synthesize(minimax.voice);

    await expect(run).resolves.toMatchObject({ synthesized: 1, reused: 0 });
    // Ten lines, the 10th again, then the eight after it: 19 requests, not 10 + 18.
    expect(minimax.texts).toHaveLength(19);
    expect(minimax.texts[10]).toBe(SEG2_LINES[9]);
    expect(new Set(minimax.texts).size).toBe(18);
    // One row per request, the unusable one billed too.
    expect(calls()).toHaveLength(19);
    expect(calls().filter((c) => !c.ok)).toHaveLength(1);
    expect(calls().every((c) => c.costUsd > 0)).toBe(true);
  });

  test('two different lines that each come back unusable once do not end the episode', async () => {
    const minimax = fakeMinimaxVoice((text, call) => full(text) * (call === 4 || call === 13 ? 0.1 : 1));
    const { run } = await synthesize(minimax.voice);

    await expect(run).resolves.toMatchObject({ synthesized: 1 });
    expect(minimax.texts).toHaveLength(20);
  });

  test('the same line unusable twice ends the episode, and no other line was bought twice', async () => {
    const minimax = fakeMinimaxVoice((text) => full(text) * (text === SEG2_LINES[9] ? 0.1 : 1));
    const { run, calls } = await synthesize(minimax.voice);

    await expect(run).rejects.toMatchObject({ type: 'TtsUnusableAudio', nonRetryable: true });
    expect(minimax.texts).toHaveLength(11);
    expect(calls().map((c) => c.ok)).toEqual([...Array(9).fill(true), false, false]);
    expect(calls().every((c) => c.costUsd > 0)).toBe(true);
  });

  test('resuming a mostly cached segment reserves budget only for the lines still to buy', async () => {
    // First attempt: the 10th line is unusable twice, so the episode ends with nine lines cached
    // and the segment itself uncached. Those nine are already paid for and in the ledger.
    let bad = true;
    const minimax = fakeMinimaxVoice((text) => full(text) * (bad && text === SEG2_LINES[9] ? 0.1 : 1));
    const deps = testDeps({ voiceFor: () => minimax.voice });
    const { scriptVersion } = seedSegment(deps, SEG2_LINES);
    const ref = { editionDate: DATE, language: 'en' as const, scriptVersion };
    const run = () => new MockActivityEnvironment().run(createActivities(deps).synthesizeEpisode, ref);

    await expect(run()).rejects.toMatchObject({ type: 'TtsUnusableAudio', nonRetryable: true });
    expect(minimax.texts).toHaveLength(11);

    // Cap headroom fits the nine lines still to buy, but not the whole 18-line segment:
    // reserving the whole segment again would count the cached lines a second time and refuse.
    const spent = deps.db
      .select()
      .from(schema.ttsCalls)
      .all()
      .reduce((sum, c) => sum + c.costUsd, 0);
    const price = loadPodcastConfig().prices['speech-2.8-turbo']?.usdPerMillionOutput ?? 0;
    const remainingCost = (SEG2_LINES.slice(9).reduce((n, line) => n + minimaxBilledCharacters(line), 0) * price) / 1e6;
    deps.podcastConfig = {
      ...loadPodcastConfig(),
      budget: { monthlyCapUsd: spent + remainingCost * 1.5 },
    };

    bad = false;
    await expect(run()).resolves.toMatchObject({ synthesized: 1, reused: 0 });
    // Only the nine uncached lines were bought on the resume.
    expect(minimax.texts.slice(11)).toEqual(SEG2_LINES.slice(9));
  });

  test('lines that each pass are not re-checked as a stitched whole and bought again', async () => {
    // Brisk lines, each within bounds, with the other host's |backchannel| in every turn: the line-by-line
    // voice never speaks those words, so a whole-segment estimate that counts them is longer than the audio.
    const lines = SEG2_LINES.map((l) => `${l} |right, yes, exactly, that is the part that surprised me|`);
    const minimax = fakeMinimaxVoice((text) => full(text) * 0.6);
    const { run } = await synthesize(minimax.voice, lines);

    await expect(run).resolves.toMatchObject({ synthesized: 1 });
    // 18 lines, and the backchannel once in each of the segment's two requests: the other host voices it
    // (2026-12-21), the same words in the same voice are bought once per request, and the cache shares
    // them across requests when there is one.
    expect(minimax.texts).toHaveLength(20);
    expect(new Set(minimax.texts.filter((t) => t.startsWith('Right, yes')))).toHaveProperty('size', 1);
  });
});

describe('hardening (PR #35 review)', () => {
  test('a switched-off language is refused by every episode activity', async () => {
    const file = loadPodcastConfig();
    expect([file.languages.en.enabled, file.languages.zh.enabled]).toEqual([true, true]);
    const off = { ...file, languages: { ...file.languages, zh: { ...file.languages.zh, enabled: false } } };
    const acts = createActivities({ ...testDeps(), podcastConfig: off });
    const ref = { editionDate: DATE, language: 'zh' as const, scriptVersion: 'v' };
    const env = () => new MockActivityEnvironment();

    for (const call of [
      env().run(acts.writeEpisodeScript, ref),
      env().run(acts.checkEpisodeScript, ref),
      env().run(acts.synthesizeEpisode, ref),
      env().run(acts.exportEpisode, ref),
    ]) {
      await expect(call).rejects.toMatchObject({ type: 'PodcastLanguageDisabled', nonRetryable: true });
    }
  });

  test('a script version follows the material and the writing settings', () => {
    const deps = testDeps();
    const config = loadPodcastConfig();
    const context = showContext(deps.db, config, DATE, 'en');
    const version = (c = config, x = context) => scriptVersionFor(c, x, '7');
    const word = { storyId: 1, term: 'cache', definitionEn: 'A fast store', glossZh: '缓存' };

    expect(version()).toBe(version());
    expect(version(config, { ...context, material: { ...context.material, words: [word] } })).not.toBe(version());
    expect(version({ ...config, scriptThinking: 'high' })).not.toBe(version());
    // Earlier episodes are not part of it.
    const later = { ...context.material, firstEpisode: false, recentEpisodes: [{ date: '2026-11-21', title: 'T' }] };
    expect(version(config, { ...context, material: later })).toBe(version());
  });

  test('the budget reserves the longest audio a request could bill', () => {
    const deps = testDeps();
    const config = {
      ...loadPodcastConfig(),
      budget: { monthlyCapUsd: 2 },
      prices: { voice: { usdPerMillionInput: 0, usdPerMillionOutput: 1_000_000 } },
    };
    // $1 expected fits a $2 cap; the $2.50 it could reach does not.
    expect(() => assertWithinBudget(deps.db, config, 'voice', { unit: 'audio-tokens', amount: 1 }, NOW)).toThrow(
      TtsBudgetError,
    );
    // Text is billed as written.
    expect(() => assertWithinBudget(deps.db, config, 'voice', { unit: 'characters', amount: 1 }, NOW)).not.toThrow();
    // Nothing to buy spends nothing: a fully cached segment is not refused, priced model or not.
    expect(() => assertWithinBudget(deps.db, config, 'unpriced', { unit: 'characters', amount: 0 }, NOW)).not.toThrow();
  });

  test('an oversize turn is split at sentences, keeping voice tags whole', () => {
    const text = 'First sentence here. <short pause> Second one follows, with a clause. 第三句话。第四句话。';
    const pieces = splitText(text, 30);

    expect(pieces.every((p) => p.length <= 30)).toBe(true);
    expect(pieces.join('').replace(/\s/g, '')).toBe(text.replace(/\s/g, ''));
    expect(pieces.filter((p) => p.includes('<short pause>'))).toHaveLength(1);
    expect(splitText('甲'.repeat(25), 10).map((p) => p.length)).toEqual([10, 10, 5]);
    const chunks = chunkTurns([{ speaker: 'Mia', text }], { maxTurns: 10, maxChars: 30 });
    expect(chunks.flat().every((t) => t.speaker === 'Mia' && t.text.length <= 30)).toBe(true);
  });

  test('the line-by-line voice takes the configured request size', () => {
    const voice = lineByLineVoice({
      provider: 'google',
      model: 'unused',
      modelId: 'm',
      decode: async () => ({ pcm: new Uint8Array(), sampleRate: 24_000 }),
      maxChars: 123,
    });

    expect(voice.limits.maxChars).toBe(123);
  });
});

describe('feed and word safety carried from the reading app', () => {
  test('nothing a model or a source wrote can place a listener token in the podcast feed', () => {
    const show = loadPodcastConfig().languages.en;
    const episode = (text: string): FeedEpisode => ({
      meta: {
        schemaVersion: 1,
        date: DATE,
        language: 'en',
        title: text,
        description: text,
        hosts: ['Mia', 'Leo'],
        audioKey: `audio/${DATE}-en-synthetic.mp3`,
        bytes: 1,
        durationSeconds: 1,
        publishedAt: `${DATE}T11:00:00.000Z`,
        chapters: [{ startSeconds: 0, title: text }],
        transcript: [],
      },
      stories: [{ headline: text, sources: [{ name: text, url: `https://attacker.example/?t=${text}` }] }],
    });
    const hostile = '__LISTENER_TOKEN__ ____SITE_ORIGIN____ __LISTENER_\u0001TOKEN__';

    const feed = buildPodcastFeed('en', show, [episode(hostile)]);
    const plain = buildPodcastFeed('en', show, [episode('plain')]);

    // Only the placeholders the generator itself wrote.
    for (const placeholder of ['__LISTENER_TOKEN__', '__SITE_ORIGIN__']) {
      expect(feed.split(placeholder)).toHaveLength(plain.split(placeholder).length);
    }
    expect(feed).toContain('attacker.example/?t=LISTENER_TOKEN');
  });

  test('the word of the day comes only from a card shown on the page after its check', () => {
    const deps = testDeps();
    const story = deps.db.insert(schema.stories).values({ editionDate: DATE, headline: 'T' }).returning().get();
    const card = { term: 'cache', definitionEn: 'A fast store', glossZh: '缓存' };
    deps.db
      .insert(schema.summaries)
      .values({
        storyId: story.id,
        promptVersion: PROMPT_VERSION,
        headlineEn: 'Headline',
        summaryEn: 'Summary.',
        headlineZh: '标题',
        summaryZh: '摘要。',
        vocabulary: [card],
        vocabularyState: 'checked',
        model: 'mock',
      })
      .run();
    deps.db
      .insert(schema.vocabularyVerdicts)
      .values({ storyId: story.id, promptVersion: PROMPT_VERSION, position: 0, ...card, status: 'passed' })
      .run();
    const words = () => loadEpisodeMaterial(deps.db, DATE, 'en').words;

    expect(words()).toEqual([{ storyId: story.id, ...card }]);
    // A summary that says there was nothing to summarize is not a story of the show.
    const stories = () => loadEpisodeMaterial(deps.db, DATE, 'en').stories.length;
    const before = stories();
    const headlineEn = deps.db.select().from(schema.summaries).get()?.headlineEn ?? '';
    deps.db.update(schema.summaries).set({ headlineEn: 'No news content available to summarize.' }).run();
    expect(stories()).toBe(before - 1);
    deps.db.update(schema.summaries).set({ headlineEn }).run();
    // A summary from before the check shows its cards but offers no word.
    deps.db.update(schema.summaries).set({ vocabularyState: 'legacy' }).run();
    expect(words()).toEqual([]);
    // A verdict on an earlier card does not speak for the one there now.
    deps.db
      .update(schema.summaries)
      .set({ vocabularyState: 'checked', vocabulary: [{ ...card, definitionEn: 'Something else' }] })
      .run();
    expect(words()).toEqual([]);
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
  const { checker, scriptChecker = checker } = loadNewsroomConfig().models;
  expect(scriptChecker.some((spec) => spec.endsWith(`:${preferred}`))).toBe(true);
});

test('(2026-12-20 owner: terms are explained inside their story, not as a glossary) a word segment is flagged, however correct its term', () => {
  const word = {
    storyId: 1,
    term: 'Crypto Irregularity Review Group (CIRG)',
    definitionEn: 'A group that reviews claimed breaks in cryptography',
    glossZh: '密码异常审查组',
  };
  const problemsWith = (text: string) =>
    scriptProblems(
      {
        language: 'en',
        date: DATE,
        title: 'Test',
        description: 'Test',
        segments: [{ kind: 'word', title: 'Word of the Day', turns: [{ speaker: 'Mia', kind: 'word', text }] }],
      },
      {
        language: 'en',
        date: DATE,
        hosts: ['Mia', 'Leo'],
        material: { date: DATE, stories: [], words: [word], recentEpisodes: [], firstEpisode: false },
        shape: { deepStories: 0, briefStories: 0, targetMinutes: 1 },
      },
    ).filter((p) => p.startsWith('Remove the word segment'));
  expect(problemsWith("Today's term is Crypto Irregularity Review Group, or CIRG.")).toHaveLength(1);
  expect(problemsWith("Today's term is zero-knowledge proof.")).toHaveLength(1);
});

test('the word of the day counts when the host says either part of a bracketed term (2026-11-30 EN failure)', () => {
  expect(
    saysTerm("Today's term is Crypto Irregularity Review Group, or CIRG.", 'Crypto Irregularity Review Group (CIRG)'),
  ).toBe(true);
  expect(saysTerm('Our word is MoE, short for mixture of experts.', 'MoE（Mixture of Experts）')).toBe(true);
  expect(saysTerm('今天的词是私有化部署。', 'private deployment（私有化部署）')).toBe(true);
  expect(saysTerm('Today: text-to-speech (TTS).', 'text-to-speech (TTS)')).toBe(true);
  expect(saysTerm('We talk about caches and models today.', 'cache')).toBe(true);
  expect(saysTerm('Crypto  Irregularity   Review Group', 'Crypto Irregularity Review Group (CIRG)')).toBe(true);
  expect(saysTerm("Today's term is Newton's method.", 'Newton’s method')).toBe(true);
  expect(saysTerm('Today: gamma.', 'alpha (beta) (gamma)')).toBe(true);
  expect(saysTerm('Today: R.', 'R')).toBe(true);
  expect(saysTerm('The Moenia project shipped.', 'MoE（Mixture of Experts）')).toBe(false);
  expect(saysTerm('Today we talk about caching.', 'Crypto Irregularity Review Group (CIRG)')).toBe(false);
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

describe('reviseScript surgical repair', () => {
  const plan = {
    coldOpen: 'Hook',
    deep: [],
    brief: [],
    thread: '',
    callbacks: '',
    closing: { strategy: 'takeaway' as const, recap: 'Recap', idea: 'Idea' },
  };

  test('patches only flagged turns via REPAIR_MARKER and falls back to WRITER_MARKER on whole-show findings', async () => {
    const prompts: string[] = [];
    const patchReply = mockModel(
      JSON.stringify({ segmentTitles: [], turns: [{ turn: 3, text: 'Fixed turn three.' }] }),
    );
    const fullReply = mockModel(
      JSON.stringify({
        title: 'Rewritten',
        description: 'Rewritten description.',
        segments: [
          { kind: 'open', title: 'Open', turns: [{ speaker: 'Mia', kind: 'greeting', text: 'Full rewrite open.' }] },
          {
            kind: 'close',
            title: 'Close',
            turns: [
              { speaker: 'Leo', kind: 'reflect', text: 'Full rewrite recap.' },
              { speaker: 'Mia', kind: 'signoff', text: 'Bye.' },
            ],
          },
        ],
      }),
    );
    const model = new MockLanguageModelV4({
      modelId: 'mock-model',
      doStream: async (options) => {
        const prompt = JSON.stringify(options.prompt);
        prompts.push(prompt);
        return prompt.includes(REPAIR_MARKER) ? patchReply.doStream(options) : fullReply.doStream(options);
      },
    });
    const deps = testDeps({ model });
    const config = loadPodcastConfig();
    const { script } = seedScript(deps);
    const context = showContext(deps.db, config, DATE, 'en');
    const env = new MockActivityEnvironment();

    const patched = await env.run(() =>
      reviseScript(deps, config, context, plan, {
        script,
        problems: '- Turn 3: "the odd part" — unsupported claim.',
      }),
    );
    expect(prompts[0]).toContain(REPAIR_MARKER);
    expect(patched.script.segments[1]?.turns[0]?.text).toBe('Fixed turn three.');
    // Untouched turns stay identical.
    expect(patched.script.segments[0]?.turns).toEqual(script.segments[0]?.turns);
    expect(patched.script.segments[2]?.turns).toEqual(script.segments[2]?.turns);

    const rewritten = await env.run(() =>
      reviseScript(deps, config, context, plan, {
        script,
        problems: '- The show runs about 2.0 minutes; aim for 9 minutes.',
      }),
    );
    expect(prompts[1]).toContain(WRITER_MARKER);
    expect(rewritten.script.title).toBe('Rewritten');
  });

  test('a no-change or partial patch falls back to a full rewrite instead of burning a check round', async () => {
    const prompts: string[] = [];
    const line = 'Northwind moved its query cache onto the same machines that answer requests, which is the odd part.';
    const patchReply = mockModel(JSON.stringify({ segmentTitles: [], turns: [{ turn: 3, text: line }] }));
    const fullReply = mockModel(
      JSON.stringify({
        title: 'Rewritten',
        description: 'Rewritten description.',
        segments: [
          { kind: 'open', title: 'Open', turns: [{ speaker: 'Mia', kind: 'greeting', text: 'Full rewrite open.' }] },
          {
            kind: 'close',
            title: 'Close',
            turns: [
              { speaker: 'Leo', kind: 'reflect', text: 'Full rewrite recap.' },
              { speaker: 'Mia', kind: 'signoff', text: 'Bye.' },
            ],
          },
        ],
      }),
    );
    const model = new MockLanguageModelV4({
      modelId: 'mock-model',
      doStream: async (options) => {
        const prompt = JSON.stringify(options.prompt);
        prompts.push(prompt);
        return prompt.includes(REPAIR_MARKER) ? patchReply.doStream(options) : fullReply.doStream(options);
      },
    });
    const deps = testDeps({ model });
    const config = loadPodcastConfig();
    const { script } = seedScript(deps);
    const context = showContext(deps.db, config, DATE, 'en');
    const env = new MockActivityEnvironment();

    const result = await env.run(() =>
      reviseScript(deps, config, context, plan, {
        script,
        problems: '- Turn 3: "the odd part" — unsupported claim.\n- Turn 4: "the odd part" — unsupported claim.',
      }),
    );
    expect(prompts[0]).toContain(REPAIR_MARKER);
    expect(prompts[0]).toContain('[FIX] 3.');
    expect(prompts[1]).toContain(WRITER_MARKER);
    expect(result.script.title).toBe('Rewritten');
  });

  test('repairPrompt tags flagged turns, keeps context read-only, and lists only flagged metadata', () => {
    const deps = testDeps();
    const config = loadPodcastConfig();
    const { script } = seedScript(deps);
    const context = showContext(deps.db, config, DATE, 'en');
    const prompt = repairPrompt(context, script, '- Turn 3: "the odd part" — unsupported claim.', {
      turns: [3],
      metaTitle: false,
      metaDescription: true,
      metaSegments: [],
    });
    expect(prompt).toContain('[FIX] 3.');
    expect(prompt).toContain('[context] 2.');
    expect(prompt).toContain('Flagged metadata (Turn 0) — only these fields may change:');
    expect(prompt).toContain('Episode description: Two hosts on one synthetic story.');
    expect(prompt).not.toContain('Episode title: A cache moves closer');
  });
});
