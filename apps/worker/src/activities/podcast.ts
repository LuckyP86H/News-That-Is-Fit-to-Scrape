// The episode activities (design Section 5): write the script, check it,
// synthesize it, export it. Script rows live in `episode_scripts`, the finished
// or failed episode in `episodes`, every speech request in `tts_calls`. Each
// activity is safe to retry, and only a published edition ever gets audio.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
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
  type ScriptSegment,
  type TranscriptLine,
} from '@newsroom/core';
import { getEditionStories, schema } from '@newsroom/core/db';
import { ApplicationFailure, Context } from '@temporalio/activity';
import { and, eq } from 'drizzle-orm';
import { decodeToPcm, joinSegments, renderMp3, trimSilence } from '../podcast/audio.ts';
import { assertWithinBudget, costUsd, TtsBudgetError } from '../podcast/budget.ts';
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
import { checkScript, planEpisode, scriptVersionFor, showContext, writeScript } from '../podcast/script.ts';
import {
  type DialogueAudio,
  type DialogueRequest,
  type DialogueVoice,
  TtsAuthError,
  TtsQuotaError,
  TtsRequestError,
} from '../voice/port.ts';
import { createVoice } from '../voice/registry.ts';
import { type PcmAudio, pcmSeconds, silence } from '../voice/wav.ts';
import type { ActivityDeps } from './deps.ts';
import { defaultUploader } from './publish.ts';

export interface EpisodeRef {
  editionDate: string;
  language: PodcastLanguage;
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

/** Progress carried in heartbeats: the cache keys of the finished segments. */
export interface SynthesisProgress {
  done: string[];
  total: number;
}

const HEARTBEAT_EVERY_MS = 10_000;
/** Rate limits shorter than this are waited out inside the attempt. */
const INLINE_WAIT_MAX_MS = 90_000;
const INLINE_WAITS_PER_SEGMENT = 3;
/** Audio outside this share of the expected length is truncated or looping. */
const LENGTH_BOUNDS = { min: 0.45, max: 2.5 };
const CHUNK_GAP_MS = 300;

const nonRetryable = (type: string, message: string) => ApplicationFailure.nonRetryable(message, type);

/** How long to wait before the next attempt after a quota refusal. Long, and longer each time. */
export function quotaRetryDelayMs(attempt: number, retryAfterMs: number | undefined): number {
  const minute = 60_000;
  return Math.min(60 * minute, Math.max(retryAfterMs ?? 0, 5 * minute * 2 ** (attempt - 1)));
}

/** Splits a segment into requests that fit the voice's limits, keeping whole turns. */
export function chunkTurns<T extends { text: string }>(
  turns: readonly T[],
  limits: { maxTurns: number; maxChars: number },
): T[][] {
  const chunks: T[][] = [];
  let current: T[] = [];
  let chars = 0;
  for (const turn of turns) {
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
  const workDir = (date: string, language: PodcastLanguage) => join(deps.dataDir, 'podcast', `${date}-${language}`);

  /** The same lock the web export has: nothing is made from an unpublished edition. */
  const requirePublished = ({ editionDate, language }: EpisodeRef): void => {
    try {
      parseEditionDate(editionDate);
    } catch {
      throw nonRetryable('InvalidEditionDate', `Edition date ${editionDate} is not a YYYY-MM-DD date`);
    }
    if (!PODCAST_LANGUAGES.includes(language)) {
      throw nonRetryable('InvalidPodcastLanguage', `Unknown podcast language ${language}`);
    }
    const edition = db.select().from(schema.editions).where(eq(schema.editions.date, editionDate)).get();
    if (edition?.status !== 'published') {
      throw nonRetryable(
        'EditionNotPublished',
        `Edition ${editionDate} is not published (status: ${edition?.status ?? 'no edition row'}); no episode is made`,
      );
    }
  };

  const scriptKey = ({ editionDate, language, scriptVersion }: ScriptRef) =>
    and(
      eq(schema.episodeScripts.date, editionDate),
      eq(schema.episodeScripts.language, language),
      eq(schema.episodeScripts.scriptVersion, scriptVersion),
    );
  const scriptRow = (ref: ScriptRef) => db.select().from(schema.episodeScripts).where(scriptKey(ref)).get();

  const readPlan = (ref: EpisodeRef): EpisodePlan | undefined => {
    try {
      const path = join(workDir(ref.editionDate, ref.language), 'plan.json');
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
      editionDate,
      language,
      feedback,
      fresh,
    }: EpisodeRef & { feedback?: string; fresh?: boolean }): Promise<{ scriptVersion: string; reused: boolean }> {
      requirePublished({ editionDate, language });
      const settings = config();
      const context = showContext(db, settings, editionDate, language);
      if (context.shape.deepStories + context.shape.briefStories === 0) {
        throw nonRetryable('NoEpisodeMaterial', `Edition ${editionDate} has no story with enough content to discuss`);
      }
      const scriptVersion = scriptVersionFor(loadShowBible(language).version);
      const ref = { editionDate, language, scriptVersion };
      const held = scriptRow(ref);
      if (held && !feedback && !fresh && held.verdict !== 'failed') return { scriptVersion, reused: true };

      let plan = feedback ? readPlan(ref) : undefined;
      if (!plan) {
        plan = (await planEpisode(deps, settings, context)).plan;
        const dir = workDir(editionDate, language);
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, 'plan.json'), `${JSON.stringify(plan, null, 2)}\n`);
      }
      const revision = feedback && held ? { script: held.script, problems: feedback } : undefined;
      const { script, modelName } = await writeScript(deps, settings, context, plan, revision);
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
      requirePublished(ref);
      const row = scriptRow(ref);
      if (!row) throw nonRetryable('ScriptNotFound', `No script for ${ref.editionDate} ${ref.language}`);
      if (row.verdict === 'passed') return { ok: true, problems: [] };
      const settings = config();
      const context = showContext(db, settings, ref.editionDate, ref.language);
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
      requirePublished(ref);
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

        const callVoice = async (req: DialogueRequest): Promise<DialogueAudio> => {
          const estimate = voice.estimateUsage(req);
          for (let waits = 0; ; waits++) {
            signal.throwIfAborted();
            assertWithinBudget(db, settings, voice.model, estimate, deps.now());
            const pause = lastCallAt + settings.synthesis.minSecondsBetweenRequests * 1000 - Date.now();
            if (pause > 0) await sleep(pause, undefined, { signal });
            const started = Date.now();
            lastCallAt = started;
            let audio: DialogueAudio | undefined;
            let ok = false;
            try {
              audio = await voice.synthesize(req);
              const expected = req.turns.reduce((sum, t) => sum + estimatedSeconds(t.text, language), 0);
              const actual = pcmSeconds(audio);
              if (actual < expected * LENGTH_BOUNDS.min || actual > expected * LENGTH_BOUNDS.max + 5) {
                throw new Error(
                  `Unusable audio: ${actual.toFixed(1)} s for a segment expected to take about ${expected.toFixed(1)} s`,
                );
              }
              ok = true;
              return audio;
            } catch (err) {
              if (
                err instanceof TtsQuotaError &&
                err.retryAfterMs !== undefined &&
                err.retryAfterMs <= INLINE_WAIT_MAX_MS &&
                waits < INLINE_WAITS_PER_SEGMENT
              ) {
                ctx.log.warn('Speech rate limit; waiting', { retryAfterMs: err.retryAfterMs });
                await sleep(err.retryAfterMs + 1000, undefined, { signal });
                continue;
              }
              throw err;
            } finally {
              // One row per request that reached the provider. A refused request
              // bills nothing; audio that arrived is billed even if unusable.
              const usage = audio?.usage ?? { unit: estimate.unit, amount: 0 };
              db.insert(schema.ttsCalls)
                .values({
                  date: editionDate,
                  language,
                  provider: voice.provider,
                  model: voice.model,
                  unit: usage.unit,
                  amount: usage.amount,
                  costUsd: audio ? costUsd(settings, voice.model, usage) : 0,
                  ms: Date.now() - started,
                  ok,
                  createdAt: deps.now().toISOString(),
                })
                .run();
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
        const dir = workDir(editionDate, language);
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
    async exportEpisode(ref: ScriptRef): Promise<{ audioKey: string; keys: string[] }> {
      requirePublished(ref);
      const { editionDate, language } = ref;
      const row = scriptRow(ref);
      if (row?.verdict !== 'passed') {
        throw nonRetryable('ScriptNotApproved', `The script for ${editionDate} ${language} has not passed its check`);
      }
      const dir = workDir(editionDate, language);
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
      const audioKey = `audio/${editionDate}-${language}-${manifest.sha256.slice(0, 8)}.mp3`;

      const ready = db
        .select()
        .from(schema.episodes)
        .where(and(eq(schema.episodes.language, language), eq(schema.episodes.status, 'ready')))
        .all();
      const held = ready.find((e) => e.date === editionDate)?.meta;
      const meta: EpisodeMeta = {
        schemaVersion: 1,
        date: editionDate,
        language,
        title: script.title,
        description: script.description,
        hosts: show.hosts.map((h) => h.name),
        audioKey,
        bytes: mp3.length,
        durationSeconds: manifest.durationSeconds,
        // Unchanged audio keeps its publication time, so podcast apps see no change.
        publishedAt: held?.audioKey === audioKey ? held.publishedAt : deps.now().toISOString(),
        chapters: manifest.chapters,
        transcript: manifest.transcript,
        transcriptTiming: 'estimated',
      };

      const feedEpisode = (m: EpisodeMeta, transcriptStories: number[]): FeedEpisode => {
        const stories = new Map(getEditionStories(db, m.date).map((s) => [s.storyId, s] as const));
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
      return { audioKey, keys: objects.map((o) => o.key) };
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
