// Backfill: only the difference between published editions and ready episodes
// is made, oldest first, stopping at the first failure.
import { describe, expect, test } from 'vitest';
import { roleSpecs } from '../src/activities/deps.ts';
import { loadNewsroomConfig } from '../src/config.ts';
import { missingEpisodes, runBackfill, speechEstimateUsd } from '../src/podcast/backfill.ts';
import { loadPodcastConfig } from '../src/podcast/config.ts';

const editions = [
  { date: '2026-11-29', status: 'published' },
  { date: '2026-11-27', status: 'published' },
  { date: '2026-11-28', status: 'published' },
  { date: '2026-11-30', status: 'draft' },
];
const episodes = [
  { date: '2026-11-28', language: 'en' as const, status: 'ready', reason: '' },
  { date: '2026-11-29', language: 'en' as const, status: 'failed', reason: 'TtsQuota' },
];

describe('what is missing', () => {
  test('published editions without a ready episode, oldest first; a failed one counts', () => {
    expect(missingEpisodes({ editions, episodes, languages: ['en'] })).toEqual([
      { editionDate: '2026-11-27', language: 'en' },
      { editionDate: '2026-11-29', language: 'en', failure: 'TtsQuota' },
    ]);
  });

  test('a ready episode in one language does not cover the other, and the date range is inclusive', () => {
    const out = missingEpisodes({ editions, episodes, languages: ['en', 'zh'], from: '2026-11-28', to: '2026-11-28' });
    expect(out).toEqual([{ editionDate: '2026-11-28', language: 'zh' }]);
  });

  test('once everything is ready there is nothing to do, so running again is harmless', () => {
    const ready = editions.map((e) => ({ date: e.date, language: 'en' as const, status: 'ready', reason: '' }));
    expect(missingEpisodes({ editions, episodes: ready, languages: ['en'] })).toEqual([]);
  });
});

describe('making them', () => {
  const batch = missingEpisodes({ editions, episodes: [], languages: ['en'] });

  test('stops at the first failure and reports what was not started', async () => {
    const asked: string[] = [];
    const outcome = await runBackfill(batch, async (e) => {
      asked.push(e.editionDate);
      if (e.editionDate === '2026-11-28') throw new Error('Workflow failed', { cause: new Error('quota') });
    });
    expect(asked).toEqual(['2026-11-27', '2026-11-28']);
    expect(outcome.made.map((e) => e.editionDate)).toEqual(['2026-11-27']);
    expect(outcome.failed?.reason).toBe('Workflow failed: quota');
    expect(outcome.notStarted.map((e) => e.editionDate)).toEqual(['2026-11-29']);
  });

  test('the configured speech models have a price, so the estimate and the cap see spending', () => {
    const config = loadPodcastConfig();
    // Gemini dialogue bills audio tokens: the target minutes at 25 a second, at $12 per million (flash-lite-tts).
    const gemini = {
      ...config,
      languages: {
        ...config.languages,
        zh: {
          ...config.languages.zh,
          voice: { adapter: 'gemini-dialogue' as const, model: 'gemini-3.8-flash-lite-tts' },
        },
      },
    };
    expect(speechEstimateUsd(gemini, 'zh')).toBeCloseTo((config.show.targetMinutes * 60 * 25 * 12) / 1e6, 6);
    // A line-by-line provider bills characters: the target minutes of 165 words of about 6 characters.
    const minimax = {
      ...config,
      languages: {
        ...config.languages,
        en: { ...config.languages.en, voice: { adapter: 'minimax' as const, model: 'speech-2.8-turbo' } },
      },
    };
    expect(speechEstimateUsd(minimax, 'en')).toBeCloseTo((config.show.targetMinutes * 165 * 6 * 60) / 1e6, 6);
    // Mandarin at the same provider: 260 characters a minute, billed double.
    expect(speechEstimateUsd(config, 'zh')).toBeCloseTo((config.show.targetMinutes * 260 * 2 * 60) / 1e6, 6);
  });
});

describe('which models a role may use', () => {
  const { models } = loadNewsroomConfig();

  test('by default the configured chains', () => {
    expect(roleSpecs(models, {})).toBe(models);
  });

  test('local only sets no role, so every language model call stays on the machine', () => {
    expect(roleSpecs(models, { NEWSROOM_LOCAL_ONLY: '1' })).toBeUndefined();
  });

  test('the podcast exception opens only script writing and script checking', () => {
    expect(roleSpecs(models, { NEWSROOM_LOCAL_ONLY: '1', NEWSROOM_HOSTED_PODCAST: '1' })).toEqual({
      script: models.script,
      scriptChecker: models.scriptChecker ?? models.checker,
    });
  });

  test('without its own scriptChecker chain, podcast scripts are checked by the summary checker', () => {
    const { scriptChecker: _, ...withoutScriptChecker } = models;
    expect(roleSpecs(withoutScriptChecker, { NEWSROOM_LOCAL_ONLY: '1', NEWSROOM_HOSTED_PODCAST: '1' })).toEqual({
      script: models.script,
      scriptChecker: models.checker,
    });
  });
});
