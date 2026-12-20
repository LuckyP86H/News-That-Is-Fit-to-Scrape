// The episode activities (design Section 5): write the script, check it,
// synthesize it, export it. Script rows live in `episode_scripts`, the finished
// or failed episode in `episodes`, every speech request in `tts_calls`. Each
// activity is safe to retry, and only a published edition ever gets audio.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  EARLIER_REJECTIONS_HEADER,
  type EpisodeChapter,
  type EpisodeMeta,
  EpisodePlan,
  EpisodeScript,
  episodeJsonKey,
  estimatedSeconds,
  estimatedTranscript,
  PODCAST_LANGUAGES,
  type PodcastLanguage,
  parseEditionDate,
  podcastFeedKey,
  repeatedRejections,
  type ScriptSegment,
  type TranscriptLine,
} from '@newsroom/core';
import { getEditionStories, schema, weeklyEpisodePage } from '@newsroom/core/db';
import { ApplicationFailure, Context } from '@temporalio/activity';
import { and, eq } from 'drizzle-orm';
import { decodeToPcm, joinSegments, renderMp3, trimSilence } from '../podcast/audio.ts';
import { assertWithinBudget, audioOutOfBounds, costUsd, TtsBudgetError } from '../podcast/budget.ts';
import { audioCacheDir, pruneCache, readCachedSegment, segmentKey, writeCachedSegment } from '../podcast/cache.ts';
import {
  applyLexicon,
  loadLexicon,
  loadPodcastConfig,
  loadShowBible,
  PODCAST_CONTENT_DIR,
  type PodcastConfig,
} from '../podcast/config.ts';
import { buildPodcastFeed, COVER_KEY, type FeedEpisode } from '../podcast/feed.ts';
import { FfmpegNotFoundError, resolveFfmpeg } from '../podcast/ffmpeg.ts';
import { publishedEditionDates } from '../podcast/material.ts';
import {
  checkScript,
  guardProblems,
  MAX_GUARD_REPAIRS,
  planEpisode,
  reviseScript,
  scriptVersionFor,
  showContext,
  writeScript,
} from '../podcast/script.ts';
import {
  type DialogueAudio,
  type DialogueRequest,
  type DialogueVoice,
  TtsAuthError,
  TtsQuotaError,
  TtsRequestError,
  TtsUnusableAudioError,
  type Usage,
} from '../voice/port.ts';
import { createVoice } from '../voice/registry.ts';
import { type PcmAudio, pcmSeconds, silence } from '../voice/wav.ts';
import type { ActivityDeps } from './deps.ts';
import { defaultUploader } from './publish.ts';

export interface EpisodeRef {
  /** The edition's date, or the last day of a weekly episode's week. */
  editionDate: string;
  language: PodcastLanguage;
  /** The first day of a weekly episode's week; absent for a one-day episode. */
  fromDate?: string;
  /**
   * Started by hand (pnpm podcast:make): allowed in a language switched off for
   * schedules. Published editions and the speech budget still apply.
   */
  onDemand?: boolean;
}

export interface ScriptRef extends EpisodeRef {
  scriptVersion: string;
}

/** What synthesis leaves on disk for the export to pick up. */
export interface EpisodeManifest {
  scriptVersion: string;
  audioPath: string;
  bytes: number;
  sha256: string;
  durationSeconds: number;
  chapters: EpisodeChapter[];
  transcript: TranscriptLine[];
  adapter: string;
  model: string;
  costUsd: number;
}

export interface SynthesisResult {
  durationSeconds: number;
  bytes: number;
  /** Segments rendered by this attempt. */
  synthesized: number;
  /** Segments taken from the cache: finished by an earlier attempt or run. */
  reused: number;
}

/** Progress carried in heartbeats: the cache keys of the finished segments (plus in-segment turn progress). */
export interface SynthesisProgress {
  done: string[];
  total: number;
  currentTurn?: { done: number; total: number };
}

const HEARTBEAT_EVERY_MS = 10_000;
/** An episode made this long after its edition is a backfill. */
const LATE_AFTER_MS = 24 * 60 * 60_000;
/** A weekly episode needs at least this many published editions in its week. */
export const MIN_WEEK_EDITIONS = 3;
const DAY_MS = 24 * 60 * 60_000;
/** Rate limits shorter than this are waited out inside the attempt. */
const INLINE_WAIT_MAX_MS = 90_000;
const INLINE_WAITS_PER_SEGMENT = 3;
/**
 * Times one request may come back unusable, each one billed, before giving up for good. For a voice that
 * works line by line each line is its own request: one bad line is bought again alone, and two different
 * lines that each fail once do not end the episode.
 */
const MAX_UNUSABLE_PER_REQUEST = 2;
const CHUNK_GAP_MS = 300;

const nonRetryable = (type: string, message: string) => ApplicationFailure.nonRetryable(message, type);

/** How long to wait before the next attempt after a quota refusal. Long, and longer each time. */
export function quotaRetryDelayMs(attempt: number, retryAfterMs: number | undefined): number {
  const minute = 60_000;
  return Math.min(60 * minute, Math.max(retryAfterMs ?? 0, 5 * minute * 2 ** (attempt - 1)));
}

/** Where to cut a text that is too long: after a sentence, else a clause, else a space. Never inside a voice tag. */
function breakPoint(text: string, maxChars: number): number {
  const tags = [...text.matchAll(/<[^<>]{1,40}>|\|[^|]{0,60}\|/g)].map(
    (m) => [m.index, m.index + m[0].length] as const,
  );
  const insideTag = (at: number) => tags.find(([from, to]) => at > from && at < to);
  for (const boundary of [/[。！？!?]|\.(?=\s)/g, /[；;，,、：:]/g, /\s/g]) {
    const ends = [...text.slice(0, maxChars).matchAll(boundary)].map((m) => m.index + 1).filter((at) => !insideTag(at));
    const last = ends.at(-1);
    if (last !== undefined) return last;
  }
  const tag = insideTag(maxChars);
  const cut = tag && tag[0] > 0 ? tag[0] : maxChars;
  // Not between the two halves of one character.
  return cut > 1 && /[\uD800-\uDBFF]/.test(text.charAt(cut - 1)) ? cut - 1 : cut;
}

/** One text as pieces no longer than `maxChars`. */
export function splitText(text: string, maxChars: number): string[] {
  const pieces: string[] = [];
  let rest = text.trim();
  while (rest.length > maxChars) {
    const cut = breakPoint(rest, maxChars);
    pieces.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest !== '') pieces.push(rest);
  return pieces;
}

/**
 * Splits a segment into requests that fit the voice's limits, keeping turns
 * whole except one that is by itself too long, which becomes several turns of
 * the same speaker.
 */
export function chunkTurns<T extends { text: string }>(
  turns: readonly T[],
  limits: { maxTurns: number; maxChars: number },
): T[][] {
  const chunks: T[][] = [];
  let current: T[] = [];
  let chars = 0;
  const fitted = turns.flatMap((turn) =>
    turn.text.length <= limits.maxChars
      ? [turn]
      : splitText(turn.text, limits.maxChars).map((text) => ({ ...turn, text })),
  );
  for (const turn of fitted) {
    if (current.length > 0 && (current.length >= limits.maxTurns || chars + turn.text.length > limits.maxChars)) {
      chunks.push(current);
      current = [];
      chars = 0;
    }
    current.push(turn);
    chars += turn.text.length;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

export function podcastActivities(deps: ActivityDeps) {
  const { db } = deps;
  const config = (): PodcastConfig => deps.podcastConfig ?? loadPodcastConfig();
  const workDir = ({ editionDate, language, fromDate }: EpisodeRef) =>
    join(deps.dataDir, 'podcast', `${fromDate ? 'week-' : ''}${editionDate}-${language}`);

  /**
   * Nothing is made in a language switched off (unless started by hand), or
   * from an unpublished edition (the same lock the web export has). A weekly
   * episode needs MIN_WEEK_EDITIONS published editions in a week of 7 days.
   */
  const requireEpisodeAllowed = ({ editionDate, language, fromDate, onDemand }: EpisodeRef): void => {
    for (const date of fromDate ? [fromDate, editionDate] : [editionDate]) {
      try {
        parseEditionDate(date);
      } catch {
        throw nonRetryable('InvalidEditionDate', `Edition date ${date} is not a YYYY-MM-DD date`);
      }
    }
    if (!PODCAST_LANGUAGES.includes(language)) {
      throw nonRetryable('InvalidPodcastLanguage', `Unknown podcast language ${language}`);
    }
    if (!onDemand && !config().languages[language].enabled) {
      throw nonRetryable(
        'PodcastLanguageDisabled',
        `The ${language} podcast is switched off (languages.${language}.enabled in config/podcast.json)`,
      );
    }
    if (fromDate) {
      const days = (Date.parse(editionDate) - Date.parse(fromDate)) / DAY_MS;
      if (days < 0 || days > 6) {
        throw nonRetryable('InvalidWeek', `A week runs 1 to 7 days; ${fromDate} to ${editionDate} does not`);
      }
      const published = publishedEditionDates(db, fromDate, editionDate);
      if (published.length < MIN_WEEK_EDITIONS) {
        throw nonRetryable(
          'EditionNotPublished',
          `Only ${published.length} editions from ${fromDate} to ${editionDate} are published; a weekly episode needs ${MIN_WEEK_EDITIONS}`,
        );
      }
      return;
    }
    const edition = db.select().from(schema.editions).where(eq(schema.editions.date, editionDate)).get();
    if (edition?.status !== 'published') {
      throw nonRetryable(
        'EditionNotPublished',
        `Edition ${editionDate} is not published (status: ${edition?.status ?? 'no edition row'}); no episode is made`,
      );
    }
  };

  /**
   * When a new episode counts as published: now, or for an edition more than a
   * day old (a backfill) the edition's own publication time, so podcast apps
   * list it with its day and not as today's news.
   */
  const publicationTime = (editionDate: string): string => {
    const now = deps.now();
    const edition = db.select().from(schema.editions).where(eq(schema.editions.date, editionDate)).get();
    const published = edition?.publishedAt;
    return published && now.getTime() - Date.parse(published) > LATE_AFTER_MS ? published : now.toISOString();
  };

  const scriptKey = ({ editionDate, language, scriptVersion }: ScriptRef) =>
    and(
      eq(schema.episodeScripts.date, editionDate),
      eq(schema.episodeScripts.language, language),
      eq(schema.episodeScripts.scriptVersion, scriptVersion),
    );
  const scriptRow = (ref: ScriptRef) => db.select().from(schema.episodeScripts).where(scriptKey(ref)).get();

  /** One plan per script version, so a script is never rewritten to another's plan. */
  const planPath = (ref: ScriptRef) => join(workDir(ref), `plan-${ref.scriptVersion}.json`);
  const readPlan = (ref: ScriptRef): EpisodePlan | undefined => {
    try {
      const path = planPath(ref);
      return EpisodePlan.parse(JSON.parse(readFileSync(path, 'utf8')));
    } catch {
      return undefined;
    }
  };

  const voiceFor = (language: PodcastLanguage, settings: PodcastConfig, ffmpeg: string): DialogueVoice =>
    deps.voiceFor?.(language) ??
    createVoice(settings.languages[language].voice, {
      env: process.env,
      maxChars: settings.synthesis.maxCharsPerRequest,
      decode: (audio, sampleRate, signal) => decodeToPcm(ffmpeg, audio, sampleRate, signal),
    });

  return {
    /**
     * Plans and writes one script, or — with `feedback` — rewrites the stored
     * one to fix the checker's problems. A script already written and not yet
     * failed is kept, so a retry or a re-run costs no model call.
     */
    async writeEpisodeScript({
      feedback,
      fresh,
      ...episode
    }: EpisodeRef & { feedback?: string; fresh?: boolean }): Promise<{ scriptVersion: string; reused: boolean }> {
      const { editionDate, language, fromDate } = episode;
      requireEpisodeAllowed(episode);
      const settings = config();
      const context = showContext(db, settings, editionDate, language, fromDate);
      if (context.shape.deepStories + context.shape.briefStories === 0) {
        throw nonRetryable('NoEpisodeMaterial', `Edition ${editionDate} has no story with enough content to discuss`);
      }
      const scriptVersion = scriptVersionFor(settings, context, loadShowBible(language).version);
      const ref = { ...episode, scriptVersion };
      const held = scriptRow(ref);
      if (held && !feedback && !fresh && held.verdict !== 'failed') return { scriptVersion, reused: true };

      let plan = feedback ? readPlan(ref) : undefined;
      if (!plan) {
        plan = (await planEpisode(deps, settings, context)).plan;
        mkdirSync(workDir(episode), { recursive: true });
        // Written aside and renamed, so a killed worker never leaves half a plan.
        writeFileSync(`${planPath(ref)}.tmp`, `${JSON.stringify(plan, null, 2)}\n`);
        renameSync(`${planPath(ref)}.tmp`, planPath(ref));
      }
      const revision = feedback && held ? { script: held.script, problems: feedback } : undefined;
      let { script, modelName } = revision
        ? await reviseScript(deps, settings, context, plan, revision)
        : await writeScript(deps, settings, context, plan);
      // The free guards first: a draft that breaks a rule they can see is sent
      // back with the exact lines, without spending the paid check or the
      // workflow's one rewrite on it. Turn-scoped problems are patched in place
      // so the rest of the script stays untouched.
      const plannedDeep = plan.deep.map((d) => d.storyId);
      for (let round = 0; round < MAX_GUARD_REPAIRS; round++) {
        const problems = [
          ...guardProblems(context, script, plannedDeep),
          ...(feedback ? repeatedRejections(script, feedback) : []),
        ];
        if (problems.length === 0) break;
        const guardFeedback = [
          ...problems.map((p) => `- ${p}`),
          ...(feedback ? ['', EARLIER_REJECTIONS_HEADER, feedback] : []),
        ].join('\n');
        ({ script, modelName } = await reviseScript(deps, settings, context, plan, {
          script,
          problems: guardFeedback,
        }));
      }
      const row = {
        script,
        verdict: 'unchecked' as const,
        problems: [],
        model: modelName,
        createdAt: deps.now().toISOString(),
      };
      db.insert(schema.episodeScripts)
        .values({ date: editionDate, language, scriptVersion, ...row })
        .onConflictDoUpdate({
          target: [schema.episodeScripts.date, schema.episodeScripts.language, schema.episodeScripts.scriptVersion],
          set: row,
        })
        .run();
      return { scriptVersion, reused: false };
    },

    /** Guards, then the strict model check. The verdict and its findings are stored with the script. */
    async checkEpisodeScript(ref: ScriptRef): Promise<{ ok: boolean; problems: string[] }> {
      requireEpisodeAllowed(ref);
      const row = scriptRow(ref);
      if (!row) throw nonRetryable('ScriptNotFound', `No script for ${ref.editionDate} ${ref.language}`);
      if (row.verdict === 'passed') return { ok: true, problems: [] };
      const settings = config();
      const context = showContext(db, settings, ref.editionDate, ref.language, ref.fromDate);
      const plan = readPlan(ref);
      const problems = await checkScript(
        deps,
        settings,
        context,
        EpisodeScript.parse(row.script),
        plan?.deep.map((d) => d.storyId) ?? [],
      );
      db.update(schema.episodeScripts)
        .set({ verdict: problems.length === 0 ? 'passed' : 'failed', problems })
        .where(scriptKey(ref))
        .run();
      return { ok: problems.length === 0, problems };
    },

    /**
     * Renders the approved script, one request per segment, into a loudness-
     * normalized MP3 with chapters. Finished segments are cached and named in
     * the heartbeat, so a retry or a restarted worker only does the rest.
     */
    async synthesizeEpisode(ref: ScriptRef): Promise<SynthesisResult> {
      requireEpisodeAllowed(ref);
      const row = scriptRow(ref);
      if (row?.verdict !== 'passed') {
        throw nonRetryable(
          'ScriptNotApproved',
          `The script for ${ref.editionDate} ${ref.language} has not passed its check`,
        );
      }
      const { editionDate, language } = ref;
      const script = EpisodeScript.parse(row.script);
      const settings = config();
      const show = settings.languages[language];
      const ctx = Context.current();
      const signal = ctx.cancellationSignal;
      const progress: SynthesisProgress = { done: [], total: 0 };
      const beat = setInterval(() => ctx.heartbeat(progress), HEARTBEAT_EVERY_MS);
      try {
        const ffmpeg = resolveFfmpeg(deps.ffmpegPath ? { NEWSROOM_FFMPEG: deps.ffmpegPath } : process.env);
        const voice = voiceFor(language, settings, ffmpeg);
        const lexicon = loadLexicon();
        const bibleVersion = loadShowBible(language).version;
        const cacheDir = audioCacheDir(deps.dataDir);
        const cast = Object.fromEntries(
          show.hosts.map((h) => [
            h.name,
            {
              voiceId: h.voiceId,
              ...(h.style ? { style: h.style } : {}),
              ...(h.apiName ? { apiName: h.apiName } : {}),
            },
          ]),
        );
        const requestsFor = (segment: ScriptSegment): DialogueRequest[] =>
          chunkTurns(
            segment.turns.map((t) => ({
              speaker: t.speaker,
              kind: t.kind,
              text: applyLexicon(t.text, lexicon, language, voice.provider),
              ...(t.style ? { style: t.style } : {}),
            })),
            voice.limits,
          ).map((turns) => ({ language, cast, turns, abortSignal: signal }));

        const plan = script.segments.map((segment) => ({
          segment,
          requests: requestsFor(segment).map((req) => ({ req, key: segmentKey(req, voice, bibleVersion) })),
        }));
        progress.total = plan.reduce((sum, s) => sum + s.requests.length, 0);
        const earlier = ctx.info.heartbeatDetails as SynthesisProgress | undefined;
        if (earlier?.done.length) {
          ctx.log.info('Resuming synthesis', { finishedBefore: earlier.done.length, total: progress.total });
        }
        ctx.heartbeat(progress);

        let synthesized = 0;
        let reused = 0;
        let lastCallAt = 0;

        const recordTtsCall = (billed: Usage | undefined, fallbackUnit: Usage['unit'], ms: number, ok: boolean) => {
          const usage = billed ?? { unit: fallbackUnit, amount: 0 };
          db.insert(schema.ttsCalls)
            .values({
              date: editionDate,
              language,
              provider: voice.provider,
              model: voice.model,
              unit: usage.unit,
              amount: usage.amount,
              costUsd: billed ? costUsd(settings, voice.model, usage) : 0,
              ms,
              ok,
              createdAt: deps.now().toISOString(),
            })
            .run();
        };

        const callVoice = async (req: DialogueRequest): Promise<DialogueAudio> => {
          const estimate = voice.estimateUsage(req);
          let waits = 0;
          /** Unusable answers so far: per line for a line-by-line voice, else for the whole request. */
          const unusable = new Map<string, number>();
          for (;;) {
            signal.throwIfAborted();
            // Reserve only what this attempt still has to buy, recomputed each time: a line-by-line
            // voice reuses its cached turns for free, and they are already in the ledger, so
            // reserving the whole segment would count them twice and refuse a resume (or a
            // one-line retry) that fits the cap. The per-call assert in beforeProviderCall still
            // guards every actual provider call.
            const pending = voice.estimatePendingUsage?.({ ...req, cacheDir }) ?? estimate;
            assertWithinBudget(db, settings, voice.model, pending, deps.now());
            const pause = lastCallAt + settings.synthesis.minSecondsBetweenRequests * 1000 - Date.now();
            if (pause > 0) await sleep(pause, undefined, { signal });
            const started = Date.now();
            let billed: Usage | undefined;
            let ok = false;
            let handledPerTurn = false;
            try {
              const audio = await voice.synthesize({
                ...req,
                cacheDir,
                onTurnProgress: ({ turnDone, turnTotal }) => {
                  progress.currentTurn = { done: turnDone, total: turnTotal };
                  ctx.heartbeat(progress);
                },
                beforeProviderCall: async (turnEstimate) => {
                  signal.throwIfAborted();
                  assertWithinBudget(db, settings, voice.model, turnEstimate, deps.now());
                  const turnPause = lastCallAt + settings.synthesis.minSecondsBetweenRequests * 1000 - Date.now();
                  if (turnPause > 0) await sleep(turnPause, undefined, { signal });
                  lastCallAt = Date.now();
                  ctx.heartbeat(progress);
                },
                onPerTurnLedger: () => {
                  handledPerTurn = true;
                },
                recordProviderCall: (call) => {
                  handledPerTurn = true;
                  recordTtsCall(call.billed, call.estimated.unit, call.ms, call.ok);
                },
              });
              billed = audio.usage;
              // A voice that works line by line has held every line to these bounds already. Checking
              // the stitched whole again could only fail on what it never synthesized (the other host's
              // |backchannels|, the gaps) and would buy every cached line once more to learn nothing.
              if (!handledPerTurn) {
                const expected = req.turns.reduce((sum, t) => sum + estimatedSeconds(t.text, language), 0);
                const actual = pcmSeconds(audio);
                if (audioOutOfBounds(actual, expected)) {
                  throw new TtsUnusableAudioError(
                    `Unusable audio: ${actual.toFixed(1)} s for a segment expected to take about ${expected.toFixed(1)} s`,
                  );
                }
              }
              ok = true;
              delete progress.currentTurn;
              return audio;
            } catch (err) {
              if (err instanceof TtsUnusableAudioError) {
                billed ??= err.usage;
                // Retried here and counted: left to the activity's retries it
                // would be bought again on every one of them. A bad line was
                // never cached, so trying again buys that line alone.
                const scope = err.line ?? 'request';
                const times = (unusable.get(scope) ?? 0) + 1;
                unusable.set(scope, times);
                if (times < MAX_UNUSABLE_PER_REQUEST) continue;
                throw nonRetryable('TtsUnusableAudio', `${err.message} (${times} times)`);
              }
              if (
                err instanceof TtsQuotaError &&
                err.retryAfterMs !== undefined &&
                err.retryAfterMs <= INLINE_WAIT_MAX_MS &&
                waits < INLINE_WAITS_PER_SEGMENT
              ) {
                ctx.log.warn('Speech rate limit; waiting', { retryAfterMs: err.retryAfterMs });
                await sleep(err.retryAfterMs + 1000, undefined, { signal });
                waits++;
                continue;
              }
              throw err;
            } finally {
              // Single-request voices (e.g. geminiDialogueVoice, test fakes) record one row here;
              // line-by-line adapters already recorded each provider HTTP call via recordProviderCall.
              if (!handledPerTurn) {
                lastCallAt = started;
                recordTtsCall(billed, estimate.unit, Date.now() - started, ok);
              }
            }
          }
        };

        const segments: PcmAudio[] = [];
        for (const { requests } of plan) {
          const parts: PcmAudio[] = [];
          for (const { req, key } of requests) {
            let audio = readCachedSegment(cacheDir, key);
            if (audio) {
              reused++;
            } else {
              audio = await callVoice(req);
              writeCachedSegment(cacheDir, key, audio);
              synthesized++;
            }
            parts.push(trimSilence(audio));
            progress.done.push(key);
            ctx.heartbeat(progress);
          }
          const rate = parts[0]?.sampleRate ?? 24_000;
          segments.push({
            sampleRate: rate,
            pcm: Buffer.concat(parts.flatMap((p, i) => (i === 0 ? [p.pcm] : [silence(CHUNK_GAP_MS, rate), p.pcm]))),
          });
        }

        const { audio, timings } = joinSegments(segments, settings.audio.segmentGapMs);
        const chapters: EpisodeChapter[] = script.segments.map((segment, i) => ({
          startSeconds: Math.round((timings[i]?.startSeconds ?? 0) * 1000) / 1000,
          title: segment.title,
          ...(segment.storyId === undefined ? {} : { storyId: segment.storyId }),
        }));
        const dir = workDir(ref);
        const audioPath = join(dir, 'episode.mp3');
        await renderMp3({
          ffmpeg,
          audio,
          chapters,
          tags: { title: script.title, artist: show.feedTitle, album: show.feedTitle, date: editionDate },
          outputPath: audioPath,
          loudness: settings.audio,
          bitrateKbps: settings.audio.bitrateKbps,
          signal,
        });
        const mp3 = readFileSync(audioPath);
        const manifest: EpisodeManifest = {
          scriptVersion: ref.scriptVersion,
          audioPath,
          bytes: mp3.length,
          sha256: createHash('sha256').update(mp3).digest('hex'),
          durationSeconds: Math.round(pcmSeconds(audio) * 10) / 10,
          chapters,
          transcript: estimatedTranscript(script, timings),
          adapter: voice.id,
          model: voice.model,
          costUsd: db
            .select()
            .from(schema.ttsCalls)
            .where(and(eq(schema.ttsCalls.date, editionDate), eq(schema.ttsCalls.language, language)))
            .all()
            .reduce((sum, c) => sum + c.costUsd, 0),
        };
        writeFileSync(join(dir, 'manifest.json.tmp'), `${JSON.stringify(manifest, null, 2)}\n`);
        renameSync(join(dir, 'manifest.json.tmp'), join(dir, 'manifest.json'));
        pruneCache(cacheDir, settings.synthesis.cacheDays, deps.now());
        return { durationSeconds: manifest.durationSeconds, bytes: manifest.bytes, synthesized, reused };
      } catch (err) {
        if (err instanceof TtsAuthError) throw nonRetryable('TtsAuthFailed', err.message);
        if (err instanceof TtsBudgetError) throw nonRetryable('TtsBudgetExceeded', err.message);
        if (err instanceof FfmpegNotFoundError) throw nonRetryable('FfmpegNotFound', err.message);
        if (err instanceof TtsRequestError) throw nonRetryable('TtsRequestRejected', err.message);
        if (err instanceof TtsQuotaError) {
          // Wait and try the same voice again later: never a paid tier or a
          // lesser voice by itself.
          throw ApplicationFailure.create({
            type: 'TtsQuota',
            message: err.message,
            nextRetryDelay: quotaRetryDelayMs(ctx.info.attempt, err.retryAfterMs),
          });
        }
        throw err;
      } finally {
        clearInterval(beat);
      }
    },

    /**
     * Publishes the finished episode: the MP3 under a key that changes with its
     * bytes, its JSON, the cover, the language's feed, and last the row that
     * makes pages show it.
     */
    async exportEpisode(ref: ScriptRef): Promise<{ audioKey: string; keys: string[]; pageDate: string }> {
      requireEpisodeAllowed(ref);
      const { editionDate, language } = ref;
      const row = scriptRow(ref);
      if (row?.verdict !== 'passed') {
        throw nonRetryable('ScriptNotApproved', `The script for ${editionDate} ${language} has not passed its check`);
      }
      const dir = workDir(ref);
      const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as EpisodeManifest;
      const mp3 = readFileSync(manifest.audioPath);
      if (
        manifest.scriptVersion !== ref.scriptVersion ||
        createHash('sha256').update(mp3).digest('hex') !== manifest.sha256
      ) {
        throw new Error(`The audio on disk for ${editionDate} ${language} does not match its manifest`);
      }
      const script = EpisodeScript.parse(row.script);
      const settings = config();
      const show = settings.languages[language];
      const audioKey = `audio/${ref.fromDate ? 'week-' : ''}${editionDate}-${language}-${manifest.sha256.slice(0, 16)}.mp3`;

      const ready = db
        .select()
        .from(schema.episodes)
        .where(and(eq(schema.episodes.language, language), eq(schema.episodes.status, 'ready')))
        .all();
      const held = ready.find((e) => e.date === editionDate)?.meta;
      const meta: EpisodeMeta = {
        schemaVersion: 1,
        date: editionDate,
        ...(ref.fromDate ? { fromDate: ref.fromDate } : {}),
        language,
        title: script.title,
        description: script.description,
        hosts: show.hosts.map((h) => h.name),
        audioKey,
        bytes: mp3.length,
        durationSeconds: manifest.durationSeconds,
        // Unchanged audio keeps its publication time, so podcast apps see no change.
        publishedAt: held?.audioKey === audioKey ? held.publishedAt : publicationTime(editionDate),
        chapters: manifest.chapters,
        transcript: manifest.transcript,
        transcriptTiming: 'estimated',
      };

      const feedEpisode = (m: EpisodeMeta, transcriptStories: number[]): FeedEpisode => {
        const dates = m.fromDate ? publishedEditionDates(db, m.fromDate, m.date) : [m.date];
        const stories = new Map(
          dates.flatMap((date) => getEditionStories(db, date)).map((s) => [s.storyId, s] as const),
        );
        return {
          meta: m,
          stories: transcriptStories.flatMap((id) => {
            const s = stories.get(id);
            if (!s) return [];
            return [{ headline: m.language === 'zh' ? s.headlineZh : s.headlineEn, sources: s.sources }];
          }),
        };
      };
      const discussed = (m: EpisodeMeta) => [
        ...new Set(m.transcript.flatMap((line) => (line.storyId === undefined ? [] : [line.storyId]))),
      ];
      const published = [...ready.flatMap((e) => (e.meta && e.date !== editionDate ? [e.meta] : [])), meta];
      const feed = buildPodcastFeed(
        language,
        show,
        published.map((m) => feedEpisode(m, discussed(m))),
      );

      const upload = deps.exportUploader ?? defaultUploader();
      const objects: { key: string; body: string | Uint8Array; contentType: string }[] = [
        { key: audioKey, body: mp3, contentType: 'audio/mpeg' },
        { key: COVER_KEY, body: readFileSync(join(PODCAST_CONTENT_DIR, 'cover.png')), contentType: 'image/png' },
        {
          key: episodeJsonKey(editionDate, language),
          body: `${JSON.stringify(meta, null, 2)}\n`,
          contentType: 'application/json',
        },
        // After everything it points to.
        { key: podcastFeedKey(language), body: feed, contentType: 'application/rss+xml; charset=utf-8' },
      ];
      for (const object of objects) {
        await upload.put(object);
        Context.current().heartbeat({ uploaded: object.key });
      }
      const values = {
        status: 'ready' as const,
        reason: '',
        meta,
        adapter: manifest.adapter,
        model: manifest.model,
        costUsd: manifest.costUsd,
        updatedAt: deps.now().toISOString(),
      };
      db.insert(schema.episodes)
        .values({ date: editionDate, language, ...values })
        .onConflictDoUpdate({ target: [schema.episodes.date, schema.episodes.language], set: values })
        .run();
      // For a weekly episode whose week ends on a weekend day with no edition
      // of its own, re-export the week's latest published edition with a story
      // (e.g. Friday) so the reading app and home page pick up the Listen card;
      // getReadyEpisodes attaches the episode to that same page.
      const pageDate = ref.fromDate ? (weeklyEpisodePage(db, ref.fromDate, editionDate) ?? editionDate) : editionDate;
      return { audioKey, keys: objects.map((o) => o.key), pageDate };
    },

    /** Records why a day has no episode. A ready episode is never replaced by a failure. */
    async markEpisodeFailed({ editionDate, language, reason }: EpisodeRef & { reason: string }): Promise<void> {
      const values = { status: 'failed' as const, reason: reason.slice(0, 2000), updatedAt: deps.now().toISOString() };
      db.insert(schema.episodes)
        .values({ date: editionDate, language, ...values })
        .onConflictDoUpdate({
          target: [schema.episodes.date, schema.episodes.language],
          set: values,
          setWhere: eq(schema.episodes.status, 'failed'),
        })
        .run();
    },
  };
}
