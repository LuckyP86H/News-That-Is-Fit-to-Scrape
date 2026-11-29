// Shared contracts for published editions, static assets, and podcast episodes.
// Pure types and constants only — imported by @newsroom/core, apps/worker, and apps/site.

export type PodcastLanguage = 'en' | 'zh';

export type PodcastTurnKind =
  | 'cold-open'
  | 'news'
  | 'explain'
  | 'observe'
  | 'react'
  | 'transition'
  | 'vocab'
  | 'reflect'
  | 'outro';

export type ClosingStrategy = 'thread-synthesis' | 'sharp-question' | 'arc-zoom-out' | 'builder-takeaway';

export interface PublishedEpisodeChapter {
  index: number;
  title: string;
  startSec: number;
  /** 1-based story index in the edition when this chapter covers a deep story. */
  storyIndex?: number;
  storyId?: number;
}

export interface PublishedTranscriptTurn {
  speaker: string;
  kind: PodcastTurnKind;
  /** Clean reader-facing transcript with TTS-only pause/stage tags removed. */
  text: string;
  chapterIndex: number;
  startSec: number;
}

export interface PublishedEpisodeMeta {
  editionDate: string;
  language: PodcastLanguage;
  status: 'ready' | 'generating' | 'unavailable';
  hosts: [string, string];
  /** R2 key such as 'audio/2026-11-27-en-v1.mp3' (served behind Access at '/audio/...'). */
  audioKey?: string;
  durationSec?: number;
  bytes?: number;
  deepStoryCount?: number;
  closingStrategy?: ClosingStrategy;
  chapters: PublishedEpisodeChapter[];
  transcript: PublishedTranscriptTurn[];
}

export interface PublishedAsset {
  key: string;
  body: string;
  contentType: string;
}

/**
 * Placeholder token written into RSS/podcast feed URLs stored in R2.
 * The site Worker replaces every occurrence with the caller's validated
 * listener token when serving `/pub/<token>/feeds/*.xml`, enabling
 * zero-reupload per-listener token rotation and revocation.
 */
export const PODCAST_TOKEN_PLACEHOLDER = '__PODCAST_TOKEN__';
