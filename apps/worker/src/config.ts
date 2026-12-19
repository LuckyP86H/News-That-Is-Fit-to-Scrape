// Non-secret settings, in the repo: config/newsroom.json. API keys stay in the
// secrets file outside it.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const ModelSpecs = z.array(z.string().regex(/^(ollama|google|deepseek):.+/)).min(1);

export const NewsroomConfig = z.object({
  models: z.object({
    writer: ModelSpecs,
    checker: ModelSpecs,
    vocabulary: ModelSpecs,
    script: ModelSpecs,
    /** Checks podcast scripts; the summary checker when absent. */
    scriptChecker: ModelSpecs.optional(),
  }),
  /**
   * Hosted text spend cap, in USD per calendar month (UTC), counted from
   * `llm_calls` at `prices`. Once reached, every role runs on its local models
   * until the month ends (`chainFor`). Absent: text is not capped.
   */
  budget: z.object({ monthlyTextCapUsd: z.number().min(0) }).optional(),
  /**
   * List prices in USD per million tokens, keyed by model name as `llm_calls`
   * records it (the spec without its provider), for the text spend in
   * `pnpm status` and the text cap above. Local models cost 0.
   */
  prices: z
    .record(z.string(), z.object({ usdPerMillionInput: z.number().min(0), usdPerMillionOutput: z.number().min(0) }))
    .default({}),
});
export type NewsroomConfig = z.infer<typeof NewsroomConfig>;

const CONFIG_DIR = fileURLToPath(new URL('../../../config/', import.meta.url));

export function configPath(name: string): string {
  return join(CONFIG_DIR, name);
}

export function loadNewsroomConfig(path: string = configPath('newsroom.json')): NewsroomConfig {
  return NewsroomConfig.parse(JSON.parse(readFileSync(path, 'utf8')));
}

/** Decision #8's secrets file: outside the repo, mode 600, only on the owner's Mac. */
export const SECRETS_FILE = join(homedir(), 'Library', 'Application Support', 'newsroom', 'secrets.env');

/**
 * Loads the secrets file into the environment when it is private to its owner.
 * A missing file is normal on other machines. Variables already set win.
 */
export function loadSecrets(path: string = SECRETS_FILE): void {
  if (!existsSync(path) || (statSync(path).mode & 0o077) !== 0) return;
  process.loadEnvFile(path);
}
