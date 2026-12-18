// Finished segments on disk, keyed by everything that decides how they sound,
// so a retry or a re-run never pays for the same audio twice.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DialogueRequest, DialogueVoice, Language } from '../voice/port.ts';
import { type PcmAudio, parseWav, wavFile } from '../voice/wav.ts';

export const audioCacheDir = (dataDir: string): string => join(dataDir, 'audio-cache');

export function segmentKey(req: DialogueRequest, voice: DialogueVoice, bibleVersion: string): string {
  const identity = {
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
  text: string;
}): string {
  const digest = createHash('sha256').update(JSON.stringify(input)).digest('hex').slice(0, 32);
  return `turn-${digest}`;
}

export function readCachedSegment(dir: string, key: string): PcmAudio | undefined {
  const path = join(dir, `${key}.wav`);
  if (!existsSync(path)) return undefined;
  try {
    return parseWav(readFileSync(path));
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
