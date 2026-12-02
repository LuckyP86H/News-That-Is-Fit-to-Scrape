// The podcast contracts shared by the writer, the synthesizer, the exporter and
// the reading page (design Sections 4 and 5). Pure: safe for workflow code.
import { z } from 'zod';

export const PODCAST_LANGUAGES = ['en', 'zh'] as const;
export type PodcastLanguage = (typeof PODCAST_LANGUAGES)[number];

/**
 * What a turn does, which decides what it may say (design Section 4.4):
 * `news` states stored facts; `explain` gives general background without new
 * claims about the event; `observe` is a framed opinion; `react` and
 * `transition` carry no facts; `reflect` closes the show.
 */
export const TURN_KINDS = [
  'greeting',
  'news',
  'explain',
  'observe',
  'react',
  'transition',
  'word',
  'reflect',
  'signoff',
] as const;
export type TurnKind = (typeof TURN_KINDS)[number];

export const SEGMENT_KINDS = ['open', 'story', 'brief', 'word', 'close'] as const;
export type SegmentKind = (typeof SEGMENT_KINDS)[number];

export const ScriptTurn = z.object({
  speaker: z.string().min(1),
  kind: z.enum(TURN_KINDS),
  /** The words spoken, with the voice provider's inline markup (pauses, |backchannels|). */
  text: z.string().min(1),
  /** The story this turn is about, when it is about one. */
  storyId: z.number().int().optional(),
  /** A short delivery direction for the voice, e.g. "curious". */
  style: z.string().optional(),
});
export type ScriptTurn = z.infer<typeof ScriptTurn>;

/** A chapter of the show: synthesized in one request and listed as one chapter. */
export const ScriptSegment = z.object({
  kind: z.enum(SEGMENT_KINDS),
  /** Chapter title in the show's language. */
  title: z.string().min(1),
  storyId: z.number().int().optional(),
  turns: z.array(ScriptTurn).min(1),
});
export type ScriptSegment = z.infer<typeof ScriptSegment>;

export const EpisodeScript = z.object({
  language: z.enum(PODCAST_LANGUAGES),
  date: z.string(),
  title: z.string().min(1),
  /** One or two sentences for the feed and the page. */
  description: z.string().min(1),
  segments: z.array(ScriptSegment).min(1),
});
export type EpisodeScript = z.infer<typeof EpisodeScript>;

export interface EpisodeChapter {
  startSeconds: number;
  title: string;
  storyId?: number;
}

export interface TranscriptLine {
  /** Estimated from the chapter's real start and the turn's share of its text. */
  startSeconds: number;
  speaker: string;
  kind: TurnKind;
  /** The words as read on the page: voice markup removed. */
  text: string;
  storyId?: number;
}

/** Everything a page or a feed needs about one finished episode: `episodes/<date>-<lang>.json`. */
export interface EpisodeMeta {
  schemaVersion: 1;
  /** The edition's date, or the last day of a weekly episode's week. */
  date: string;
  /** The first day of a weekly episode's week; absent for a one-day episode. */
  fromDate?: string;
  language: PodcastLanguage;
  title: string;
  description: string;
  hosts: string[];
  /** R2 key of the MP3, e.g. `audio/2026-11-27-en-1a2b3c4d.mp3`. New audio gets a new key. */
  audioKey: string;
  bytes: number;
  durationSeconds: number;
  publishedAt: string;
  chapters: EpisodeChapter[];
  transcript: TranscriptLine[];
  /** How transcript line starts were found: apportioned inside each chapter by text length. */
  transcriptTiming?: 'estimated';
}

export const episodeJsonKey = (date: string, language: PodcastLanguage): string => `episodes/${date}-${language}.json`;
export const podcastFeedKey = (language: PodcastLanguage): string => `feeds/podcast-${language}.xml`;

/**
 * Feeds are stored with these placeholders; the site Worker replaces them with
 * the request's origin and the requesting listener's token as it serves a feed.
 */
export const FEED_ORIGIN_PLACEHOLDER = '__SITE_ORIGIN__';
export const FEED_TOKEN_PLACEHOLDER = '__LISTENER_TOKEN__';

/**
 * Makes untrusted text safe to put in a stored feed. The Worker fills in the
 * placeholders wherever they appear, so story text that spelled one out would
 * receive the listener's token, for example inside a link to another site. A
 * placeholder loses its underscores, repeating until none is left. Every feed
 * generator passes all text it did not write through this.
 */
export function withoutFeedPlaceholders(text: string): string {
  const placeholder = /__(SITE_ORIGIN|LISTENER_TOKEN)__/g;
  let safe = text;
  while (safe.search(placeholder) !== -1) safe = safe.replace(placeholder, '$1');
  return safe;
}

/** Removes voice markup from a turn's text: `<short pause>`, `<laugh>`, `|mhm|`. */
export function spokenTextForDisplay(text: string): string {
  return text
    .replace(/<[^<>]{1,40}>/g, ' ')
    .replace(/\|[^|]{0,60}\|/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.!?;:，。！？；：])/g, '$1')
    .trim();
}

/** What the daily workflow records about each requested episode. */
export interface EpisodeOutcome {
  language: PodcastLanguage;
  status: 'started' | 'start-failed';
}
