// How a voice sounds in numbers: its usual pitch and how far its melody moves.
// The English hosts were cast from two good solo voices and nobody compared
// them (2026-12-22): Mia at 245 Hz over 10.2 semitones, Leo at 104 Hz over 6, so
// every lively question met a low, flat answer. The audition now prints this,
// and `config/voice-profiles.json` keeps it for the cast check.
import { z } from 'zod';
import type { PcmAudio } from './wav.ts';

export const VoiceProfile = z.object({
  /** Median pitch of voiced speech. */
  hz: z.number().positive(),
  /** Semitones between the 10th and 90th percentile of pitch, averaged over lines. */
  melody: z.number().positive(),
  /**
   * Words (en) or characters (zh) a second of actual speech, pauses left out, over the audition's lines. Every
   * voice reads all of them: two hosts timed on their own lines came out 3% apart when one was over
   * 10% faster on the same words (2026-12-22).
   */
  pace: z.number().positive(),
});
export type VoiceProfile = z.infer<typeof VoiceProfile>;

/** Semitones between two pitches. */
export const semitones = (from: number, to: number): number => 12 * Math.log2(to / from);

const MIN_HZ = 65;
const MAX_HZ = 450;

const percentile = (sorted: number[], p: number): number =>
  sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] as number;

/** The pitch of each voiced 10 ms step, by normalised autocorrelation. */
export function pitchTrack(audio: PcmAudio): number[] {
  const all = new Int16Array(audio.pcm.buffer.slice(audio.pcm.byteOffset, audio.pcm.byteOffset + audio.pcm.length));
  // Speech pitch needs no more than 8 kHz: average neighbours down to about that.
  const step = Math.max(1, Math.round(audio.sampleRate / 8000));
  const rate = audio.sampleRate / step;
  const x = new Float64Array(Math.floor(all.length / step));
  for (let i = 0; i < x.length; i++) {
    let sum = 0;
    for (let k = 0; k < step; k++) sum += all[i * step + k] as number;
    x[i] = sum / step;
  }
  const minLag = Math.floor(rate / MAX_HZ);
  const maxLag = Math.ceil(rate / MIN_HZ);
  const window = Math.round(rate * 0.03);
  const hop = Math.round(rate * 0.01);
  const energyAt = (from: number) => {
    let e = 0;
    for (let i = from; i < from + window; i++) e += (x[i] as number) ** 2;
    return e;
  };
  let loudest = 0;
  for (let s = 0; s + window < x.length; s += hop) loudest = Math.max(loudest, energyAt(s));
  const track: number[] = [];
  for (let s = 0; s + window + maxLag + 1 < x.length; s += hop) {
    const e0 = energyAt(s);
    if (e0 < loudest * 1e-3) continue;
    const r: number[] = [];
    for (let lag = minLag - 1; lag <= maxLag + 1; lag++) {
      let dot = 0;
      for (let i = s; i < s + window; i++) dot += (x[i] as number) * (x[i + lag] as number);
      r.push(dot / Math.sqrt(e0 * energyAt(s + lag) + 1));
    }
    const best = Math.max(...r.slice(1, -1));
    if (best < 0.6) continue;
    // The first peak nearly as good as the best one: a later one is a multiple of the period.
    for (let k = 1; k < r.length - 1; k++) {
      const [a, b, c] = [r[k - 1], r[k], r[k + 1]] as [number, number, number];
      if (b < best * 0.9 || b < a || b < c) continue;
      const shift = a - 2 * b + c === 0 ? 0 : (0.5 * (a - c)) / (a - 2 * b + c);
      track.push(rate / (minLag - 1 + k + shift));
      break;
    }
  }
  return track;
}

/** Seconds with sound in them: 20 ms steps within 35 dB of the loudest one. */
function speakingSeconds(audio: PcmAudio): number {
  const samples = new Int16Array(audio.pcm.buffer.slice(audio.pcm.byteOffset, audio.pcm.byteOffset + audio.pcm.length));
  const step = Math.round(audio.sampleRate * 0.02);
  const power: number[] = [];
  for (let s = 0; s + step <= samples.length; s += step) {
    let sum = 0;
    for (let i = s; i < s + step; i++) sum += (samples[i] as number) ** 2;
    power.push(sum);
  }
  const loudest = Math.max(0, ...power);
  return power.filter((p) => p > 0 && p >= loudest * 10 ** -3.5).length * 0.02;
}

/** One voice over lines holding `units` words or characters, or undefined with too little voiced speech to say. */
export function voiceProfile(lines: readonly PcmAudio[], units: number): VoiceProfile | undefined {
  const tracks = lines.map((l) => pitchTrack(l).sort((a, b) => a - b)).filter((t) => t.length >= 30);
  if (tracks.length === 0) return undefined;
  const all = tracks.flat().sort((a, b) => a - b);
  const spans = tracks.map((t) => semitones(percentile(t, 0.1), percentile(t, 0.9)));
  const seconds = lines.reduce((sum, l) => sum + speakingSeconds(l), 0);
  return {
    pace: Math.round((units / seconds) * 100) / 100,
    hz: Math.round(percentile(all, 0.5)),
    melody: Math.round((spans.reduce((a, b) => a + b, 0) / spans.length) * 10) / 10,
  };
}

/** Closest two hosts may sit in pitch and still be told apart. */
export const MIN_PITCH_GAP = 4;
/** Furthest apart: an octave. A usual woman-and-man pair is about 8 to 11 semitones. */
export const MAX_PITCH_GAP = 12;
/** The livelier voice may move at most this much more than the flatter one. */
export const MAX_MELODY_RATIO = 1.5;
/** On the same words, at the speeds they are cast at, one host may read at most this much faster. */
export const MAX_PACE_RATIO = 1.1;

/** Why two voices do not belong in one conversation, by measurement. An empty list still needs a listener. */
export function castProblems(a: VoiceProfile, b: VoiceProfile): string[] {
  const problems: string[] = [];
  // A measurement that came back empty is not a fit: NaN comparisons are all false.
  if (!(a.hz > 0 && b.hz > 0 && a.melody > 0 && b.melody > 0 && a.pace > 0 && b.pace > 0))
    return ['a voice was not measured'];
  const gap = Math.abs(semitones(a.hz, b.hz));
  if (gap < MIN_PITCH_GAP) problems.push(`${gap.toFixed(1)} semitones apart: hard to tell apart`);
  if (gap > MAX_PITCH_GAP) problems.push(`${gap.toFixed(1)} semitones apart: more than an octave`);
  const ratio = Math.max(a.melody, b.melody) / Math.min(a.melody, b.melody);
  if (ratio > MAX_MELODY_RATIO) problems.push(`one voice moves ${ratio.toFixed(2)} times as much as the other`);
  const pace = Math.max(a.pace, b.pace) / Math.min(a.pace, b.pace);
  if (pace > MAX_PACE_RATIO) problems.push(`one voice reads the same words ${pace.toFixed(2)} times as fast`);
  return problems;
}
