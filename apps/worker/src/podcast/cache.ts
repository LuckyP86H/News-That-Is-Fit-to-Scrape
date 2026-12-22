// Finished segments on disk, keyed by everything that decides how they sound,
// so a retry or a re-run never pays for the same audio twice.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DialogueRequest, DialogueVoice, Language } from '../voice/port.ts';
import { type PcmAudio, parseWav, wavFile } from '../voice/wav.ts';

export const audioCacheDir = (dataDir: string): string => join(dataDir, 'audio-cache');

/** Bump when the mixer changes how a segment sounds (gaps, levelling, backchannel placement): cached segments are then remixed from their cached lines instead of serving the old mix. */
export const MIXER_VERSION = 1;

export function segmentKey(req: DialogueRequest, voice: DialogueVoice, bibleVersion: string): string {
  const identity = {
    mixer: MIXER_VERSION,
    language: req.language,
    cast: Object.entries(req.cast).sort(([a], [b]) => a.localeCompare(b)),
    turns: req.turns.map((t) => [t.speaker, t.text, t.style ?? '']),
    adapter: voice.id,
    model: voice.model,
    bibleVersion,
  };
  return createHash('sha256').update(JSON.stringify(identity)).digest('hex').slice(0, 32);
}

export function turnKey(input: {
  adapter: string;
  model: string;
  language: Language;
  voiceId: string;
  instructions: string;
  /** Left out at the voice's own pace, so lines made before hosts had a speed keep their key. */
  speed?: number;
  text: string;
  /** The rate the line was decoded at: a line made at another rate is another file. */
  sampleRate: number;
}): string {
  const digest = createHash('sha256').update(JSON.stringify(input)).digest('hex').slice(0, 32);
  return `turn-${digest}`;
}

/**
 * The cached audio under `key`, or undefined. A file that is not exactly what `writeCachedSegment` wrote
 * (cut short, say by a crash before its data reached the disk) or that is at another rate than the
 * caller's is removed and counts as missing: the audio is made again, never spliced in broken.
 */
export function readCachedSegment(dir: string, key: string, sampleRate?: number): PcmAudio | undefined {
  const path = join(dir, `${key}.wav`);
  if (!existsSync(path)) return undefined;
  try {
    const bytes = readFileSync(path);
    const audio = parseWav(bytes);
    // `wavFile` writes one 44-byte header that states the exact size of the samples after it.
    if (bytes.length !== 44 + audio.pcm.length || bytes.readUInt32LE(40) !== audio.pcm.length) {
      throw new Error(`${key} is truncated`);
    }
    if (sampleRate !== undefined && audio.sampleRate !== sampleRate) {
      throw new Error(`${key} is at ${audio.sampleRate} Hz, not ${sampleRate} Hz`);
    }
    return audio;
  } catch {
    rmSync(path, { force: true });
    return undefined;
  }
}

export function writeCachedSegment(dir: string, key: string, audio: PcmAudio): void {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${key}.wav`);
  // Written aside and renamed, so a killed worker never leaves half a segment.
  writeFileSync(`${path}.tmp`, wavFile(audio));
  renameSync(`${path}.tmp`, path);
}

/** Removes cached segments older than `days`. */
export function pruneCache(dir: string, days: number, now: Date): number {
  if (!existsSync(dir)) return 0;
  let removed = 0;
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (now.getTime() - statSync(path).mtimeMs > days * 86_400_000) {
      rmSync(path, { force: true });
      removed++;
    }
  }
  return removed;
}
