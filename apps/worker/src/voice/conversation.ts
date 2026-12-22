// What makes lines synthesized one at a time sound like one conversation
// instead of two people taking turns reading (research note, 2026-12-21:
// per-utterance synthesis loses cross-turn cues, so the mixer has to put back
// what it can). Pure functions over mono 16-bit PCM:
// - every line trimmed to its speech, so the gaps are the ones chosen here;
// - gaps that follow what a turn does, with a little deterministic variation;
// - both voices brought to the same level before the episode's loudness pass;
// - the listener's |backchannel| spoken in the listener's own voice, quietly,
//   at a pause in the speaker's line;
// - a very low room tone instead of digital silence between lines.
import type { PodcastLanguage as Language } from '@newsroom/core';
import type { DialogueTurn } from './port.ts';
import type { PcmAudio } from './wav.ts';

const samplesOf = (pcm: Uint8Array) => Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);

/** A small stable number from a text, so the same script always gets the same pacing. */
export function seedOf(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

const isQuestion = (text: string) => /[?？]\s*(?:\|[^|]*\|\s*)?$/.test(text.replace(/<[^<>]*>/g, '').trim());

/**
 * Silence before a turn, by what it does. A reaction comes in quickly, an
 * answer follows a question promptly, a host continuing their own thought
 * takes a breath, and a move to a new story or to the closing waits longer.
 * Every gap varies by up to ±50 ms so the rhythm never ticks like a metronome.
 */
export function conversationGapMs(previous: DialogueTurn, next: DialogueTurn): number {
  let base: number;
  if (next.speaker === previous.speaker) base = 320;
  else if (next.kind === 'react') base = 110;
  else if (next.kind === 'transition') base = 600;
  else if (next.kind === 'reflect' || next.kind === 'signoff') base = 450;
  else if (isQuestion(previous.text)) base = 170;
  else base = 250;
  const jitter = (seedOf(`${previous.text}|${next.text}`) % 101) - 50;
  return Math.max(60, base + jitter);
}

/** Root-mean-square level of the speech in a line, 0..1 of full scale. */
export function rmsLevel({ pcm }: PcmAudio): number {
  const view = samplesOf(pcm);
  const n = view.length / 2;
  if (n === 0) return 0;
  let sum = 0;
  let counted = 0;
  for (let i = 0; i < n; i++) {
    const v = view.readInt16LE(i * 2) / 32768;
    // Only samples that carry speech: pauses would pull a sparse line's level down.
    if (Math.abs(v) > 0.01) {
      sum += v * v;
      counted++;
    }
  }
  return counted === 0 ? 0 : Math.sqrt(sum / counted);
}

/** About -20 dBFS: a level both voices are brought to before the episode is loudness-normalized. */
export const LINE_LEVEL = 0.1;

/**
 * The line at `target` level, the gain capped at ±6 dB and kept below
 * clipping. The episode-wide loudness pass cannot fix one voice sitting a few
 * decibels under the other; this does, line by line.
 */
export function levelLine(audio: PcmAudio, target = LINE_LEVEL, maxDb = 6): PcmAudio {
  const level = rmsLevel(audio);
  if (level === 0) return audio;
  const view = samplesOf(audio.pcm);
  let peak = 0;
  for (let i = 0; i < view.length / 2; i++) peak = Math.max(peak, Math.abs(view.readInt16LE(i * 2)));
  const limit = 10 ** (maxDb / 20);
  let gain = Math.min(limit, Math.max(1 / limit, target / level));
  if (peak > 0) gain = Math.min(gain, 32000 / peak);
  if (Math.abs(gain - 1) < 0.02) return audio;
  const out = Buffer.alloc(view.length);
  for (let i = 0; i < view.length / 2; i++) {
    out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(view.readInt16LE(i * 2) * gain))), i * 2);
  }
  return { pcm: out, sampleRate: audio.sampleRate };
}

/** A very low, steady noise floor (about -66 dBFS) for the gaps, the same for the same seed. */
export function roomTone(milliseconds: number, sampleRate: number, seed: number): Buffer {
  const n = Math.max(0, Math.round((milliseconds / 1000) * sampleRate));
  const out = Buffer.alloc(n * 2);
  let state = seed || 1;
  for (let i = 0; i < n; i++) {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    out.writeInt16LE(Math.round(((state >>> 16) / 65536 - 0.5) * 32), i * 2);
  }
  return out;
}

/** The sample nearest `at` (within ±300 ms) where the speaker is quietest: a pause to speak into. */
export function quietestNear({ pcm, sampleRate }: PcmAudio, at: number): number {
  const view = samplesOf(pcm);
  const n = view.length / 2;
  const frame = Math.round(sampleRate * 0.02);
  const reach = Math.round(sampleRate * 0.3);
  let best = Math.min(Math.max(0, at), Math.max(0, n - 1));
  let bestEnergy = Number.POSITIVE_INFINITY;
  for (let start = Math.max(0, at - reach); start + frame <= Math.min(n, at + reach); start += frame / 2) {
    let energy = 0;
    for (let i = start; i < start + frame; i++) energy += Math.abs(view.readInt16LE(i * 2));
    // Prefer the pause nearest the written position when two are equally quiet.
    const distance = Math.abs(start - at) / reach;
    const score = energy * (1 + 0.25 * distance);
    if (score < bestEnergy) {
      bestEnergy = score;
      best = start;
    }
  }
  return best;
}

/** `clip` mixed into `base` from sample `at`, at `gain`; the base keeps its length. */
export function overlay(base: PcmAudio, clip: PcmAudio, at: number, gain: number): PcmAudio {
  const b = samplesOf(base.pcm);
  const c = samplesOf(clip.pcm);
  const out = Buffer.from(b);
  const n = b.length / 2;
  for (let i = 0; i < c.length / 2 && at + i < n; i++) {
    if (at + i < 0) continue;
    const mixed = out.readInt16LE((at + i) * 2) + c.readInt16LE(i * 2) * gain;
    out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(mixed))), (at + i) * 2);
  }
  return { pcm: out, sampleRate: base.sampleRate };
}

/**
 * Where a backchannel clip starts in the speaker's line: the quietest moment
 * near its written place, pulled back when that place is so near the end that
 * the clip would run past it and be cut off mid-sound (`overlay` keeps the
 * base's length). A reaction written at the very end ("... |mm|") is heard
 * whole, over the line's last words, instead of losing most of itself.
 */
export function backchannelAt(line: PcmAudio, clip: PcmAudio, at: number): number {
  const samples = line.pcm.length / 2;
  const wanted = quietestNear(line, Math.round(at * samples));
  return Math.max(0, Math.min(wanted, samples - clip.pcm.length / 2));
}

/** How loud a backchannel sits under the speaker: about 7 dB down. */
export const BACKCHANNEL_GAIN = 0.45;

export interface Backchannel {
  /** What the listener says, as the voice should read it. */
  say: string;
  /** Where in the speaker's line, as a share of its spoken text (0..1). */
  at: number;
}

/**
 * The |backchannels| of a turn, each with where it falls in the spoken line
 * and the words to synthesize. A bare sound becomes a sentence the voice reads
 * as a reaction ("mm" is "Mm-hmm.", "嗯" is "嗯。"), with the show's own words
 * kept otherwise.
 */
export function backchannelsOf(text: string, language: Language): Backchannel[] {
  const spoken = (s: string) => s.replace(/<[^<>]*>/g, '').replace(/\s+/g, ' ');
  const total = spoken(text.replace(/\|[^|]*\|/g, ' ')).trim().length;
  if (total === 0) return [];
  const out: Backchannel[] = [];
  for (const match of text.matchAll(/\|([^|]+)\|/g)) {
    const raw = (match[1] ?? '').trim();
    if (!raw) continue;
    const before = spoken(text.slice(0, match.index).replace(/\|[^|]*\|/g, ' ')).trimStart().length;
    out.push({ say: speakableBackchannel(raw, language), at: Math.min(1, before / total) });
  }
  return out;
}

export function speakableBackchannel(raw: string, language: Language): string {
  const word = raw.replace(/[.!?。！？，,]+$/u, '').trim();
  if (language === 'zh') return /[？?]$/.test(raw) ? `${word}？` : `${word}。`;
  if (/^(?:m+|mm+h?m+|mhm|hm+)$/i.test(word)) return 'Mm-hmm.';
  const sentence = word.charAt(0).toUpperCase() + word.slice(1);
  return /[?]$/.test(raw) ? `${sentence}?` : `${sentence}.`;
}
