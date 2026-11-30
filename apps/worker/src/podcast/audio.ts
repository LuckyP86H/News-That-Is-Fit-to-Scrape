// From the voice's segments to the finished MP3: short gaps between segments,
// two-pass loudness normalization, ID3 chapters.
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { EpisodeChapter, SegmentTiming } from '@newsroom/core';
import { type PcmAudio, pcmSeconds, silence } from '../voice/wav.ts';
import { runFfmpeg } from './ffmpeg.ts';

/** Samples quieter than this (about -50 dBFS) count as silence at a segment's edges. */
const SILENCE_LEVEL = 100;
/** Quiet kept at each edge, so a soft consonant is not clipped. */
const EDGE_MS = 80;

/** Removes the leading and trailing silence a provider may put around a segment. */
export function trimSilence({ pcm, sampleRate }: PcmAudio): PcmAudio {
  const view = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const samples = view.length / 2;
  const loud = (i: number) => Math.abs(view.readInt16LE(i * 2)) > SILENCE_LEVEL;
  let first = 0;
  while (first < samples && !loud(first)) first++;
  // Silence all the way through (the fake voice) is left alone.
  if (first === samples) return { pcm, sampleRate };
  let last = samples - 1;
  while (last > first && !loud(last)) last--;
  const keep = Math.round((EDGE_MS / 1000) * sampleRate);
  return {
    pcm: view.subarray(Math.max(0, first - keep) * 2, Math.min(samples, last + 1 + keep) * 2),
    sampleRate,
  };
}

/** Converts any audio file ffmpeg reads into mono 16-bit PCM. */
export async function decodeToPcm(
  ffmpeg: string,
  audio: Uint8Array,
  sampleRate: number,
  signal?: AbortSignal,
): Promise<PcmAudio> {
  const { stdout } = await runFfmpeg(
    ffmpeg,
    ['-loglevel', 'error', '-i', 'pipe:0', '-ac', '1', '-ar', String(sampleRate), '-f', 's16le', 'pipe:1'],
    { input: audio, signal },
  );
  return { pcm: stdout, sampleRate };
}

/** Joins segments with a fixed short gap and reports where each one landed. */
export function joinSegments(
  segments: readonly PcmAudio[],
  gapMs: number,
): { audio: PcmAudio; timings: SegmentTiming[] } {
  const sampleRate = segments[0]?.sampleRate ?? 24_000;
  const parts: Uint8Array[] = [];
  const timings: SegmentTiming[] = [];
  let at = 0;
  segments.forEach((segment, i) => {
    if (segment.sampleRate !== sampleRate) throw new Error('Segments have different sample rates');
    if (i > 0) {
      const gap = silence(gapMs, sampleRate);
      parts.push(gap);
      at += gap.length / 2 / sampleRate;
    }
    const duration = pcmSeconds(segment);
    timings.push({ startSeconds: at, durationSeconds: duration });
    parts.push(segment.pcm);
    at += duration;
  });
  return { audio: { pcm: Buffer.concat(parts), sampleRate }, timings };
}

const escapeMetadata = (value: string) => value.replace(/[=;#\\\n]/g, (c) => `\\${c}`);

/** ffmpeg's metadata file: the tags and one chapter per entry. */
export function ffmetadata(
  tags: Record<string, string>,
  chapters: readonly EpisodeChapter[],
  durationSeconds: number,
): string {
  const lines = [';FFMETADATA1'];
  for (const [key, value] of Object.entries(tags)) lines.push(`${key}=${escapeMetadata(value)}`);
  chapters.forEach((chapter, i) => {
    const end = chapters[i + 1]?.startSeconds ?? durationSeconds;
    lines.push(
      '[CHAPTER]',
      'TIMEBASE=1/1000',
      `START=${Math.round(chapter.startSeconds * 1000)}`,
      `END=${Math.round(end * 1000)}`,
      `title=${escapeMetadata(chapter.title)}`,
    );
  });
  return `${lines.join('\n')}\n`;
}

export interface LoudnessTarget {
  loudnessLufs: number;
  truePeakDb: number;
}

interface Measured {
  input_i: string;
  input_tp: string;
  input_lra: string;
  input_thresh: string;
  target_offset: string;
}

/** The measurement block loudnorm prints at the end of a pass. */
export function parseLoudnorm(stderr: string): Measured {
  const block = /\{[^{}]*"input_i"[^{}]*\}/.exec(stderr)?.[0];
  if (!block) throw new Error('ffmpeg printed no loudness measurement');
  return JSON.parse(block) as Measured;
}

const MP3_PEAK_HEADROOM_DB = 2;

export async function renderMp3(options: {
  ffmpeg: string;
  audio: PcmAudio;
  chapters: readonly EpisodeChapter[];
  tags: Record<string, string>;
  outputPath: string;
  loudness: LoudnessTarget;
  bitrateKbps: number;
  signal?: AbortSignal;
}): Promise<void> {
  const { ffmpeg, audio, chapters, tags, outputPath, loudness, bitrateKbps, signal } = options;
  mkdirSync(dirname(outputPath), { recursive: true });
  const metadataPath = `${outputPath}.ffmeta`;
  writeFileSync(metadataPath, ffmetadata(tags, chapters, pcmSeconds(audio)));
  const input = ['-f', 's16le', '-ar', String(audio.sampleRate), '-ac', '1', '-i', 'pipe:0'];
  // MP3 encoding raises the true peak (about 1.3 dB was measured on real
  // episodes at 64 kbps), so normalize that much lower than the delivered limit.
  const target = `I=${loudness.loudnessLufs}:TP=${loudness.truePeakDb - MP3_PEAK_HEADROOM_DB}:LRA=11`;

  const first = await runFfmpeg(ffmpeg, [...input, '-af', `loudnorm=${target}:print_format=json`, '-f', 'null', '-'], {
    input: audio.pcm,
    signal,
  });
  const m = parseLoudnorm(first.stderr);
  // Silence measures as -inf: there is nothing to normalize.
  const measurable = [m.input_i, m.input_tp, m.input_thresh, m.target_offset].every((v) => Number.isFinite(Number(v)));
  const filter = measurable
    ? [
        '-af',
        `loudnorm=${target}:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true`,
      ]
    : [];

  const partial = `${outputPath}.partial.mp3`;
  await runFfmpeg(
    ffmpeg,
    [
      '-y',
      '-loglevel',
      'error',
      ...input,
      '-i',
      metadataPath,
      '-map',
      '0:a',
      '-map_metadata',
      '1',
      '-map_chapters',
      '1',
      ...filter,
      // loudnorm works at 192 kHz; come back to the voice's own rate.
      '-ar',
      String(audio.sampleRate),
      '-ac',
      '1',
      '-codec:a',
      'libmp3lame',
      '-b:a',
      `${bitrateKbps}k`,
      '-id3v2_version',
      '3',
      partial,
    ],
    { input: audio.pcm, signal },
  );
  renameSync(partial, outputPath);
}
