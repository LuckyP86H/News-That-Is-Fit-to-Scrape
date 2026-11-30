// Finding and running ffmpeg. The worker runs under launchd, which has no
// shell PATH, so the Homebrew location is tried last.
import { spawn } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { delimiter, join } from 'node:path';

export const HOMEBREW_FFMPEG = '/opt/homebrew/bin/ffmpeg';

export class FfmpegNotFoundError extends Error {
  override readonly name = 'FfmpegNotFound';
}

const runnable = (path: string): boolean => {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/** NEWSROOM_FFMPEG, else the PATH, else Homebrew's. An explicit setting that is wrong is an error. */
export function resolveFfmpeg(env: NodeJS.ProcessEnv = process.env, fallback: string = HOMEBREW_FFMPEG): string {
  const set = env.NEWSROOM_FFMPEG;
  if (set) {
    if (runnable(set)) return set;
    throw new FfmpegNotFoundError(`NEWSROOM_FFMPEG points to ${set}, which cannot be run`);
  }
  const onPath = (env.PATH ?? '')
    .split(delimiter)
    .filter(Boolean)
    .map((dir) => join(dir, 'ffmpeg'));
  const found = [...onPath, fallback].find(runnable);
  if (found) return found;
  throw new FfmpegNotFoundError('ffmpeg was not found: install it, or set NEWSROOM_FFMPEG to its path');
}

export interface FfmpegResult {
  stdout: Buffer;
  stderr: string;
}

export function runFfmpeg(
  ffmpeg: string,
  args: readonly string[],
  options: { input?: Uint8Array; signal?: AbortSignal } = {},
): Promise<FfmpegResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, ['-hide_banner', '-nostdin', ...args], { signal: options.signal });
    const out: Buffer[] = [];
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => {
      // The measurements are at the end; keep only the tail.
      stderr = (stderr + chunk.toString('utf8')).slice(-20_000);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve({ stdout: Buffer.concat(out), stderr });
      else reject(new Error(`ffmpeg exited with ${code}: ${stderr.slice(-1500)}`));
    });
    // ffmpeg may close its input early when it fails; the exit code reports why.
    child.stdin.on('error', () => {});
    child.stdin.end(options.input);
  });
}
