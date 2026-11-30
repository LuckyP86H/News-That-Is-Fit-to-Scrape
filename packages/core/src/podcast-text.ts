// Spoken-length estimates, voice markup and transcript timing. Pure.
import { type EpisodeScript, type PodcastLanguage, spokenTextForDisplay, type TranscriptLine } from './episode.ts';

/** The inline tags a script may use; they are written in English in both languages. */
export const VOICE_TAGS = ['<short pause>', '<long pause>', '<laugh>', '<chuckle>', '<sigh>'] as const;

/** The |backchannels| written inside a turn's text. */
export function backchannelsIn(text: string): string[] {
  return [...text.matchAll(/\|([^|]*)\|/g)].map((m) => (m[1] ?? '').trim());
}

/** Everything that is spoken: tags removed, backchannels kept (the other host says them). */
export function spokenWords(text: string): string {
  return text
    .replace(/<[^<>]{1,40}>/g, ' ')
    .replaceAll('|', ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Speaking rates of an unhurried two-person conversation, in `speechUnits` per minute. */
export const UNITS_PER_MINUTE: Record<PodcastLanguage, number> = { en: 165, zh: 260 };

/**
 * A language-neutral size of spoken text: words in English; Chinese
 * characters in Mandarin, where a Latin word or number counts as about two.
 */
export function speechUnits(text: string, language: PodcastLanguage): number {
  const spoken = spokenWords(text);
  const latin = spoken.match(/[A-Za-z0-9]+(?:[.'’-][A-Za-z0-9]+)*/g)?.length ?? 0;
  if (language === 'en') return latin;
  const han = spoken.match(/\p{Script=Han}/gu)?.length ?? 0;
  return han + latin * 2;
}

export function estimatedSeconds(text: string, language: PodcastLanguage): number {
  return (speechUnits(text, language) / UNITS_PER_MINUTE[language]) * 60;
}

export function scriptMinutes(script: EpisodeScript): number {
  const text = script.segments.flatMap((s) => s.turns.map((t) => t.text)).join(' ');
  return estimatedSeconds(text, script.language) / 60;
}

/** Where one segment starts in the finished audio, and how long its speech lasts. */
export interface SegmentTiming {
  startSeconds: number;
  durationSeconds: number;
}

/**
 * The transcript with an estimated start per line: each segment starts where its
 * audio really starts, and its turns share its duration by text length.
 */
export function estimatedTranscript(script: EpisodeScript, timings: readonly SegmentTiming[]): TranscriptLine[] {
  const lines: TranscriptLine[] = [];
  script.segments.forEach((segment, i) => {
    const timing = timings[i];
    if (!timing) return;
    const units = segment.turns.map((t) => Math.max(speechUnits(t.text, script.language), 1));
    const total = units.reduce((a, b) => a + b, 0);
    let before = 0;
    segment.turns.forEach((turn, j) => {
      const storyId = turn.storyId ?? segment.storyId;
      const text = spokenTextForDisplay(turn.text);
      const startSeconds = Math.round((timing.startSeconds + (timing.durationSeconds * before) / total) * 10) / 10;
      before += units[j] as number;
      if (text === '') return;
      lines.push({
        startSeconds,
        speaker: turn.speaker,
        kind: turn.kind,
        text,
        ...(storyId === undefined ? {} : { storyId }),
      });
    });
  });
  return lines;
}
