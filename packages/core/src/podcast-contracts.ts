// Phase 3 (Steps 14–15, revised): shared contracts for the two-host podcast.
// Pure and deterministic like the rest of @newsroom/core: workflow code, the
// console and activities all import these shapes, so no Node APIs and no I/O.
import { defineQuery } from '@temporalio/workflow';
import type { ClosingStrategy, PodcastLanguage, PodcastTurnKind } from './publish-types.ts';

/**
 * Version of the show bible + script prompts. Part of the segment cache key
 * and stored with every script row, so a bible change never reuses audio
 * synthesized from an older script style.
 */
export const PODCAST_SCRIPT_VERSION = 'show-v1';

export const PODCAST_LANGUAGES: readonly PodcastLanguage[] = ['en', 'zh'];

/** Task queue for synthesis: one TTS job at a time (provider rate limits, local ffmpeg CPU). */
export const AUDIO_TASK_QUEUE = 'audio';

/** One spoken turn. `text` may contain provider-neutral markup: `[pause]`, `[short pause]`, `|mhm|`-style backchannels. */
export interface EpisodeTurn {
  /** Must be one of `EpisodeScript.hosts`. */
  speaker: string;
  kind: PodcastTurnKind;
  text: string;
  /** Story this turn talks about; required for `news`, `explain` and `observe` turns inside a story segment. */
  storyId?: number;
  /** Delivery direction for expressive providers, e.g. 'amused', 'curious', 'wry'. Never spoken. */
  style?: string;
}

/**
 * One synthesis unit and one chapter: the cold open, each deep story, the
 * in-brief run, the word of the day, the closing. Synthesizing per segment is
 * what makes resume-after-crash cheap (finished segments are cached by hash).
 */
export interface EpisodeSegment {
  /** Stable within a script: 'cold-open' | 'story-<storyId>' | 'brief' | 'vocab' | 'closing'. */
  id: string;
  /** Reader-facing chapter title in the show language. */
  title: string;
  storyId?: number;
  turns: EpisodeTurn[];
}

export interface EpisodeScript {
  editionDate: string;
  language: PodcastLanguage;
  scriptVersion: string;
  hosts: [string, string];
  closingStrategy: ClosingStrategy;
  wordOfTheDay?: { term: string; storyId: number };
  segments: EpisodeSegment[];
}

/** One stored story as the script writer and checker see it (facts allowed in `news` turns come only from here). */
export interface ScriptStorySource {
  storyId: number;
  /** 1-based position in the published edition. */
  index: number;
  category: string;
  significance: 'lead' | 'notable' | 'brief';
  headlineEn: string;
  summaryEn: string;
  headlineZh: string;
  summaryZh: string;
  whyItMattersEn: string;
  whyItMattersZh: string;
  sources: { name: string; url: string }[];
  /** Article excerpts (title + excerpt text) backing the summary; the checker's ground truth. */
  excerpts: string[];
  /** Vocabulary cards that PASSED the P1 per-card check only. */
  vocabulary: { term: string; definitionEn: string; glossZh: string }[];
}

/** A previous episode the show may call back to — only ever from the database, never invented. */
export interface RecentEpisodeRef {
  editionDate: string;
  language: PodcastLanguage;
  /** Headlines (show language) of the deep stories covered that day. */
  topics: string[];
}

export interface ScriptInput {
  editionDate: string;
  language: PodcastLanguage;
  storyCount: number;
  stories: ScriptStorySource[];
  recentEpisodes: RecentEpisodeRef[];
  /** Config: number of deep stories (default 3) and target minutes (default 10). */
  deepStories: number;
  targetMinutes: number;
}

export interface ScriptProblem {
  /** e.g. 'unknown-number' | 'source-material' | 'banned-phrase' | 'turn-too-long' | 'too-short' | 'too-long' | 'unknown-speaker' | 'unfaithful' | 'missing-closing' ... */
  code: string;
  message: string;
  segmentId?: string;
  turnIndex?: number;
}

export interface EpisodeWorkflowInput {
  editionDate: string;
  language: PodcastLanguage;
  /** Console "Regenerate": write a new script version even if a checked one exists. */
  force?: boolean;
}

export type EpisodeStage = 'writing' | 'checking' | 'rewriting' | 'synthesizing' | 'exporting' | 'ready' | 'failed';

export type EpisodeFailure = 'script-check-failed' | 'budget-exceeded' | 'synthesis-failed' | 'export-failed';

export interface EpisodeProgress {
  editionDate: string;
  language: PodcastLanguage;
  stage: EpisodeStage;
  scriptVersion?: number;
  segmentsDone: number;
  segmentsTotal: number;
  problems?: ScriptProblem[];
  failure?: EpisodeFailure;
}

export interface EpisodeResult {
  editionDate: string;
  language: PodcastLanguage;
  status: 'ready' | 'failed';
  scriptVersion?: number;
  audioKey?: string;
  durationSec?: number;
  bytes?: number;
  costUsd?: number;
  failure?: EpisodeFailure;
  problems?: ScriptProblem[];
}

/** One child started by the daily edition for a podcast language. */
export interface PodcastEpisodeStart {
  language: PodcastLanguage;
  workflowId: string;
  /** false when a run with this ID was already running/completed (treated as done, never an error). */
  started: boolean;
}

/** Deterministic child workflow ID: one episode per edition date and language. */
export function episodeWorkflowId(editionDate: string, language: PodcastLanguage): string {
  return `episode-${editionDate}-${language}`;
}

/** Validates a podcastLanguages list (unknown or duplicate languages are refused). */
export function validatePodcastLanguages(languages: readonly string[] | undefined): void {
  if (languages === undefined) return;
  if (!Array.isArray(languages)) throw new Error('podcastLanguages must be an array');
  const seen = new Set<string>();
  for (const lang of languages) {
    if (!(PODCAST_LANGUAGES as readonly string[]).includes(lang)) {
      throw new Error(`Invalid podcast language "${lang}" (expected 'en' or 'zh')`);
    }
    if (seen.has(lang)) throw new Error(`Duplicate podcast language "${lang}"`);
    seen.add(lang);
  }
}

export const episodeProgressQuery = defineQuery<EpisodeProgress>('episodeProgress');
